import * as XLSX from 'xlsx';
import { LogicalMessage, MessageStatus } from '../domain/types';
import { normalizePhone, reconcile, validateExclusiveCounts } from '../domain/reconciliation';
import { computeCommercialSummary } from '../domain/metrics';
import { buildReconciliationCsv, buildReconciliationWorkbook, getCsvBundle } from '../domain/export';

/**
 * Verificación reproducible con datos reales de Supabase (solo lectura).
 * Ejecutar: LIVE_SUPABASE=1 npx jest src/modules/intelligence/__tests__/live-data.verification.test.ts --no-coverage
 * Requiere SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en backend/.env.
 */
const describeLive = process.env.LIVE_SUPABASE === '1' ? describe : describe.skip;

describeLive('verificación con datos reales de mensajería', () => {
  jest.setTimeout(60000);

  const loadAll = async (table: string): Promise<any[]> => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const dotenv = require('dotenv');
    dotenv.config({ path: '.env' });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createClient } = require('@supabase/supabase-js');
    const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const all: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(table).select('*').range(from, from + 999);
      if (error) throw new Error(`${table}: ${error.message}`);
      all.push(...(data || []));
      if ((data || []).length < 1000) break;
    }
    return all;
  };

  const toStatus = (raw: unknown): MessageStatus => {
    const v = String(raw || 'pending').toLowerCase();
    if (['pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying'].includes(v)) return v as MessageStatus;
    return 'pending';
  };

  const buildRealMessages = (reminders: any[], messages: any[]): LogicalMessage[] => {
    const byKey = new Map<string, LogicalMessage>();
    const ensure = (key: string, base: Partial<LogicalMessage>): LogicalMessage => {
      let m = byKey.get(key);
      if (!m) {
        m = {
          id: key, logicalKey: key, phone: '', createdAt: new Date().toISOString(),
          attempts: [], events: [], ...base,
        } as LogicalMessage;
        byKey.set(key, m);
      }
      return m;
    };
    const contactsByPhone = new Map<string, any>();
    reminders.forEach((r) => {
      const phone = normalizePhone(r.phone);
      if (phone && !contactsByPhone.has(phone)) contactsByPhone.set(phone, r.variables || {});
    });

    reminders.forEach((r) => {
      const phone = normalizePhone(r.phone);
      const status = toStatus(r.status);
      const key = r.whatsapp_message_id
        ? `wamid:${r.whatsapp_message_id}`
        : `reminder:${r.reminder_id}:${phone}:${r.id}`;
      const m = ensure(key, {
        sourceType: 'reminder',
        sourceRecordId: r.id,
        phone,
        plate: r.variables?.placa || null,
        provider: 'whatsapp_cloud',
        createdAt: r.created_at,
        firstSentAt: r.sent_at || null,
        deliveredAt: r.delivered_at || null,
        failureReason: r.error_message || null,
      });
      const attemptId = `rc-${r.id}`;
      m.attempts.push({
        id: attemptId,
        attemptNumber: m.attempts.length + 1,
        provider: 'whatsapp_cloud',
        providerMessageId: r.whatsapp_message_id || null,
        status,
        sentAt: r.sent_at || null,
        deliveredAt: r.delivered_at || null,
        readAt: r.read_at || null,
        failureReason: r.error_message || null,
        events: [{
          id: `ev-${attemptId}`,
          attemptId,
          source: 'crm',
          status,
          occurredAt: r.sent_at || r.created_at,
          providerMessageId: r.whatsapp_message_id || null,
          reason: r.error_message || null,
        }],
      });
      if (r.delivered_at) {
        m.events.push({
          id: `ev-del-${r.id}`, source: 'webhook',
          status: r.read_at ? 'read' : 'delivered',
          occurredAt: r.read_at || r.delivered_at,
          providerMessageId: r.whatsapp_message_id || null,
        });
      }
    });

    messages.forEach((row) => {
      if (!row.whatsapp_message_id || row.direction !== 'outbound') return;
      const phone = normalizePhone(row.contact_phone || row.phone_number || '');
      const key = `wamid:${row.whatsapp_message_id}`;
      const status = toStatus(row.status);
      const m = ensure(key, {
        sourceType: row.flow_id ? 'bot' : 'direct',
        sourceRecordId: row.id,
        phone,
        plate: phone ? contactsByPhone.get(phone)?.placa || null : null,
        provider: row.platform_type || null,
        createdAt: row.created_at,
        firstSentAt: row.created_at,
        deliveredAt: status === 'delivered' || status === 'read' ? row.created_at : null,
      });
      const attemptId = `msg-${row.id}`;
      m.attempts.push({
        id: attemptId, attemptNumber: m.attempts.length + 1,
        provider: row.platform_type || null,
        providerMessageId: row.whatsapp_message_id,
        status,
        sentAt: row.created_at,
        deliveredAt: m.deliveredAt,
        events: [{
          id: `ev-${attemptId}`, attemptId, source: 'crm',
          status, occurredAt: row.created_at,
          providerMessageId: row.whatsapp_message_id,
        }],
      });
    });
    return Array.from(byKey.values());
  };

  it('concilia los registros reales, reproduce el checksum y exporta 9 secciones coherentes', async () => {
    const [reminders, messages] = await Promise.all([
      loadAll('reminder_contacts'),
      loadAll('messages'),
    ]);
    expect(reminders.length).toBeGreaterThan(1000);
    expect(messages.length).toBeGreaterThan(1000);

    const realMessages = buildRealMessages(reminders, messages);
    const first = reconcile({ messages: realMessages, filters: {} });
    const second = reconcile({ messages: realMessages, filters: {} });
    expect(first.inputChecksumSha256).toBe(second.inputChecksumSha256);
    expect(first.indicators.find((i) => i.key === 'total_unique_messages')?.value).toBe(realMessages.length);
    expect(first.exclusivePartition.totalUnique).toBe(realMessages.length);
    expect(first.exclusivePartition.delivered + first.exclusivePartition.failed +
      first.exclusivePartition.cancelled + first.exclusivePartition.pendingNoFinal +
      first.exclusivePartition.inconsistent).toBe(first.exclusivePartition.totalUnique);
    expect(first.mathematicalCheck.isExclusive).toBe(true);

    // Caso de validación exigido: cifras reportadas no excluyentes
    const reported = validateExclusiveCounts({ sent: 4905, delivered: 4087, failed: 1256 });
    expect(reported.difference).toBe(438);
    expect(reported.isExclusive).toBe(false);
    const withReported = reconcile({
      messages: realMessages,
      filters: {},
      reportedCounts: { sent: 4905, delivered: 4087, failed: 1256 },
    });
    expect(withReported.findings.some((f) => f.type === 'NON_EXCLUSIVE_STATES')).toBe(true);

    // Indicadores comerciales sin datos de cupones/ventas: nunca estiman
    const summary = computeCommercialSummary({
      reconciliation: first,
      coupons: [],
      sales: [],
      campaigns: [],
    });
    expect(summary.metrics.find((m) => m.key === 'messages_sent')?.value).toBe(realMessages.length);
    expect(summary.metrics.find((m) => m.key === 'gross_margin')?.value).toBeNull();
    expect(summary.metrics.find((m) => m.key === 'campaign_total_cost')?.value).toBeNull();

    // Exportaciones reproducibles
    const workbook = buildReconciliationWorkbook(first);
    const sheetNames = XLSX.read(workbook, { type: 'buffer' }).SheetNames;
    expect(sheetNames.length).toBeGreaterThanOrEqual(9);
    const bundle = getCsvBundle(first);
    expect(Object.keys(bundle)).toEqual([
      'resumen', 'detalle', 'intentos', 'eventos', 'inconsistencias',
      'duplicados', 'estados_finales', 'por_sede', 'reproducibilidad',
    ]);
    expect(buildReconciliationCsv(first, 'resumen')).toContain(first.inputChecksumSha256);
    expect(buildReconciliationCsv(first, 'detalle')).toContain('ID lógico');

    console.log('[Datos reales]', {
      reminderContacts: reminders.length,
      messages: messages.length,
      logicalMessages: realMessages.length,
      partition: first.exclusivePartition,
      findings: first.findings.length,
      checksum: first.inputChecksumSha256,
      sheets: sheetNames,
    });
  });
});
