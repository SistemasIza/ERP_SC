import { createHash } from 'crypto';
import * as XLSX from 'xlsx';
import { supabase } from '../../../core/config/supabase';
import {
  AuditEntryInput,
  Coupon,
  CouponEvent,
  LogicalMessage,
  MessageEvent,
  MessageStatus,
  PromotionalCampaign,
  ProviderReportRow,
  ReconciliationFilters,
  SaleRecord,
} from '../domain/types';
import { normalizePhone } from '../domain/reconciliation';

export class IntelligenceError extends Error {
  constructor(public readonly code: string, message: string, public readonly httpStatus = 400) {
    super(message);
    this.name = 'IntelligenceError';
  }
}

export const isMissingRelation = (err: any): boolean =>
  err?.code === '42P01' || String(err?.message || '').toLowerCase().includes('does not exist');

export const assertSchema = async (): Promise<void> => {
  const { error } = await supabase.from('ci_reconciliation_runs').select('id').limit(1);
  if (error && isMissingRelation(error)) {
    throw new IntelligenceError(
      'MIGRATION_REQUIRED',
      'La migración 013_intelligence_comercial.sql aún no está aplicada en la base de datos',
      503
    );
  }
};

export const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

export const mapMessageStatus = (raw: unknown): MessageStatus => {
  const v = String(raw || 'pending').toLowerCase();
  if (['pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying'].includes(v)) {
    return v as MessageStatus;
  }
  if (v === 'enviado') return 'sent';
  if (v === 'entregado') return 'delivered';
  if (v === 'leído' || v === 'leido') return 'read';
  if (v === 'fallido' || v === 'falled') return 'failed';
  if (v === 'cancelado') return 'cancelled';
  if (v === 'en cola') return 'queued';
  if (v === 'reintentando') return 'retrying';
  return 'pending';
};

export const mapCouponStatus = (raw: unknown): Coupon['status'] => {
  const v = String(raw || '').toLowerCase();
  if (['generated', 'sent', 'delivered', 'available', 'redeemed', 'expired', 'cancelled'].includes(v)) {
    return v as Coupon['status'];
  }
  if (['issued', 'generated'].includes(v)) return 'generated';
  if (v === 'used') return 'redeemed';
  return 'generated';
};

