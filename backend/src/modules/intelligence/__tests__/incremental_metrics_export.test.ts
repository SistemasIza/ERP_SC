import { computeIncrementality, UNAVAILABLE_MESSAGE } from '../domain/incremental';
import { computeCommercialSummary } from '../domain/metrics';
import { reconcile } from '../domain/reconciliation';
import { buildReconciliationCsv, buildReconciliationWorkbook, getCsvBundle } from '../domain/export';
import { ROLE_PERMISSIONS, hasPermission } from '../domain/rbac';
import { Coupon, LogicalMessage, PromotionalCampaign, SaleRecord } from '../domain/types';
import * as XLSX from 'xlsx';

const sale = (id: string, contactId: string, performedAt: string, finalAmount = 100, couponId: string | null = null): SaleRecord => ({
  id,
  contactId,
  couponId,
  performedAt,
  paymentStatus: 'paid',
  source: couponId ? 'coupon' : 'counter',
  originalAmount: finalAmount,
  discountAmount: 0,
  finalAmount,
  discountCost: 0,
  productCost: 50,
  grossMargin: finalAmount - 50,
});

describe('Incrementalidad comercial', () => {
  const treatedPhones = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
  const controlPhones = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
  const sales: SaleRecord[] = [
    ...treatedPhones.map((c, i) => sale(`tp-${i}`, c, '2026-01-05T10:00:00Z', 100)),
    ...treatedPhones.map((c, i) => sale(`td-${i}`, c, '2026-02-05T10:00:00Z', 160, `cup-${i}`)),
    ...controlPhones.map((c, i) => sale(`cp-${i}`, c, '2026-01-05T10:00:00Z', 100)),
    ...controlPhones.map((c, i) => sale(`cd-${i}`, c, '2026-02-05T10:00:00Z', 120)),
  ];
  const base = {
    treatedPhones,
    controlPhones,
    sales,
    preStart: '2026-01-01T00:00:00Z',
    preEnd: '2026-01-31T23:59:59Z',
    duringStart: '2026-02-01T00:00:00Z',
    duringEnd: '2026-02-28T23:59:59Z',
  };

  test('calcula diferencia en diferencias cuando existe evidencia suficiente', () => {
    const r = computeIncrementality(base);
    expect(r.available).toBe(true);
    expect(r.methodology).toContain('Diferencia en diferencias');
    expect(r.metrics!.treatedDelta).toBe(60);
    expect(r.metrics!.controlDelta).toBe(20);
    expect(r.metrics!.didEstimate).toBe(40);
    expect(Object.values(r.sampleSizes)).toEqual([6, 6, 6, 6]);
    expect(r.limitations.length).toBeGreaterThan(0);
  });

  test('no presenta incrementalidad sin evidencia suficiente', () => {
    const r = computeIncrementality({ ...base, controlPhones: [], sales: sales.filter((s) => s.contactId!.startsWith('c')) });
    expect(r.available).toBe(false);
    expect(r.unavailableMessage).toBe(UNAVAILABLE_MESSAGE);
    expect(r.metrics).toBeNull();
    expect(r.limitations.join(' ')).toContain('muestra');
  });

  test('rechaza grupos con solapamiento', () => {
    const r = computeIncrementality({ ...base, controlPhones: [...controlPhones.slice(0, 5), 'c1'] });
    expect(r.available).toBe(false);
    expect(r.limitations.join(' ')).toContain('comparten');
  });
});

