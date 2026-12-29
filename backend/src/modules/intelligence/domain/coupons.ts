import { Coupon, CouponEvent, CouponStatus, SaleRecord } from './types';

export const ALLOWED_TRANSITIONS: Record<CouponStatus, CouponStatus[]> = {
  generated: ['sent', 'available', 'expired', 'cancelled'],
  sent: ['delivered', 'available', 'expired', 'cancelled'],
  delivered: ['available', 'redeemed', 'expired', 'cancelled'],
  available: ['redeemed', 'expired', 'cancelled'],
  redeemed: [],
  expired: [],
  cancelled: [],
};

export const EXCEPTION_ROLES = ['super_admin', 'admin', 'gerencia', 'contabilidad'];

export class CouponRuleError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'CouponRuleError';
  }
}

export interface RedeemInput {
  coupon: Coupon;
  events: CouponEvent[];
  sale: SaleRecord;
  actorId: string;
  actorRole: string;
  sedeId?: string | null;
  now?: string;
  isException?: boolean;
  exceptionReason?: string | null;
  exceptionAuthorizedBy?: string | null;
  oneCouponPerPlate?: boolean;
  allowMultipleRedemptions?: boolean;
  otherCouponsForPlate?: Coupon[];
}

export interface SaleFinancials {
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  discountCost: number;
  productCost: number | null;
  grossMargin: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Calcula descuento, costo y margen sin inventar costos ausentes. */
export function computeSaleFinancials(params: {
  originalAmount: number;
  discountAmount?: number;
  finalAmount?: number;
  discountCost?: number;
  productCost?: number | null;
}): SaleFinancials {
  const originalAmount = round2(Number(params.originalAmount));
  if (!Number.isFinite(originalAmount) || originalAmount < 0) {
    throw new CouponRuleError('INVALID_AMOUNT', 'El importe original debe ser un número no negativo');
  }
  const discountAmount = round2(Number(params.discountAmount ?? 0));
  if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > originalAmount) {
    throw new CouponRuleError('INVALID_DISCOUNT', 'El descuento debe estar entre 0 y el importe original');
  }
  const finalAmount = round2(params.finalAmount !== undefined ? Number(params.finalAmount) : originalAmount - discountAmount);
  if (!Number.isFinite(finalAmount) || finalAmount < 0) {
    throw new CouponRuleError('INVALID_FINAL_AMOUNT', 'El importe final no es válido');
  }
  if (Math.abs((originalAmount - discountAmount) - finalAmount) > 0.02) {
    throw new CouponRuleError('AMOUNT_MISMATCH', 'importe_original − descuento ≠ importe_final');
  }
  const discountCost = round2(params.discountCost !== undefined ? Number(params.discountCost) : discountAmount);
  const productCost = params.productCost === null || params.productCost === undefined
    ? null
    : round2(Number(params.productCost));
  // El descuento ya reduce el importe final: no se descuenta dos veces del margen.
  const grossMargin = productCost === null ? null : round2(finalAmount - productCost);
  return { originalAmount, discountAmount, finalAmount, discountCost, productCost, grossMargin };
}

export function validateCouponGeneration(params: {
  code: string;
  existingCodes: string[];
  plate?: string | null;
  campaignId?: string | null;
  oneCouponPerPlate?: boolean;
  existingCoupons?: Array<Pick<Coupon, 'id' | 'status'> & { plate?: string | null; campaignId?: string | null }>;
}): void {
  const code = String(params.code || '').trim().toUpperCase();
  if (!code) throw new CouponRuleError('EMPTY_CODE', 'El código del cupón es obligatorio');
  if (params.existingCodes.map((c) => String(c).trim().toUpperCase()).includes(code)) {
    throw new CouponRuleError('DUPLICATE_CODE', `Ya existe un cupón con el código "${code}"`);
  }
  if (params.oneCouponPerPlate && params.plate && params.existingCoupons?.some((c) =>
    c.plate && c.plate.toUpperCase() === params.plate!.toUpperCase() &&
    c.campaignId === params.campaignId &&
    !['cancelled', 'expired'].includes(c.status)
  )) {
    throw new CouponRuleError('PLATE_ALREADY_HAS_COUPON', 'La placa ya tiene un cupón activo en esta campaña');
  }
}

