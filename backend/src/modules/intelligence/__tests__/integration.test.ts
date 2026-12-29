import express from 'express';
import { Server } from 'http';
import { UNAVAILABLE_MESSAGE } from '../domain/incremental';

jest.mock('../../../core/config/supabase', () => ({
  supabase: require('../testing/fakeSupabase').fakeSupabase,
}));

import { deleteFakeTable, getFakeTable, resetFakeDb, setFakeTable } from '../testing/fakeSupabase';
import intelligenceRouter from '../intelligence.routes';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '99999999-9999-4999-8999-999999999999';
const S1 = '22222222-2222-4222-8222-222222222222';
const S2 = '33333333-3333-4333-8333-333333333333';
const C1 = '44444444-4444-4444-8444-444444444444';
const CT1 = '55555555-5555-4555-8555-555555555555';
const COUPON1 = '66666666-6666-4666-8666-666666666666';
const LOG1 = '77777777-7777-4777-8777-777777777777';
const U_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const U_COMERCIAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const U_SUPERVISOR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const U_AUDITOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const buildSeed = () => ({
  users: [
    { id: U_ADMIN, email: 'admin@erp.pe', role: 'admin', organization_id: ORG },
    { id: U_COMERCIAL, email: 'comercial@erp.pe', role: 'comercial', organization_id: ORG },
    { id: U_SUPERVISOR, email: 'supervisor@erp.pe', role: 'supervisor_sede', organization_id: ORG },
    { id: U_AUDITOR, email: 'auditor@erp.pe', role: 'auditor', organization_id: ORG },
  ],
  sedes: [
    { id: S1, name: 'Sede Norte', organization_id: ORG },
    { id: S2, name: 'Sede Sur', organization_id: ORG },
  ],
  ci_user_sedes: [{ organization_id: ORG, user_id: U_SUPERVISOR, sede_id: S1 }],
  campaigns: [
    { id: C1, name: 'Campaña Verano', campaign_code: 'VER-2026', organization_id: ORG, status: 'active', created_at: '2026-01-01T00:00:00.000Z' },
  ],
  ci_promotional_campaigns: [{
    id: 'promo-1', campaign_id: C1, organization_id: ORG, promotion_type: 'discount',
    one_coupon_per_plate: true, allow_multiple_redemptions: false, budget: 1000,
    currency: 'PEN', participating_sede_ids: [S1, S2], promo_status: 'active',
  }],
  crm_coupons: [{
    id: COUPON1, code: 'CUP-001', plate: 'ABC123', contact_id: CT1, sede_id: S1,
    campaign_id: C1, status: 'delivered', coupon_status: 'delivered', max_redemptions: 1,
    discount_type: 'amount', discount_value: 50, issued_at: '2026-01-05T10:00:00.000Z',
    created_at: '2026-01-05T10:00:00.000Z',
  }],
  ci_coupon_events: [
    { id: 'ce-1', coupon_id: COUPON1, event_type: 'generated', previous_status: null, new_status: 'generated', sede_id: S1, occurred_at: '2026-01-05T10:00:00.000Z' },
    { id: 'ce-2', coupon_id: COUPON1, event_type: 'delivered', previous_status: 'sent', new_status: 'delivered', sede_id: S1, occurred_at: '2026-01-05T10:05:00.000Z' },
  ],
  ci_coupon_redemptions: [],
  sales_operations: [],
  ci_message_logicals: [{
    id: LOG1, logical_key: 'wamid:wamid-1', campaign_id: C1, phone: '51945641651',
    plate: 'ABC123', sede_id: S1, expected_sede_id: S1, source_type: 'reminder',
    provider: 'whatsapp_cloud', current_status: 'delivered', final_status: 'delivered',
    created_at: '2026-01-05T10:00:00.000Z', first_sent_at: '2026-01-05T10:00:00.000Z',
    delivered_at: '2026-01-05T10:01:00.000Z',
  }],
  ci_message_attempts: [
    { id: 'a-1', logical_id: LOG1, attempt_number: 1, provider: 'whatsapp_cloud', provider_message_id: 'wamid-1', status: 'delivered', sede_id: S1, sent_at: '2026-01-05T10:00:00.000Z', delivered_at: '2026-01-05T10:01:00.000Z' },
    { id: 'a-2', logical_id: LOG1, attempt_number: 2, provider: 'whatsapp_cloud', provider_message_id: 'wamid-1', status: 'delivered', sede_id: S1, sent_at: '2026-01-05T10:00:30.000Z', delivered_at: '2026-01-05T10:01:00.000Z' },
  ],
  ci_message_events: [
    { id: 'e-1', logical_id: LOG1, attempt_id: 'a-1', source: 'crm', status: 'delivered', occurred_at: '2026-01-05T10:01:00.000Z' },
    { id: 'e-2', logical_id: LOG1, attempt_id: 'a-2', source: 'webhook', status: 'delivered', occurred_at: '2026-01-05T10:01:00.000Z' },
  ],
  ci_provider_message_reports: [],
  ci_control_group_members: [],
  ci_incrementality_runs: [],
  ci_import_batches: [],
  ci_audit_entries: [],
  ci_reconciliation_runs: [],
  ci_reconciliation_findings: [],
});

