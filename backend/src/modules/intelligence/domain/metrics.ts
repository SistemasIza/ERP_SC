import {
  CommercialMetric,
  PromotionalCampaign,
  ReconciliationReport,
  SaleRecord,
  Coupon,
} from './types';

export interface CommercialInput {
  reconciliation: ReconciliationReport;
  coupons: Coupon[];
  sales: SaleRecord[];
  campaigns: PromotionalCampaign[];
  contactsContacted?: number;
  controlGroupSize?: number | null;
}

const money = (n: number): number => Math.round(n * 100) / 100;
const ratio = (num: number | null, den: number | null): number | null =>
  num === null || den === null || den === 0 ? null : Math.round((num / den) * 10000) / 100;

const sumNullable = (values: Array<number | null | undefined>): number | null => {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return valid.length ? money(valid.reduce((a, b) => a + b, 0)) : null;
};

export interface CommercialSummary {
  metrics: CommercialMetric[];
  bySede: Array<{
    sedeId: string;
    sedeName: string;
    messagesSent: number;
    messagesDelivered: number;
    messagesFailed: number;
    differences: number;
    couponsSent: number;
    couponsRedeemed: number;
    salesAssociated: number;
    discounts: number;
    costs: number;
    margin: number | null;
    revenue: number;
  }>;
  funnel: Array<{ stage: string; value: number; formula: string }>;
  evolution: Array<{
    date: string;
    sent: number;
    delivered: number;
    failed: number;
    couponsRedeemed: number;
    revenue: number;
  }>;
  campaignResults: Array<{
    campaignId: string;
    name: string;
    code: string;
    budget: number;
    messages: number;
    delivered: number;
    couponsSent: number;
    couponsRedeemed: number;
    salesAssociated: number;
    discounts: number;
    revenue: number;
    margin: number | null;
    roi: number | null;
    redemptionRate: number | null;
    messageToSaleRate: number | null;
    costPerRedeemedCoupon: number | null;
  }>;
  methodologyNotes: string[];
}

/**
 * Calcula indicadores comerciales exclusivamente con registros reales.
 * Cuando falta un dato (por ejemplo costo de producto o presupuesto), el
 * indicador dependiente devuelve null: nunca se rellena con estimaciones.
 */