export const toIso = (value: unknown): string | null => {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

export interface LoadedIntelligenceData {
  messages: LogicalMessage[];
  providerRows: ProviderReportRow[];
  coupons: Coupon[];
  couponEvents: CouponEvent[];
  sales: SaleRecord[];
  campaigns: PromotionalCampaign[];
  sedeNames: Record<string, string>;
  sources: Record<string, string>;
}

/** Carga únicamente registros reales de la organización, sin estimaciones. */
export async function loadIntelligenceData(
  organizationId: string,
  filters: ReconciliationFilters = {}
): Promise<LoadedIntelligenceData> {
  const [sedes, campaigns, couponsRes, couponEventsRes, salesRes, logicalsRes, attemptsRes, eventsRes, reportsRes] =
    await Promise.all([
      supabase.from('sedes').select('id, name').eq('organization_id', organizationId),
      supabase.from('campaigns').select('*').eq('organization_id', organizationId).order('created_at', { ascending: false }),
      supabase.from('crm_coupons').select('*').eq('organization_id', organizationId).order('created_at', { ascending: false }),
      supabase.from('ci_coupon_events').select('*').eq('organization_id', organizationId).order('occurred_at', { ascending: true }),
      supabase.from('sales_operations').select('*').eq('organization_id', organizationId).order('performed_at', { ascending: false }),
      supabase.from('ci_message_logicals').select('*').eq('organization_id', organizationId),
      supabase.from('ci_message_attempts').select('*').eq('organization_id', organizationId),
      supabase.from('ci_message_events').select('*').eq('organization_id', organizationId).order('occurred_at', { ascending: true }),
      supabase.from('ci_provider_message_reports').select('*').eq('organization_id', organizationId),
    ]);

  const failOnError = (label: string, result: { error: any }) => {
    if (result.error && !isMissingRelation(result.error)) {
      throw new IntelligenceError('DB_ERROR', `Error cargando ${label}: ${result.error.message}`, 500);
    }
  };
  failOnError('sedes', sedes);
  failOnError('campañas', campaigns);
  failOnError('cupones', couponsRes);
  failOnError('eventos de cupones', couponEventsRes);
  failOnError('ventas', salesRes);
  failOnError('mensajes lógicos', logicalsRes);
  failOnError('intentos', attemptsRes);
  failOnError('eventos', eventsRes);
  failOnError('informes del proveedor', reportsRes);

  const sedeNames: Record<string, string> = {};
  (sedes.data || []).forEach((s: any) => { sedeNames[s.id] = s.name; });

  const promoMeta: Record<string, any> = {};
  const promoRes = await supabase.from('ci_promotional_campaigns').select('*').eq('organization_id', organizationId);
  if (!promoRes.error) {
    (promoRes.data || []).forEach((p: any) => { promoMeta[p.campaign_id] = p; });
  }
  const campaignRows = campaigns.data || [];
  const mappedCampaigns: PromotionalCampaign[] = campaignRows.map((c: any) => ({
    id: c.id,
    name: c.name,
    code: c.campaign_code || c.id.slice(0, 8),
    startDate: c.start_date || c.started_at || null,
    endDate: c.end_date || c.finished_at || null,
    announcementDate: c.announcement_date || c.created_at || null,
    sedeIds: promoMeta[c.id]?.participating_sede_ids || [],
    promotionType: promoMeta[c.id]?.promotion_type || 'discount',
    description: promoMeta[c.id]?.description || null,
    targetAudience: promoMeta[c.id]?.target_audience || null,
    commercialOwner: promoMeta[c.id]?.commercial_owner_id || null,
    budget: Number(promoMeta[c.id]?.budget || 0),
    status: promoMeta[c.id]?.promo_status || c.status,
  }));

  const mappedCoupons: Coupon[] = (couponsRes.data || []).map((c: any) => ({
    id: c.id,
    code: c.code,
    plate: c.plate || null,
    contactId: c.contact_id || null,
    sedeId: c.sede_id || null,
    campaignId: c.campaign_id || null,
    generatedAt: c.issued_at || c.created_at,
    sentAt: c.sent_at || null,
    deliveredAt: c.delivered_at || null,
    expiresAt: c.expires_at || null,
    status: mapCouponStatus(c.coupon_status || c.status),
    maxRedemptions: Number(c.max_redemptions || 1),
    redemptionCount: 0,
    discountType: c.discount_type || null,
    discountValue: c.discount_value !== null && c.discount_value !== undefined ? Number(c.discount_value) : null,
  }));

  const mappedCouponEvents: CouponEvent[] = (couponEventsRes.data || []).map((e: any) => ({
    id: e.id,
    couponId: e.coupon_id,
    eventType: e.event_type,
    previousStatus: e.previous_status,
    newStatus: e.new_status,
    sedeId: e.sede_id || null,
    actorId: e.actor_id || null,
    reason: e.reason || null,
    saleOperationId: e.sale_operation_id || null,
    occurredAt: e.occurred_at,
  }));

  const redemptionsRes = await supabase
    .from('ci_coupon_redemptions')
    .select('coupon_id, sale_operation_id, original_amount, discount_amount, final_amount, discount_cost, product_cost, gross_margin')
    .eq('organization_id', organizationId);
  const redemptionsByCoupon = new Map<string, any[]>();
  (redemptionsRes.data || []).forEach((r: any) => {
    const list = redemptionsByCoupon.get(r.coupon_id) || [];
    list.push(r);
    redemptionsByCoupon.set(r.coupon_id, list);
  });
  mappedCoupons.forEach((c) => {
    c.redemptionCount = (redemptionsByCoupon.get(c.id) || []).length;
  });

  const mappedSales: SaleRecord[] = (salesRes.data || []).map((s: any) => ({
    id: s.id,
    campaignId: s.campaign_id || null,
    couponId: s.coupon_id || null,
    contactId: s.contact_id || null,
    sedeId: s.sede_id || null,
    plate: s.plate || null,
    performedAt: s.performed_at,
    paymentStatus: s.payment_status || 'paid',
    source: s.source || 'counter',
    originalAmount: s.original_amount !== null && s.original_amount !== undefined ? Number(s.original_amount) : null,
    discountAmount: s.discount_amount !== null && s.discount_amount !== undefined ? Number(s.discount_amount) : null,
    finalAmount: s.final_amount !== null && s.final_amount !== undefined ? Number(s.final_amount) : null,
    discountCost: s.discount_cost !== null && s.discount_cost !== undefined ? Number(s.discount_cost) : null,
    productCost: s.product_cost !== null && s.product_cost !== undefined ? Number(s.product_cost) : null,
    grossMargin: s.gross_margin !== null && s.gross_margin !== undefined ? Number(s.gross_margin) : null,
    sourceBatchId: s.source_batch_id || null,
    sourceFile: s.source_ref || null,
  }));

  const attemptsByLogical = new Map<string, any[]>();
  (attemptsRes.data || []).forEach((a: any) => {
    const list = attemptsByLogical.get(a.logical_id) || [];
    list.push(a);
    attemptsByLogical.set(a.logical_id, list);
  });
  const eventsByLogical = new Map<string, any[]>();
  (eventsRes.data || []).forEach((e: any) => {
    if (!e.logical_id) return;
    const list = eventsByLogical.get(e.logical_id) || [];
    list.push(e);
    eventsByLogical.set(e.logical_id, list);
  });
  const eventsByAttempt = new Map<string, any[]>();
  (eventsRes.data || []).forEach((e: any) => {
    if (!e.attempt_id) return;
    const list = eventsByAttempt.get(e.attempt_id) || [];
    list.push(e);
    eventsByAttempt.set(e.attempt_id, list);
  });

  const mapEvent = (e: any): MessageEvent => ({
    id: e.id,
    attemptId: e.attempt_id || null,
    source: e.source || 'crm',
    status: mapMessageStatus(e.status),
    occurredAt: e.occurred_at,
    providerMessageId: e.provider_message_id || null,
    reason: e.reason || null,
    sedeId: e.sede_id || null,
    actorId: e.actor_id || null,
    rawPayload: e.raw_payload || {},
  });

  let messages: LogicalMessage[] = (logicalsRes.data || []).map((m: any) => {
    const attempts = (attemptsByLogical.get(m.id) || [])
      .sort((a, b) => a.attempt_number - b.attempt_number)
      .map((a) => ({
        id: a.id,
        attemptNumber: Number(a.attempt_number),
        provider: a.provider || m.provider || null,
        providerMessageId: a.provider_message_id || null,
        status: mapMessageStatus(a.status),
        sedeId: a.sede_id || m.sede_id || null,
        sentAt: a.sent_at || null,
        deliveredAt: a.delivered_at || null,
        readAt: a.read_at || null,
        failureReason: a.failure_reason || null,
        sourceRecordId: a.source_record_id || null,
        events: (eventsByAttempt.get(a.id) || []).map(mapEvent),
      }));
    return {
      id: m.id,
      logicalKey: m.logical_key,
      campaignId: m.campaign_id || m.source_campaign_id || null,
      sourceCampaignId: m.source_campaign_id || null,
      sourceType: m.source_type || 'campaign',
      sourceRecordId: m.source_record_id || null,
      contactId: m.contact_id || null,
      phone: normalizePhone(m.phone),
      plate: m.plate || null,
      sedeId: m.sede_id || null,
      expectedSedeId: m.expected_sede_id || null,
      provider: m.provider || null,
      currentStatus: mapMessageStatus(m.current_status),
      finalStatus: m.final_status ? mapMessageStatus(m.final_status) : null,
      createdAt: m.created_at,
      firstSentAt: m.first_sent_at || null,
      deliveredAt: m.delivered_at || null,
      failureReason: m.failure_reason || null,
      attempts,
      events: (eventsByLogical.get(m.id) || []).map(mapEvent),
    };
  });

  const providerRows: ProviderReportRow[] = (reportsRes.data || []).map((r: any) => ({
    id: r.id,
    sourceBatchId: r.source_batch_id || null,
    provider: r.provider,
    providerMessageId: r.provider_message_id || null,
    logicalKey: r.logical_key || null,
    phone: r.phone ? normalizePhone(r.phone) : null,
    campaignId: r.campaign_id || null,
    sedeId: r.sede_id || null,
    reportedStatus: mapMessageStatus(r.reported_status),
    reportedAt: r.reported_at,
    deliveredAt: r.delivered_at || null,
    failureReason: r.failure_reason || null,
    rawRow: r.raw_row || {},
  }));

  const sources: Record<string, string> = {
    mensajes: messages.length ? 'ci_message_logicals / ci_message_attempts / ci_message_events' : 'sin registros',
    proveedor: providerRows.length ? 'ci_provider_message_reports' : 'sin informe importado',
  };

  // Compatibilidad: si aún no hay mensajes migrados a 013, construye mensajes
  // lógicos desde los registros reales existentes del CRM (sin inventar datos).
  if (messages.length === 0) {
    const legacy = await loadLegacyMessages(organizationId, campaignRows);
    messages = legacy.messages;
    sources.mensajes = legacy.source;
  }

  return {
    messages,
    providerRows,
    coupons: mappedCoupons,
    couponEvents: mappedCouponEvents,
    sales: mappedSales,
    campaigns: mappedCampaigns,
    sedeNames,
    sources,
  };
}

/** Construye mensajes lógicos a partir de campaign_contacts / reminder_contacts / messages existentes. */
async function loadLegacyMessages(
  organizationId: string,
  campaigns: any[]
): Promise<{ messages: LogicalMessage[]; source: string }> {
  const campaignIds = campaigns.map((c) => c.id);
  const [ccRes, rcRes, msgRes, contactsRes] = await Promise.all([
    campaignIds.length
      ? supabase.from('campaign_contacts').select('*').in('campaign_id', campaignIds)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('reminder_contacts').select('*').eq('organization_id', organizationId).limit(5000),
    supabase.from('messages').select('*').eq('organization_id', organizationId).eq('direction', 'outbound').limit(5000),
    supabase.from('contacts').select('id, phone_number, plate, sede_id').eq('organization_id', organizationId).limit(10000),
  ]);

  const contactByPhone = new Map<string, any>();
  (contactsRes.data || []).forEach((c: any) => {
    const p = normalizePhone(c.phone_number);
    if (p) contactByPhone.set(p, c);
  });

  const byKey = new Map<string, LogicalMessage>();
  const ensure = (key: string, base: Partial<LogicalMessage>): LogicalMessage => {
    let m = byKey.get(key);
    if (!m) {
      m = {
        id: key,
        logicalKey: key,
        phone: '',
        createdAt: new Date().toISOString(),
        attempts: [],
        events: [],
        ...base,
      };
      byKey.set(key, m);
    }
    return m;
  };

  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  (ccRes.data || []).forEach((row: any) => {
    const phone = normalizePhone(row.phone);
    const contact = contactByPhone.get(phone);
    const status: MessageStatus = mapMessageStatus(row.status === 'sent' ? 'sent' : row.status === 'failed' ? 'failed' : 'pending');
    const key = `campaign:${row.campaign_id}:${phone}`;
    const m = ensure(key, {
      sourceType: 'campaign',
      campaignId: row.campaign_id,
      sourceCampaignId: row.campaign_id,
      sourceRecordId: row.id,
      phone,
      contactId: contact?.id || null,
      plate: row.variables?.placa || row.variables?.plate || contact?.plate || null,
      sedeId: contact?.sede_id || null,
      expectedSedeId: contact?.sede_id || null,
      provider: campaignById.get(row.campaign_id)?.use_marketing_api ? 'meta_marketing_api' : 'whatsapp_cloud',
      createdAt: row.created_at,
      firstSentAt: row.sent_at || null,
      failureReason: row.error_message || null,
    });
    const attemptId = `cc-${row.id}`;
    m.attempts.push({
      id: attemptId,
      attemptNumber: m.attempts.length + 1,
      provider: m.provider || null,
      status,
      sedeId: m.sedeId || null,
      sentAt: row.sent_at || null,
      events: [{
        id: `ev-${attemptId}`,
        attemptId,
        source: 'crm',
        status,
        occurredAt: row.sent_at || row.created_at,
        reason: row.error_message || null,
      }],
    });
  });

  (rcRes.data || []).forEach((row: any) => {
    const phone = normalizePhone(row.phone || row.phone_number);
    const contact = contactByPhone.get(phone);
    const status = mapMessageStatus(row.status || 'pending');
    const key = row.whatsapp_message_id
      ? `wamid:${row.whatsapp_message_id}`
      : `reminder:${row.reminder_id}:${phone}:${row.id}`;
    const m = ensure(key, {
      sourceType: 'reminder',
      sourceRecordId: row.id,
      phone,
      contactId: contact?.id || null,
      sedeId: contact?.sede_id || null,
      expectedSedeId: contact?.sede_id || null,
      provider: 'whatsapp_cloud',
      createdAt: row.created_at || row.scheduled_for || new Date().toISOString(),
      firstSentAt: row.sent_at || null,
      deliveredAt: row.delivered_at || null,
      failureReason: row.error_message || null,
    });
    const attemptId = `rc-${row.id}`;
    m.attempts.push({
      id: attemptId,
      attemptNumber: m.attempts.length + 1,
      provider: 'whatsapp_cloud',
      providerMessageId: row.whatsapp_message_id || null,
      status,
      sedeId: m.sedeId || null,
      sentAt: row.sent_at || null,
      deliveredAt: row.delivered_at || null,
      readAt: row.read_at || null,
      failureReason: row.error_message || null,
      events: [{
        id: `ev-${attemptId}`,
        attemptId,
        source: 'crm',
        status,
        occurredAt: row.sent_at || row.created_at || new Date().toISOString(),
        providerMessageId: row.whatsapp_message_id || null,
        reason: row.error_message || null,
      }],
    });
    if (row.delivered_at) {
      m.events.push({
        id: `ev-del-${row.id}`,
        source: 'webhook',
        status: row.read_at ? 'read' : 'delivered',
        occurredAt: row.read_at || row.delivered_at,
        providerMessageId: row.whatsapp_message_id || null,
      });
    }
  });

  // Mensajes salientes del chat con wamid: permiten reconciliar entregas/fallos reportados
  // por Meta que no siempre actualizan campaign_contacts.
  (msgRes.data || []).forEach((row: any) => {
    if (!row.whatsapp_message_id) return;
    const phone = normalizePhone(row.phone_number || row.contact_phone || row.recipient || '');
    const contact = contactByPhone.get(phone);
    const status = mapMessageStatus(row.status);
    const key = `wamid:${row.whatsapp_message_id}`;
    const m = ensure(key, {
      sourceType: row.flow_id ? 'bot' : 'direct',
      sourceRecordId: row.id,
      phone,
      contactId: contact?.id || null,
      sedeId: contact?.sede_id || null,
      expectedSedeId: contact?.sede_id || null,
      provider: 'whatsapp_cloud',
      createdAt: row.created_at,
      firstSentAt: row.created_at,
      failureReason: row.error_message || null,
    });
    const attemptId = `msg-${row.id}`;
    m.attempts.push({
      id: attemptId,
      attemptNumber: m.attempts.length + 1,
      provider: 'whatsapp_cloud',
      providerMessageId: row.whatsapp_message_id,
      status,
      sedeId: m.sedeId || null,
      sentAt: row.created_at,
      deliveredAt: ['delivered', 'read'].includes(status) ? row.updated_at || row.created_at : null,
      failureReason: row.error_message || null,
      events: [{
        id: `ev-${attemptId}`,
        attemptId,
        source: 'crm',
        status,
        occurredAt: row.updated_at || row.created_at,
        providerMessageId: row.whatsapp_message_id,
        reason: row.error_message || null,
      }],
    });
  });

  const source = byKey.size ? 'CRM existente (campaign_contacts, reminder_contacts, messages)' : 'sin registros de mensajería';
  return { messages: Array.from(byKey.values()), source };
}

export async function saveReconciliationRun(
  organizationId: string,
  report: any,
  actorId: string | null,
  meta: { reportedCounts?: unknown; sources?: unknown } = {}
): Promise<string> {
  const { data, error } = await supabase.from('ci_reconciliation_runs').insert({
    organization_id: organizationId,
    filters: report.filters || {},
    reported_counts: meta.reportedCounts || {},
    sources: meta.sources || {},
    input_checksum_sha256: report.inputChecksumSha256,
    engine_version: report.engineVersion,
    indicators: Object.fromEntries((report.indicators || []).map((i: any) => [i.key, i.value])),
    formulas: report.formulas || {},
    exclusive_partition: report.exclusivePartition,
    by_sede: report.bySede,
    findings_count: (report.findings || []).length,
    is_reconciled: !!report.isReconciled,
    created_by: actorId,
  }).select('id').single();
  if (error) throw new IntelligenceError('DB_ERROR', `No se pudo guardar la corrida: ${error.message}`, 500);
  const runId = data.id as string;

  if (report.findings?.length) {
    const chunkSize = 200;
    for (let i = 0; i < report.findings.length; i += chunkSize) {
      const chunk = report.findings.slice(i, i + chunkSize).map((f: any) => ({
        organization_id: organizationId,
        run_id: runId,
        finding_type: f.type,
        severity: f.severity,
        logical_id: f.logicalId || null,
        attempt_id: f.attemptId || null,
        provider_message_id: f.providerMessageId || null,
        phone: f.phone || null,
        sede_id: f.sedeId || null,
        description: f.description,
        evidence: f.evidence || {},
      }));
      const { error: findErr } = await supabase.from('ci_reconciliation_findings').insert(chunk);
      if (findErr) throw new IntelligenceError('DB_ERROR', `No se pudieron guardar hallazgos: ${findErr.message}`, 500);
    }
  }
  return runId;
}

export async function writeAuditEntry(organizationId: string, entry: AuditEntryInput): Promise<void> {
  const { error } = await supabase.from('ci_audit_entries').insert({
    organization_id: organizationId,
    actor_id: entry.actorId || null,
    actor_email: entry.actorEmail || null,
    actor_role: entry.actorRole || null,
    sede_id: entry.sedeId || null,
    operation: entry.operation,
    entity_type: entry.entityType,
    entity_id: entry.entityId || null,
    previous_value: entry.previousValue === undefined ? null : entry.previousValue,
    new_value: entry.newValue === undefined ? null : entry.newValue,
    reason: entry.reason || null,
    related_run_id: entry.relatedRunId || null,
    metadata: entry.metadata || {},
  });
  if (error) throw new IntelligenceError('DB_ERROR', `No se pudo registrar la auditoría: ${error.message}`, 500);
}

export async function createImportBatch(params: {
  organizationId: string;
  kind: 'provider_report' | 'sales' | 'control_group' | 'coupons';
  sourceName: string;
  sourceFormat: 'csv' | 'xlsx' | 'api' | 'webhook' | 'manual';
  sourceSystem?: string;
  rowCount: number;
  rawContent?: string | Buffer;
  importedBy?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const { data, error } = await supabase.from('ci_import_batches').insert({
    organization_id: params.organizationId,
    kind: params.kind,
    source_name: params.sourceName,
    source_format: params.sourceFormat,
    source_system: params.sourceSystem || null,
    row_count: params.rowCount,
    checksum_sha256: params.rawContent ? sha256(params.rawContent) : null,
    imported_by: params.importedBy || null,
    metadata: params.metadata || {},
  }).select('id').single();
  if (error) throw new IntelligenceError('DB_ERROR', `No se pudo crear el lote de importación: ${error.message}`, 500);
  return data.id as string;
}

/** Parsea CSV o Excel (base64 o texto plano) a filas con claves normalizadas. */
export function parseTabularInput(input: {
  content?: string;
  base64Data?: string;
  fileName?: string;
}): { rows: Record<string, unknown>[]; format: 'csv' | 'xlsx'; checksum: string } {
  const ext = (input.fileName || '').toLowerCase();
  const isXlsx = ext.endsWith('.xlsx') || ext.endsWith('.xls');
  let buffer: Buffer;
  if (input.base64Data) {
    buffer = Buffer.from(input.base64Data, 'base64');
  } else if (input.content !== undefined) {
    buffer = Buffer.from(input.content, 'utf8');
  } else {
    throw new IntelligenceError('EMPTY_FILE', 'Se requiere content o base64Data', 400);
  }
  // XLSX detecta el formato por la firma PK, incluso sin extensión.
  const format: 'csv' | 'xlsx' = isXlsx || (buffer[0] === 0x50 && buffer[1] === 0x4b) ? 'xlsx' : 'csv';
  const workbook = XLSX.read(buffer, { type: 'buffer', raw: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new IntelligenceError('EMPTY_FILE', 'El archivo no contiene hojas de datos', 400);
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null, raw: false });
  return { rows, format, checksum: sha256(buffer) };
}

export const normalizeHeaders = (rows: Record<string, unknown>[]): Record<string, unknown>[] =>
  rows.map((row) => {
    const out: Record<string, unknown> = {};
    Object.entries(row).forEach(([key, value]) => {
      const norm = String(key || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      out[norm] = value;
    });
    return out;
  });

export const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
  }
  return null;
};

export const toNumber = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const cleaned = String(raw).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};