const seed = () => {
  const data: Record<string, any[]> = buildSeed();
  Object.entries(data).forEach(([table, rows]) => {
    if (table === 'users' || table === 'ci_user_sedes') return;
    rows.forEach((row) => { row.organization_id = ORG; });
  });
  return data;
};

let server: Server;
let baseUrl: string;

const call = async (
  method: string,
  path: string,
  opts: { user?: string; org?: string; body?: any } = {},
) => {
  const headers: Record<string, string> = {};
  if (opts.user) headers['X-User-ID'] = opts.user;
  if (opts.org) headers['X-Organization-ID'] = opts.org;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
};

const admin = (method: string, path: string, body?: any) =>
  call(method, path, { user: U_ADMIN, org: ORG, body });

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/intelligence', intelligenceRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => resetFakeDb(seed()));

describe('API /api/intelligence — integración', () => {
  it('aplica autenticación, aislamiento por organización, RBAC y alcance de sede', async () => {
    expect((await call('GET', '/api/intelligence/bootstrap')).status).toBe(401);
    expect((await call('GET', '/api/intelligence/bootstrap', { user: U_ADMIN, org: OTHER_ORG })).status).toBe(403);

    // Comercial no puede ejecutar conciliación
    const denied = await call('POST', '/api/intelligence/reconciliation/run', {
      user: U_COMERCIAL, org: ORG, body: { filters: {} },
    });
    expect(denied.status).toBe(403);
    expect(denied.data.error).toBe('Forbidden');

    // Auditor solo lectura: no puede crear cupones
    expect((await call('POST', '/api/intelligence/coupons', {
      user: U_AUDITOR, org: ORG, body: { code: 'X' },
    })).status).toBe(403);

    // Supervisor de sede sin sede o con sede no asignada
    expect((await call('GET', '/api/intelligence/dashboard', { user: U_SUPERVISOR, org: ORG })).status).toBe(403);
    expect((await call('GET', `/api/intelligence/dashboard?sedeId=${S2}`, { user: U_SUPERVISOR, org: ORG })).status).toBe(403);
    const allowed = await call('GET', `/api/intelligence/dashboard?sedeId=${S1}`, { user: U_SUPERVISOR, org: ORG });
    expect(allowed.status).toBe(200);
    expect(allowed.data.reconciliation.indicators.find((i: any) => i.key === 'total_unique_messages')?.value).toBe(1);
    const bootstrap = await call('GET', '/api/intelligence/bootstrap', { user: U_SUPERVISOR, org: ORG });
    expect(bootstrap.data.sedes.map((s: any) => s.id)).toEqual([S1]);
  });

  it('devuelve MIGRATION_REQUIRED si falta la migración 013', async () => {
    deleteFakeTable('ci_reconciliation_runs');
    const res = await admin('POST', '/api/intelligence/reconciliation/run', { filters: {} });
    expect(res.status).toBe(503);
    expect(res.data.error).toBe('MIGRATION_REQUIRED');
  });

  it('concilia, valida el caso 4905/4087/1256, persiste la corrida y exporta reproduciblemente', async () => {
    const run = await admin('POST', '/api/intelligence/reconciliation/run', {
      filters: {},
      reportedCounts: { sent: 4905, delivered: 4087, failed: 1256 },
    });
    expect(run.status).toBe(200);
    const checksum = run.headers.get('x-input-checksum');
    expect(checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(run.data.inputChecksumSha256).toBe(checksum);
    expect(run.data.mathematicalCheck.difference).toBe(438);
    expect(run.data.mathematicalCheck.isExclusive).toBe(false);
    expect(run.data.findings.some((f: any) => f.type === 'NON_EXCLUSIVE_STATES')).toBe(true);
    // Reintentos no suman mensajes únicos
    expect(run.data.indicators.find((i: any) => i.key === 'total_unique_messages')?.value).toBe(1);
    expect(run.data.indicators.find((i: any) => i.key === 'total_attempts')?.value).toBe(2);
    expect(run.data.runId).toBeTruthy();
    expect(getFakeTable('ci_reconciliation_runs')).toHaveLength(1);
    expect(getFakeTable('ci_audit_entries').some((a) => a.operation === 'reconciliation.run')).toBe(true);

    const reproduce = await admin('GET', `/api/intelligence/reconciliation/runs/${run.data.runId}/reproduce`);
    expect(reproduce.status).toBe(200);
    expect(reproduce.data.checksumMatches).toBe(true);
    expect(reproduce.data.actualChecksum).toBe(checksum);

    const csv = await admin('GET', `/api/intelligence/reconciliation/export/csv?runId=${run.data.runId}&section=resumen`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get('x-input-checksum')).toBe(checksum);
    expect(csv.data).toContain(checksum);

    const xlsx = await admin('GET', `/api/intelligence/reconciliation/export/xlsx?runId=${run.data.runId}`);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml');

    // Si cambian los datos, la reproducción detecta la diferencia y bloquea la exportación de la corrida antigua
    const tampered = getFakeTable('ci_message_logicals').map((m) => ({ ...m, plate: 'ZZZ999' }));
    setFakeTable('ci_message_logicals', tampered);
    const mismatch = await admin('GET', `/api/intelligence/reconciliation/runs/${run.data.runId}/reproduce`);
    expect(mismatch.data.checksumMatches).toBe(false);
    const blocked = await admin('GET', `/api/intelligence/reconciliation/export/csv?runId=${run.data.runId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.data.error).toBe('CHECKSUM_MISMATCH');
  });

  it('importa informe de proveedor, ventas y grupo control con lote y auditoría trazables', async () => {
    const provider = await admin('POST', '/api/intelligence/imports/provider-report', {
      fileName: 'meta_report.csv',
      provider: 'whatsapp_cloud',
      content: 'provider_message_id,estado,telefono,fecha\nwamid-1,delivered,51945641651,2026-01-05T10:01:00Z\n',
    });
    expect(provider.status).toBe(201);
    expect(provider.data.rowCount).toBe(1);
    expect(getFakeTable('ci_provider_message_reports')[0].source_batch_id).toBe(provider.data.batchId);

    const sales = await admin('POST', '/api/intelligence/imports/sales', {
      fileName: 'ventas_enero.csv',
      content: 'id_venta,cupon,sede,importe_original,descuento,importe_final,costo_producto,fecha\nV-1001,CUP-001,Sede Norte,200,50,150,80,2026-01-10T12:00:00Z\n',
    });
    expect(sales.status).toBe(201);
    expect(sales.data.imported).toBe(1);
    expect(getFakeTable('sales_operations')[0].coupon_id).toBe(COUPON1);
    // Reimportar el mismo archivo no duplica información
    const repeat = await admin('POST', '/api/intelligence/imports/sales', {
      fileName: 'ventas_enero.csv',
      content: 'id_venta,cupon,sede,importe_original,descuento,importe_final,costo_producto,fecha\nV-1001,CUP-001,Sede Norte,200,50,150,80,2026-01-10T12:00:00Z\n',
    });
    expect(repeat.status).toBe(201);
    expect(getFakeTable('sales_operations')).toHaveLength(1);

    const control = await admin('POST', '/api/intelligence/imports/control-group', {
      campaignId: C1,
      fileName: 'grupos.csv',
      content: 'telefono,grupo\n51945641651,treated\n51988887777,control\n',
    });
    expect(control.status).toBe(201);
    expect(control.data.rowCount).toBe(2);
    expect(getFakeTable('ci_control_group_members')).toHaveLength(2);
    // Cada carga (incluido el reintento) genera un lote trazable, pero sin duplicar ventas
    expect(getFakeTable('ci_import_batches')).toHaveLength(4);
    expect(getFakeTable('ci_audit_entries').map((a) => a.operation)).toEqual(
      expect.arrayContaining(['import.provider_report', 'import.sales', 'import.control_group'])
    );
  });

  it('impide duplicidad de cupones, exige entrega y venta verificable, y audita el canje', async () => {
    expect((await admin('POST', '/api/intelligence/coupons', { code: 'CUP-001', plate: 'XYZ100' })).status).toBe(409);
    expect((await admin('POST', '/api/intelligence/coupons', { code: 'CUP-002', plate: 'ABC123', campaign_id: C1 })).status).toBe(409);

    const created = await admin('POST', '/api/intelligence/coupons', {
      code: 'CUP-003', plate: 'XYZ100', campaign_id: C1, sede_id: S1,
    });
    expect(created.status).toBe(201);
    const couponId = created.data.id;

    // Canje sin evidencia de entrega debe fallar sin crear venta huérfana
    const notDelivered = await admin('POST', `/api/intelligence/coupons/${couponId}/redeem`, {
      original_amount: 200, discount_amount: 30, product_cost: 90, sede_id: S1,
    });
    expect(notDelivered.status).toBe(400);
    expect(getFakeTable('sales_operations')).toHaveLength(0);

    // Excepción por rol no autorizado
    const forbiddenException = await call('POST', `/api/intelligence/coupons/${couponId}/redeem`, {
      user: U_COMERCIAL, org: ORG,
      body: { is_exception: true, exception_reason: 'Entrega confirmada por teléfono', original_amount: 200, sede_id: S1 },
    });
    expect(forbiddenException.status).toBe(403);

    const sent = await admin('POST', `/api/intelligence/coupons/${couponId}/transition`, { status: 'sent' });
    expect(sent.status).toBe(200);
    const delivered = await admin('POST', `/api/intelligence/coupons/${couponId}/transition`, { status: 'delivered' });
    expect(delivered.status).toBe(200);

    const redeemed = await admin('POST', `/api/intelligence/coupons/${couponId}/redeem`, {
      original_amount: 200, discount_amount: 30, product_cost: 90, sede_id: S1, performed_at: '2026-01-12T15:00:00.000Z',
    });
    expect(redeemed.status).toBe(200);
    expect(redeemed.data.financials.finalAmount).toBe(170);
    // El descuento ya reduce el importe final; no se descuenta dos veces del margen
    expect(redeemed.data.financials.grossMargin).toBe(80);
    expect(redeemed.data.financials.discountCost).toBe(30);
    expect(getFakeTable('sales_operations')).toHaveLength(1);
    expect(getFakeTable('ci_coupon_redemptions')).toHaveLength(1);
    expect(getFakeTable('ci_audit_entries').some((a) => a.operation === 'coupon.redeem')).toBe(true);

    // Segundo canje del mismo cupón queda bloqueado (409 DUPLICATE_REDEMPTION)
    expect((await admin('POST', `/api/intelligence/coupons/${couponId}/redeem`, {
      original_amount: 200, sede_id: S1,
    })).status).toBe(409);

    const trace = await admin('GET', `/api/intelligence/coupons/${couponId}/trace`);
    expect(trace.status).toBe(200);
    expect(trace.data.couponEvents.length).toBeGreaterThanOrEqual(3);
    expect(trace.data.redemptions).toHaveLength(1);
  });

  it('reporta incrementalidad no disponible sin evidencia y expone dashboard/drill-down/ajustes auditados', async () => {
    const inc = await admin('GET', '/api/intelligence/incrementality?campaignId=' + C1 +
      '&preStart=2026-01-01&preEnd=2026-01-04&duringStart=2026-01-05&duringEnd=2026-01-20');
    expect(inc.status).toBe(200);
    expect(inc.data.available).toBe(false);
    expect(inc.data.unavailableMessage).toBe(UNAVAILABLE_MESSAGE);
    expect(inc.data.metrics).toBeNull();

    const exec = await admin('GET', '/api/intelligence/dashboard/executive');
    expect(exec.status).toBe(200);
    expect(exec.data.executiveCards.totalMessages).toBe(1);
    expect(exec.data.executiveCards.grossMargin.value).toBeNull();
    expect(exec.data.tableBySede.length).toBeGreaterThan(0);

    const drill = await admin('GET', '/api/intelligence/dashboard/metric/messages_sent/details');
    expect(drill.status).toBe(200);
    expect(drill.data.details.messages).toHaveLength(1);
    expect(drill.data.reconciliationChecksum).toMatch(/^[a-f0-9]{64}$/);

    expect((await admin('POST', '/api/intelligence/audit/manual-adjustment', {
      operation: 'correct_status', entity_type: 'crm_coupons', entity_id: COUPON1, reason: 'corto',
    })).status).toBe(400);
    const adj = await admin('POST', '/api/intelligence/audit/manual-adjustment', {
      operation: 'correct_status', entity_type: 'crm_coupons', entity_id: COUPON1,
      previous_value: { status: 'sent' }, new_value: { status: 'delivered' },
      reason: 'Corrección documentada según evidencia del proveedor',
    });
    expect(adj.status).toBe(201);
    expect(getFakeTable('ci_audit_entries').some((a) => a.operation === 'manual_adjustment.correct_status')).toBe(true);
  });
});