describe('Indicadores comerciales y exportación reproducible', () => {
  const messages: LogicalMessage[] = [
    {
      id: 'm1', logicalKey: 'k1', campaignId: 'camp-1', phone: '51987654321', plate: 'ABC-123',
      sedeId: 'sede-a', createdAt: '2026-01-10T10:00:00Z', firstSentAt: '2026-01-10T10:00:00Z',
      attempts: [{
        id: 'a1', attemptNumber: 1, provider: 'whatsapp_cloud', providerMessageId: 'w1',
        status: 'delivered', sedeId: 'sede-a', sentAt: '2026-01-10T10:00:00Z', events: [],
      }],
      events: [],
    },
  ];
  const coupons: Coupon[] = [{
    id: 'c1', code: 'C1', plate: 'ABC-123', contactId: null, sedeId: 'sede-a', campaignId: 'camp-1',
    generatedAt: '2026-01-10T10:00:00Z', sentAt: '2026-01-10T10:01:00Z', deliveredAt: '2026-01-10T10:02:00Z',
    expiresAt: null, status: 'redeemed', maxRedemptions: 1, redemptionCount: 1,
  }];
  const sales: SaleRecord[] = [sale('s1', 'contact-1', '2026-01-11T10:00:00Z', 80, 'c1')];
  const campaigns: PromotionalCampaign[] = [{
    id: 'camp-1', name: 'Promo Enero', code: 'PROMO-ENE', startDate: '2026-01-01T00:00:00Z',
    endDate: '2026-01-31T23:59:59Z', announcementDate: '2026-01-01T00:00:00Z', sedeIds: ['sede-a'],
    promotionType: 'discount', description: '20%', targetAudience: 'clientes', commercialOwner: 'u1',
    budget: 500, status: 'active',
  }];

  const report = reconcile({ messages, filters: { from: '2026-01-01T00:00:00Z', to: '2026-01-31T23:59:59Z' }, sedeNames: { 'sede-a': 'Sede A' } });

  test('métricas con denominadores documentados y sin inventar datos', () => {
    const summary = computeCommercialSummary({ reconciliation: report, coupons, sales, campaigns });
    const byKey = (k: string) => summary.metrics.find((m) => m.key === k);
    expect(byKey('messages_sent')!.value).toBe(1);
    expect(byKey('messages_delivered')!.value).toBe(1);
    expect(byKey('coupons_redeemed')!.value).toBe(1);
    expect(byKey('sales_associated')!.value).toBe(1);
    expect(byKey('revenue_generated')!.value).toBe(80);
    expect(byKey('gross_margin')!.value).toBe(30);
    expect(byKey('redemption_rate')!.denominator).toBe(1);
    expect(byKey('redemption_rate')!.formula).toContain('cupones_entregados');
    expect(byKey('message_to_sale_rate')!.note).toContain('incrementalidad');
    expect(summary.bySede[0].sedeName).toBe('Sede A');
    expect(summary.funnel.map((f) => f.value)).toEqual([1, 1, 1, 1, 1]);
    expect(summary.campaignResults[0].roi).not.toBeNull();
  });

  test('margen es null si falta costo de producto en una venta', () => {
    const incomplete = [{ ...sales[0], productCost: null, grossMargin: null }];
    const summary = computeCommercialSummary({ reconciliation: report, coupons, sales: incomplete, campaigns });
    expect(summary.metrics.find((m) => m.key === 'gross_margin')!.value).toBeNull();
    expect(summary.metrics.find((m) => m.key === 'campaign_total_cost')!.value).toBeNull();
  });

  test('el libro Excel y los CSV permiten reproducir la conciliación', () => {
    const workbook = buildReconciliationWorkbook(report);
    const parsed = XLSX.read(workbook, { type: 'buffer' });
    expect(parsed.SheetNames).toEqual([
      'Resumen', 'Detalle_Mensajes', 'Historial_Intentos', 'Historial_Eventos',
      'Inconsistencias', 'Duplicados', 'Estados_Finales', 'Por_Sede', 'Reproducibilidad',
    ]);
    const csv = buildReconciliationCsv(report, 'resumen');
    expect(csv).toContain(report.inputChecksumSha256);
    expect(csv).toContain('PARTICIÓN EXCLUYENTE');
    const bundle = getCsvBundle(report);
    expect(Object.keys(bundle)).toHaveLength(9);
    expect(bundle.reproducibilidad).toContain('Checksum SHA-256');
  });

  test('matriz de permisos por rol', () => {
    expect(hasPermission('super_admin', 'manual_adjustment')).toBe(true);
    expect(hasPermission('auditor', 'manual_adjustment')).toBe(false);
    expect(hasPermission('auditor', 'audit:view')).toBe(true);
    expect(hasPermission('comercial', 'coupon:redeem')).toBe(true);
    expect(hasPermission('comercial', 'sales:import')).toBe(false);
    expect(hasPermission('supervisor_sede', 'coupon:void')).toBe(false);
    expect(ROLE_PERMISSIONS.contabilidad).toContain('reconciliation:run');
  });
});