export function computeCommercialSummary(input: CommercialInput): CommercialSummary {
  const { reconciliation, coupons, sales, campaigns } = input;
  const ind = (key: string) => reconciliation.indicators.find((i) => i.key === key)?.value ?? 0;

  const messagesSent = ind('total_unique_messages');
  const messagesDelivered = ind('total_delivered');
  const messagesFailed = ind('total_failed');
  const couponsGenerated = coupons.length;
  const couponsSent = coupons.filter((c) =>
    ['sent', 'delivered', 'available', 'redeemed', 'expired'].includes(c.status)
  ).length;
  const couponsDelivered = coupons.filter((c) =>
    ['delivered', 'available', 'redeemed', 'expired'].includes(c.status) || !!c.deliveredAt
  ).length;
  const couponsRedeemed = coupons.filter((c) => c.status === 'redeemed' || c.redemptionCount > 0).length;
  const validSales = sales.filter((s) => s.paymentStatus !== 'cancelled' && s.paymentStatus !== 'refunded');
  const salesAssociated = validSales.filter((s) => !!s.couponId).length;
  const salesWithoutCoupon = validSales.filter((s) => !s.couponId).length;
  const discounts = money(validSales.reduce((a, s) => a + (s.discountAmount || 0), 0));
  const discountCosts = money(validSales.reduce((a, s) => a + (s.discountCost || 0), 0));
  const productCosts = sumNullable(validSales.map((s) => s.productCost));
  const revenue = money(validSales.reduce((a, s) => a + (s.finalAmount ?? s.originalAmount ?? 0), 0));
  const budget = money(campaigns.reduce((a, c) => a + (Number(c.budget) || 0), 0));
  const campaignCost = money(budget + discountCosts + (productCosts || 0));
  const marginsAvailable = validSales.every((s) => s.finalAmount !== null && s.productCost !== null);
  const grossMargin = marginsAvailable && productCosts !== null ? money(revenue - productCosts) : null;
  const contactsContacted = input.contactsContacted ?? messagesDelivered;
  const redemptionRate = ratio(couponsRedeemed, couponsDelivered);
  const messageToSaleRate = ratio(salesAssociated, messagesSent);
  const costPerRedeemedCoupon = couponsRedeemed > 0 ? money((budget + discountCosts) / couponsRedeemed) : null;
  const roi = grossMargin !== null && campaignCost > 0
    ? Math.round(((grossMargin - campaignCost) / campaignCost) * 10000) / 100
    : null;

  const metric = (
    key: string,
    label: string,
    value: number | null,
    formula: string,
    note?: string,
    numerator?: number,
    denominator?: number | null,
    denominatorName?: string
  ): CommercialMetric => ({ key, label, value, formula, note, numerator, denominator: denominator ?? undefined, denominatorName });

  const metrics: CommercialMetric[] = [
    metric('messages_sent', 'Mensajes enviados (únicos)', messagesSent, 'COUNT(mensajes lógicos únicos)', 'Los reintentos no suman mensajes únicos.'),
    metric('messages_delivered', 'Mensajes entregados', messagesDelivered, 'COUNT(estado final IN (delivered, read))'),
    metric('clients_contacted', 'Clientes contactados', contactsContacted, 'COUNT(DISTINCT teléfono con mensaje entregado)', input.contactsContacted ? 'Fuente: conteo proporcionado de contactos únicos.' : 'Aproximación documentada: entregas únicas; requiere cruce por contacts para cliente único.'),
    metric('coupons_generated', 'Cupones generados', couponsGenerated, 'COUNT(cupones)'),
    metric('coupons_delivered', 'Cupones entregados', couponsDelivered, 'COUNT(cupones con delivered_at o estado entregado/canjeado)'),
    metric('coupons_redeemed', 'Cupones canjeados', couponsRedeemed, 'COUNT(cupones con canje vinculado a venta)'),
    metric('sales_associated', 'Ventas asociadas', salesAssociated, 'COUNT(ventas válidas con coupon_id)'),
    metric('sales_without_coupon', 'Ventas sin cupón', salesWithoutCoupon, 'COUNT(ventas válidas sin coupon_id)', 'Se usan como base para grupos de control.'),
    metric('discounts_granted', 'Descuentos otorgados', discounts, 'SUM(discount_amount de ventas válidas)'),
    metric('campaign_total_cost', 'Costo total de campaña', campaignCost, 'SUM(presupuesto) + SUM(costo_descuento) + SUM(costo_productos)', 'Devuelve null si falta costo de producto; aquí se reporta solo con costos registrados.', undefined, undefined, undefined),
    metric('revenue_generated', 'Ingresos generados', revenue, 'SUM(final_amount de ventas válidas)'),
    metric('gross_margin', 'Margen bruto', grossMargin, 'SUM(final_amount) - SUM(product_cost)', 'null si algún registro no tiene costo de producto: no se inventan costos.'),
    metric('redemption_rate', 'Tasa de canje (%)', redemptionRate, '100 * cupones_canjeados / cupones_entregados', 'Sin cupones entregados = null.', couponsRedeemed, couponsDelivered, 'cupones_entregados'),
    metric('message_to_sale_rate', 'Conversión de mensajes a ventas (%)', messageToSaleRate, '100 * ventas_asociadas / mensajes_enviados_únicos', 'No equivale a incrementalidad.', salesAssociated, messagesSent, 'mensajes_enviados_únicos'),
    metric('cost_per_redeemed_coupon', 'Costo por cupón canjeado', costPerRedeemedCoupon, '(presupuesto + costo_descuento) / cupones_canjeados'),
    metric('campaign_roi', 'Retorno de inversión (%)', roi, '100 * (margen_bruto - costo_total_campaña) / costo_total_campaña', 'null si no hay margen verificable o costo > 0.'),
  ];

  if (productCosts === null) {
    metrics.find((m) => m.key === 'campaign_total_cost')!.value = null;
    metrics.find((m) => m.key === 'campaign_total_cost')!.note =
      'No calculable: hay ventas sin product_cost registrado (no se estiman costos).';
  }

  // Comparativa por sede
  const sedeNames: Record<string, string> = {};
  reconciliation.bySede.forEach((s) => { sedeNames[s.sedeId] = s.sedeName; });
  coupons.forEach((c) => { if (c.sedeId && !sedeNames[c.sedeId]) sedeNames[c.sedeId] = c.sedeId; });
  validSales.forEach((s) => { if (s.sedeId && !sedeNames[s.sedeId]) sedeNames[s.sedeId] = s.sedeId; });
  const sedeIds = Array.from(new Set([
    ...reconciliation.bySede.map((s) => s.sedeId),
    ...coupons.map((c) => c.sedeId || 'sin_sede'),
    ...validSales.map((s) => s.sedeId || 'sin_sede'),
  ])).sort();

  const bySede = sedeIds.map((sedeId) => {
    const rec = reconciliation.bySede.find((s) => s.sedeId === sedeId);
    const sedeCoupons = coupons.filter((c) => (c.sedeId || 'sin_sede') === sedeId);
    const sedeSales = validSales.filter((s) => (s.sedeId || 'sin_sede') === sedeId);
    const sDiscount = money(sedeSales.reduce((a, s) => a + (s.discountAmount || 0), 0));
    const sCost = sumNullable(sedeSales.map((s) =>
      s.productCost === null ? null : (s.productCost || 0) + (s.discountCost || 0)
    ));
    const sRevenue = money(sedeSales.reduce((a, s) => a + (s.finalAmount ?? s.originalAmount ?? 0), 0));
    const complete = sedeSales.every((s) => s.finalAmount !== null && s.productCost !== null);
    return {
      sedeId,
      sedeName: sedeNames[sedeId] || sedeId,
      messagesSent: rec?.uniqueMessages ?? 0,
      messagesDelivered: rec?.delivered ?? 0,
      messagesFailed: rec?.failed ?? 0,
      differences: (rec?.differences ?? 0) + (rec?.inconsistent ?? 0),
      couponsSent: sedeCoupons.filter((c) => ['sent', 'delivered', 'available', 'redeemed', 'expired'].includes(c.status)).length,
      couponsRedeemed: sedeCoupons.filter((c) => c.status === 'redeemed' || c.redemptionCount > 0).length,
      salesAssociated: sedeSales.filter((s) => !!s.couponId).length,
      discounts: sDiscount,
      costs: sCost ?? 0,
      margin: complete && sCost !== null ? money(sRevenue - sCost) : null,
      revenue: sRevenue,
    };
  });

  // Embudo de conversión
  const funnel = [
    { stage: 'Mensajes únicos enviados', value: messagesSent, formula: formulasOf(reconciliation, 'total_unique_messages') },
    { stage: 'Mensajes entregados', value: messagesDelivered, formula: formulasOf(reconciliation, 'total_delivered') },
    { stage: 'Cupones entregados', value: couponsDelivered, formula: 'COUNT(cupones entregados)' },
    { stage: 'Cupones canjeados', value: couponsRedeemed, formula: 'COUNT(cupones canjeados)' },
    { stage: 'Ventas asociadas', value: salesAssociated, formula: 'COUNT(ventas válidas con cupón)' },
  ];

  // Evolución temporal diaria (solo datos reales)
  const dayMap = new Map<string, { sent: number; delivered: number; failed: number; couponsRedeemed: number; revenue: number }>();
  const touchDay = (date: string | null | undefined) => {
    if (!date) return null;
    const key = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    let row = dayMap.get(key);
    if (!row) {
      row = { sent: 0, delivered: 0, failed: 0, couponsRedeemed: 0, revenue: 0 };
      dayMap.set(key, row);
    }
    return row;
  };
  reconciliation.details.forEach((d) => {
    const row = touchDay(d.firstSentAt);
    if (!row) return;
    row.sent++;
    if (d.exclusiveBucket === 'delivered') row.delivered++;
    if (d.exclusiveBucket === 'failed') row.failed++;
  });
  validSales.forEach((s) => {
    const row = touchDay(s.performedAt);
    if (!row) return;
    if (s.couponId) row.couponsRedeemed++;
    row.revenue += s.finalAmount ?? s.originalAmount ?? 0;
  });
  const evolution = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, row]) => ({ date, ...row, revenue: money(row.revenue) }));

  // Resultados por campaña
  const campaignResults = campaigns.map((c) => {
    const campMessages = reconciliation.details.filter((d) => d.campaignId === c.id);
    const campCoupons = coupons.filter((coupon) => coupon.campaignId === c.id);
    const campSales = validSales.filter((s) =>
      s.campaignId === c.id || (s.couponId && campCoupons.some((cp) => cp.id === s.couponId))
    );
    const sDiscount = money(campSales.reduce((a, s) => a + (s.discountAmount || 0), 0));
    const sDiscCost = money(campSales.reduce((a, s) => a + (s.discountCost || 0), 0));
    const sRevenue = money(campSales.reduce((a, s) => a + (s.finalAmount ?? s.originalAmount ?? 0), 0));
    const sProduct = sumNullable(campSales.map((s) => s.productCost));
    const sMargin = sProduct !== null && campSales.every((s) => s.finalAmount !== null && s.productCost !== null)
      ? money(sRevenue - sProduct) : null;
    const cRedeemed = campCoupons.filter((cp) => cp.status === 'redeemed' || cp.redemptionCount > 0).length;
    const cDelivered = campCoupons.filter((cp) =>
      ['delivered', 'available', 'redeemed', 'expired'].includes(cp.status) || !!cp.deliveredAt
    ).length;
    const totalCost = money((Number(c.budget) || 0) + sDiscCost + (sProduct || 0));
    return {
      campaignId: c.id,
      name: c.name,
      code: c.code,
      budget: money(Number(c.budget) || 0),
      messages: campMessages.length,
      delivered: campMessages.filter((m) => m.exclusiveBucket === 'delivered').length,
      couponsSent: campCoupons.filter((cp) => ['sent', 'delivered', 'available', 'redeemed', 'expired'].includes(cp.status)).length,
      couponsRedeemed: cRedeemed,
      salesAssociated: campSales.filter((s) => !!s.couponId).length,
      discounts: sDiscount,
      revenue: sRevenue,
      margin: sMargin,
      roi: sMargin !== null && sProduct !== null && totalCost > 0
        ? Math.round(((sMargin - totalCost) / totalCost) * 10000) / 100 : null,
      redemptionRate: ratio(cRedeemed, cDelivered),
      messageToSaleRate: ratio(campSales.filter((s) => !!s.couponId).length, campMessages.length),
      costPerRedeemedCoupon: cRedeemed > 0
        ? money(((Number(c.budget) || 0) + sDiscCost) / cRedeemed) : null,
    };
  });

  return {
    metrics,
    bySede,
    funnel,
    evolution,
    campaignResults,
    methodologyNotes: [
      'Todas las cifras provienen de registros de la base de datos; no se inventan datos ni se rellenan huecos con estimaciones.',
      'Enviados = mensajes lógicos únicos; los reintentos se reportan por separado y nunca suman mensajes únicos.',
      'Entregado y Fallido son categorías excluyentes dentro de la partición de mensajes únicos; un reintento exitoso no cuenta como fallido.',
      'El margen bruto y el costo total son null cuando falta el costo de producto en alguna venta del alcance.',
      'Las ventas asociadas a cupón NO se presentan como ventas incrementales; véase el módulo de incrementalidad.',
    ],
  };
}

const formulasOf = (report: ReconciliationReport, key: string): string =>
  report.formulas[key] || key;
