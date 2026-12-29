import {
  CouponRuleError,
  computeSaleFinancials,
  validateCouponGeneration,
  validateCouponRedemption,
} from '../domain/coupons';
import { Coupon, CouponEvent, SaleRecord } from '../domain/types';

const baseCoupon: Coupon = {
  id: 'c1',
  code: 'CUPON-001',
  plate: 'ABC-123',
  contactId: 'contact-1',
  sedeId: 'sede-a',
  campaignId: 'camp-1',
  generatedAt: '2026-01-01T00:00:00Z',
  sentAt: '2026-01-01T01:00:00Z',
  deliveredAt: '2026-01-01T02:00:00Z',
  expiresAt: '2027-02-01T00:00:00Z',
  status: 'available',
  maxRedemptions: 1,
  redemptionCount: 0,
};

const deliveryEvent: CouponEvent = {
  id: 'e1',
  couponId: 'c1',
  eventType: 'delivered',
  previousStatus: 'sent',
  newStatus: 'delivered',
  sedeId: 'sede-a',
  actorId: 'system',
  reason: null,
  saleOperationId: null,
  occurredAt: '2026-01-01T02:00:00Z',
};

const baseSale: SaleRecord = {
  id: 'sale-1',
  couponId: 'c1',
  contactId: 'contact-1',
  sedeId: 'sede-a',
  plate: 'ABC-123',
  performedAt: '2026-01-05T10:00:00Z',
  paymentStatus: 'paid',
  source: 'coupon',
  originalAmount: 100,
  discountAmount: 20,
  finalAmount: 80,
  discountCost: 20,
  productCost: 45,
  grossMargin: 35,
};

describe('Reglas de cupones y ventas', () => {
  test('evita duplicidad de códigos y cupón múltiple por placa en la misma campaña', () => {
    expect(() => validateCouponGeneration({ code: 'cupon-001', existingCodes: ['CUPON-001'] }))
      .toThrow(CouponRuleError);
    expect(() => validateCouponGeneration({
      code: 'CUPON-002',
      existingCodes: [],
      plate: 'ABC-123',
      campaignId: 'camp-1',
      oneCouponPerPlate: true,
      existingCoupons: [baseCoupon],
    })).toThrow(/placa ya tiene/);
  });

  test('calcula descuento, costo y margen sin duplicar el descuento', () => {
    const f = computeSaleFinancials({
      originalAmount: 100,
      discountAmount: 20,
      productCost: 45,
    });
    expect(f.finalAmount).toBe(80);
    expect(f.discountCost).toBe(20);
    expect(f.grossMargin).toBe(35);
    expect(computeSaleFinancials({ originalAmount: 100, discountAmount: 20, productCost: null }).grossMargin).toBeNull();
    expect(() => computeSaleFinancials({ originalAmount: 100, discountAmount: 150 })).toThrow(CouponRuleError);
  });

  test('un canje válido exige entrega y venta verificable', () => {
    const fin = validateCouponRedemption({
      coupon: baseCoupon,
      events: [deliveryEvent],
      sale: baseSale,
      actorId: 'user-1',
      actorRole: 'comercial',
      sedeId: 'sede-a',
    });
    expect(fin.grossMargin).toBe(35);
    expect(() => validateCouponRedemption({
      coupon: baseCoupon,
      events: [],
      sale: baseSale,
      actorId: 'user-1',
      actorRole: 'comercial',
    })).toThrow(/evidencia de entrega/);
    expect(() => validateCouponRedemption({
      coupon: baseCoupon,
      events: [deliveryEvent],
      sale: { ...baseSale, id: '' },
      actorId: 'user-1',
      actorRole: 'comercial',
    })).toThrow(/venta verificable/);
  });

  test('impide canjes duplicados salvo excepción autorizada y auditada', () => {
    const redeemed = { ...baseCoupon, status: 'redeemed' as const, redemptionCount: 1 };
    expect(() => validateCouponRedemption({
      coupon: redeemed, events: [deliveryEvent], sale: baseSale, actorId: 'u', actorRole: 'comercial',
    })).toThrow(CouponRuleError);

    expect(() => validateCouponRedemption({
      coupon: redeemed, events: [deliveryEvent], sale: baseSale, actorId: 'u', actorRole: 'comercial',
      isException: true, exceptionReason: 'Error de impresión en el comprobante original',
      exceptionAuthorizedBy: 'gerente-1',
    })).toThrow(/permisos/);

    const ok = validateCouponRedemption({
      coupon: redeemed, events: [deliveryEvent], sale: baseSale, actorId: 'gerente-1', actorRole: 'gerencia',
      isException: true, exceptionReason: 'Error de impresión en el comprobante original',
      exceptionAuthorizedBy: 'gerente-1',
    });
    expect(ok.finalAmount).toBe(80);
  });

  test('rechaza cupón vencido, anulado o canjeado en sede distinta sin excepción', () => {
    expect(() => validateCouponRedemption({
      coupon: { ...baseCoupon, expiresAt: '2025-01-01T00:00:00Z' },
      events: [deliveryEvent], sale: baseSale, actorId: 'u', actorRole: 'comercial',
    })).toThrow(/vencido/);
    expect(() => validateCouponRedemption({
      coupon: { ...baseCoupon, status: 'cancelled' },
      events: [deliveryEvent], sale: baseSale, actorId: 'u', actorRole: 'comercial',
    })).toThrow(/anulado/);
    expect(() => validateCouponRedemption({
      coupon: baseCoupon, events: [deliveryEvent], sale: baseSale,
      actorId: 'u', actorRole: 'comercial', sedeId: 'sede-b',
    })).toThrow(/otra sede/);
  });
});