export function validateCouponTransition(current: CouponStatus, next: CouponStatus): void {
  if (!ALLOWED_TRANSITIONS[current].includes(next)) {
    throw new CouponRuleError('INVALID_TRANSITION', `Transición no permitida: ${current} → ${next}`);
  }
}

/** Valida un canje contra las reglas de negocio y la trazabilidad de ventas. */
export function validateCouponRedemption(input: RedeemInput): SaleFinancials {
  const { coupon, sale, events, now = new Date().toISOString() } = input;
  const isException = !!input.isException;

  if (isException) {
    if (!EXCEPTION_ROLES.includes(input.actorRole)) {
      throw new CouponRuleError('EXCEPTION_FORBIDDEN', 'No tiene permisos para autorizar una excepción de canje');
    }
    if (!input.exceptionReason || input.exceptionReason.trim().length < 10) {
      throw new CouponRuleError('EXCEPTION_REASON_REQUIRED', 'La excepción requiere una justificación de al menos 10 caracteres');
    }
    if (!input.exceptionAuthorizedBy) {
      throw new CouponRuleError('EXCEPTION_AUTHOR_REQUIRED', 'Se requiere identificación del autorizador de la excepción');
    }
  }

  if (coupon.status === 'cancelled') {
    throw new CouponRuleError('COUPON_CANCELLED', 'El cupón está anulado');
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < new Date(now).getTime() && !isException) {
    throw new CouponRuleError('COUPON_EXPIRED', 'El cupón está vencido');
  }
  if (coupon.status === 'expired' && !isException) {
    throw new CouponRuleError('COUPON_EXPIRED', 'El cupón está vencido');
  }
  if (coupon.status === 'redeemed' || coupon.redemptionCount > 0) {
    if (input.allowMultipleRedemptions || isException) {
      if (coupon.redemptionCount >= coupon.maxRedemptions && !isException) {
        throw new CouponRuleError('MAX_REDEMPTIONS', 'Se alcanzó el máximo de canjes permitidos');
      }
    } else {
      throw new CouponRuleError('DUPLICATE_REDEMPTION', 'El cupón ya fue canjeado');
    }
  }
  if (!['generated', 'sent', 'delivered', 'available', 'redeemed'].includes(coupon.status) && !isException) {
    throw new CouponRuleError('COUPON_NOT_USABLE', `Estado de cupón no canjeable: ${coupon.status}`);
  }

  const deliveryEvent = events.find((e) => e.eventType === 'delivered');
  if (!deliveryEvent && !isException) {
    throw new CouponRuleError('COUPON_NOT_DELIVERED', 'No existe evidencia de entrega del cupón al cliente');
  }

  if (input.sedeId && coupon.sedeId && input.sedeId !== coupon.sedeId && !isException) {
    throw new CouponRuleError('SEDE_MISMATCH', 'El cupón fue asignado a otra sede; se requiere excepción autorizada');
  }
  if (input.oneCouponPerPlate && coupon.plate && input.otherCouponsForPlate?.some((c) =>
    c.id !== coupon.id && c.status === 'redeemed' && c.campaignId === coupon.campaignId
  ) && !isException) {
    throw new CouponRuleError('PLATE_ALREADY_REDEEMED', 'La placa ya canjeó un cupón en esta campaña');
  }

  if (!sale.id) {
    throw new CouponRuleError('SALE_REQUIRED', 'Cada canje debe asociarse a una venta verificable');
  }
  if (sale.paymentStatus === 'cancelled' || sale.paymentStatus === 'refunded') {
    throw new CouponRuleError('SALE_NOT_VALID', 'La venta asociada no está confirmada');
  }
  if (sale.couponId && sale.couponId !== coupon.id) {
    throw new CouponRuleError('SALE_COUPON_MISMATCH', 'La venta ya está asociada a otro cupón');
  }
  if (sale.originalAmount === null) {
    throw new CouponRuleError('SALE_AMOUNT_REQUIRED', 'La venta debe tener importe original verificable');
  }

  return computeSaleFinancials({
    originalAmount: sale.originalAmount,
    discountAmount: sale.discountAmount ?? 0,
    finalAmount: sale.finalAmount ?? undefined,
    discountCost: sale.discountCost ?? undefined,
    productCost: sale.productCost,
  });
}
