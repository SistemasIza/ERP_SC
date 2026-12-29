import * as XLSX from 'xlsx';
import { supabase } from '../../core/config/supabase';

export type FailureCategory =
  | 'technical_error'
  | 'invalid_number'
  | 'antispam_block'
  | 'rate_limit'
  | 'provider_restriction'
  | 'temporary_failure'
  | 'possible_antispam_pending'
  | 'unknown_error';

export const FAILURE_CATEGORY_LABELS: Record<FailureCategory, string> = {
  technical_error: 'Error técnico',
  invalid_number: 'Número inválido',
  antispam_block: 'Bloqueo antispam',
  rate_limit: 'Límite de frecuencia',
  provider_restriction: 'Restricción del proveedor',
  temporary_failure: 'Fallo temporal',
  possible_antispam_pending: 'Posible bloqueo antispam - pendiente de confirmación',
  unknown_error: 'Error desconocido',
};

export type RepetitionType =
  | 'unique'
  | 'logical_duplicate'
  | 'technical_retry'
  | 'repetitive_communication';

export const REPETITION_TYPE_LABELS: Record<RepetitionType, string> = {
  unique: 'Única',
  logical_duplicate: 'Duplicado lógico',
  technical_retry: 'Reintento técnico',
  repetitive_communication: 'Comunicación repetitiva',
};

export interface ReconciliationFilters {
  startDate?: string;
  endDate?: string;
  sedeId?: string;
  campaignId?: string;
  phone?: string;
}

export interface ReconciliationIndicators {
  totalLogicalCommunications: number;
  totalSendAttempts: number;
  totalProviderAccepted: number;
  totalConfirmedDeliveries: number;
  totalDefinitiveFailures: number;
  totalAntispamFailures: number;
  totalRateLimitFailures: number;
  totalTechnicalFailures: number;
  totalPending: number;
  totalDuplicatesIdentified: number;
  avgFrequencyPerRecipient: number;
}

export interface DifferenceExplanationItem {
  category: string;
  count: number;
  description: string;
  verifiableSource: string;
}

export interface ReconciliationReport {
  generatedAt: string;
  filters: {
    startDate: string;
    endDate: string;
    sedeId: string;
    campaignId: string;
    phone: string;
  };
  indicators: ReconciliationIndicators;
  reconciliation: {
    rawSentRecords: number;
    confirmedDeliveries: number;
    definitiveFailures: number;
    pendingConfirmation: number;
    mathematicalDifference: number;
    explainedDifference: number;
    unexplainedDifference: number;
    isReconciled: boolean;
    auditStatus: string;
    explanations: DifferenceExplanationItem[];
  };
  failureClassification: Array<{
    category: FailureCategory;
    label: string;
    count: number;
    percentage: number;
    remainsAsDeliveryFailure: boolean;
  }>;
  repetitionSummary: {
    logicalDuplicates: number;
    technicalRetries: number;
    repetitiveCommunications: number;
  };
  diagnostics: {
    repetitiveNumbers: Array<{
      phone: string;
      totalAttempts: number;
      uniqueCampaigns: number;
      antispamBlocks: number;
      lastSentAt: string | null;
    }>;
    frequentContents: Array<{
      contentPreview: string;
      contentHash: string;
      sendCount: number;
      uniqueRecipients: number;
      antispamBlocks: number;
    }>;
    campaignsWithAntispam: Array<{
      campaignId: string;
      campaignName: string;
      sourceType: 'campaign' | 'reminder' | 'direct';
      totalAttempts: number;
      delivered: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      failureRate: number;
    }>;
    sedesFailureRates: Array<{
      sedeId: string;
      sedeName: string;
      totalAttempts: number;
      delivered: number;
      failed: number;
      antispamBlocks: number;
      failureRate: number;
    }>;
    periodsWithBlocks: Array<{
      period: string;
      totalAttempts: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      otherFailures: number;
    }>;
    providersRestrictions: Array<{
      provider: string;
      totalAttempts: number;
      antispamBlocks: number;
      rateLimitBlocks: number;
      providerRestrictions: number;
      technicalErrors: number;
    }>;
  };
  records: Array<{
    id: string;
    logicalKey: string;
    sourceType: 'campaign' | 'reminder' | 'direct';
    campaignId: string;
    campaignName: string;
    sedeName: string;
    provider: string;
    phone: string;
    messageId: string;
    contentPreview: string;
    attempts: number;
    finalStatus: 'delivered' | 'accepted' | 'failed' | 'pending';
    failureCategory: FailureCategory | null;
    failureCategoryLabel: string;
    repetitionType: RepetitionType;
    repetitionTypeLabel: string;
    providerResponse: string;
    sentAt: string | null;
  }>;
}

const PAGE_SIZE = 1000;

const normalizePhone = (raw: unknown): string => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 9 && !digits.startsWith('51')) return `51${digits}`;
  return digits;
};

const normalizeContent = (raw: unknown): string =>
  String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const hashContent = (normalized: string): string => {
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
};

const parseBoundary = (raw: unknown, startOfDay: boolean, fallbackDaysAgo = 0): Date => {
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const d = new Date(`${str}T${startOfDay ? '00:00:00.000' : '23:59:59.999'}Z`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - fallbackDaysAgo);
  if (startOfDay) d.setUTCHours(0, 0, 0, 0);
  else d.setUTCHours(23, 59, 59, 999);
  return d;
};

const fetchPaged = async (buildQuery: (from: number, to: number) => any): Promise<any[]> => {
  const rows: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += batch.length;
    if (from >= 50000) break;
  }
  return rows;
};

/**
 * Clasifica un fallo únicamente con evidencia objetiva (código de error o respuesta del proveedor).
 * Nunca clasifica como spam solo por repetición de número o contenido; si falta evidencia y hay
 * contexto de alta repetición, usa "Posible bloqueo antispam - pendiente de confirmación".
 */
export function classifyFailureReason(
  errorText: string | null | undefined,
  hasRepetitiveContext = false
): FailureCategory {
  const raw = String(errorText || '').trim();
  const lower = raw.toLowerCase();

  // Códigos explícitos de Meta / WhatsApp Cloud API y respuestas de proveedor
  const codeMatch = raw.match(/\b(13\d{4})\b/);
  const code = codeMatch ? codeMatch[1] : '';

  // 1. Bloqueo antispam (evidencia explícita)
  if (
    ['131048', '131049', '131050'].includes(code) ||
    /spam\s*rate\s*limit|healthy\s*ecosystem|ecosystem\s*engagement|blocked\s*marketing|antispam|anti-spam|spam\s*detected/i.test(lower)
  ) {
    return 'antispam_block';
  }

  // 2. Límite de frecuencia / throttling
  if (
    ['130429', '131056'].includes(code) ||
    /\b429\b|rate\s*limit|too\s*many\s*requests|throttl|pair\s*rate\s*limit|frequency\s*limit/i.test(lower)
  ) {
    return 'rate_limit';
  }

  // 3. Número inválido / inexistente
  if (
    code === '131026' ||
    /not\s*a\s*valid\s*whatsapp|incapable\s*of\s*receiving|invalid\s*(phone|number|recipient)|unregistered|no\s*tiene\s*whatsapp|n[uú]mero\s*inv[aá]lido/i.test(lower)
  ) {
    return 'invalid_number';
  }

  // 4. Restricción del proveedor (cuenta, ventana 24h, plantilla pausada/no aprobada)
  if (
    ['131031', '131047', '132000', '132001', '132015', '133010'].includes(code) ||
    /re-engagement|24\s*hour|account\s*restrict|policy|template.*(paused|rejected|not\s*found)|business\s*account\s*locked/i.test(lower)
  ) {
    return 'provider_restriction';
  }

  // 5. Fallo temporal recuperable
  if (
    /\b503\b|\b502\b|\b504\b|etimedout|econnreset|temporar|try\s*again|retry\s*later|service\s*unavailable/i.test(lower)
  ) {
    return 'temporary_failure';
  }

  // 6. Error técnico (conexión, API, servidor, red)
  if (
    /\b500\b|econnrefused|enotfound|network|socket|timeout|axios|api\s*error|internal\s*server|bad\s*gateway|disconnected|session\s*closed/i.test(lower)
  ) {
    return 'technical_error';
  }

  // 7. Sin evidencia suficiente del proveedor:
  // Si hay patrón repetitivo documentado pero sin respuesta concluyente, no asumir spam definitivo.
  if (!raw || /fallo\s*de\s*entrega|unknown|desconocido|failed\s*to\s*send/i.test(lower)) {
    return hasRepetitiveContext ? 'possible_antispam_pending' : 'unknown_error';
  }

  return 'unknown_error';
}

const renderSimpleTemplate = (template: string, vars: Record<string, any> = {}): string => {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars || {})) {
    if (v === undefined || v === null) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\}`, 'gi'), String(v));
  }
  return out;
};

export async function getReconciliationFilterOptions(organizationId: string) {
  const [sedesRes, campaignsRes, remindersRes] = await Promise.all([
    supabase
      .from('sedes')
      .select('id, name')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true }),
    supabase
      .from('campaigns')
      .select('id, name')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('reminders')
      .select('id, name')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  const campaigns = [
    ...(campaignsRes.data || []).map((c: any) => ({ id: c.id, name: `[Campaña] ${c.name}` })),
    ...(remindersRes.data || []).map((r: any) => ({ id: r.id, name: `[Recordatorio] ${r.name}` })),
  ];

  return {
    sedes: (sedesRes.data || []).map((s: any) => ({ id: s.id, name: s.name })),
    campaigns,
  };
}

export async function getReconciliationReport(
  organizationId: string,
  rawFilters: ReconciliationFilters = {}
): Promise<ReconciliationReport> {
  const startDate = parseBoundary(rawFilters.startDate, true, 29);
  const endDate = parseBoundary(rawFilters.endDate, false, 0);
  const sedeId = String(rawFilters.sedeId || '').trim();
  const campaignId = String(rawFilters.campaignId || '').trim();
  const phoneFilter = normalizePhone(rawFilters.phone);

  const startIso = startDate.toISOString();
  const endIso = endDate.toISOString();

  // Cargar catálogos auxiliares (sedes, conexiones/proveedores, contactos)
  const [sedesRes, connectionsRes, contactsRows] = await Promise.all([
    supabase.from('sedes').select('id, name').eq('organization_id', organizationId),
    supabase.from('platform_connections').select('id, platform, display_name').eq('organization_id', organizationId),
    fetchPaged((from, to) =>
      supabase
        .from('contacts')
        .select('id, phone_number, sede_id')
        .eq('organization_id', organizationId)
        .range(from, to)
    ),
  ]);

  const sedeMap = new Map<string, string>();
  (sedesRes.data || []).forEach((s: any) => sedeMap.set(s.id, s.name));

  const connectionMap = new Map<string, { platform: string; name: string }>();
  (connectionsRes.data || []).forEach((c: any) => {
    connectionMap.set(c.id, {
      platform: c.platform || 'whatsapp',
      name: c.display_name || c.platform || 'WhatsApp',
    });
  });

  const phoneToSede = new Map<string, { sedeId: string; sedeName: string }>();
  const contactIdToInfo = new Map<string, { phone: string; sedeId: string; sedeName: string }>();
  contactsRows.forEach((c: any) => {
    const phone = normalizePhone(c.phone_number);
    const sId = c.sede_id || 'sin_sede';
    const sName = c.sede_id ? (sedeMap.get(c.sede_id) || 'Sede desconocida') : 'Sin sede';
    if (phone) phoneToSede.set(phone, { sedeId: sId, sedeName: sName });
    if (c.id) contactIdToInfo.set(c.id, { phone, sedeId: sId, sedeName: sName });
  });

  // Cargar campañas y recordatorios de la organización
  const [campaignsRes, remindersRes] = await Promise.all([
    supabase
      .from('campaigns')
      .select('id, name, message_template, whatsapp_connection_id, created_at')
      .eq('organization_id', organizationId),
    supabase
      .from('reminders')
      .select('id, name, message_template, whatsapp_connection_id, created_at')
      .eq('organization_id', organizationId),
  ]);

  const campaignsList = campaignsRes.data || [];
  const remindersList = remindersRes.data || [];

  const campaignMeta = new Map<string, { name: string; template: string; provider: string; sourceType: 'campaign' | 'reminder' }>();
  campaignsList.forEach((c: any) => {
    const conn = c.whatsapp_connection_id ? connectionMap.get(c.whatsapp_connection_id) : null;
    campaignMeta.set(c.id, {
      name: c.name || 'Campaña',
      template: c.message_template || '',
      provider: conn?.platform || 'whatsapp_cloud',
      sourceType: 'campaign',
    });
  });
  remindersList.forEach((r: any) => {
    const conn = r.whatsapp_connection_id ? connectionMap.get(r.whatsapp_connection_id) : null;
    campaignMeta.set(r.id, {
      name: r.name || 'Recordatorio',
      template: r.message_template || '',
      provider: conn?.platform || 'whatsapp_cloud',
      sourceType: 'reminder',
    });
  });

  interface RawAttempt {
    id: string;
    sourceType: 'campaign' | 'reminder' | 'direct';
    campaignId: string;
    campaignName: string;
    sedeId: string;
    sedeName: string;
    provider: string;
    phone: string;
    messageId: string;
    content: string;
    normalizedContent: string;
    contentHash: string;
    status: string;
    deliveredAt: string | null;
    readAt: string | null;
    sentAt: string | null;
    errorMessage: string | null;
    createdAt: string;
  }

  const rawAttempts: RawAttempt[] = [];

  // 1. Intentos desde campaign_contacts
  const targetCampaignIds = campaignId
    ? campaignsList.filter((c: any) => c.id === campaignId).map((c: any) => c.id)
    : campaignsList.map((c: any) => c.id);

  for (let i = 0; i < targetCampaignIds.length; i += 50) {
    const ids = targetCampaignIds.slice(i, i + 50);
    const rows = await fetchPaged((from, to) =>
      supabase
        .from('campaign_contacts')
        .select('*')
        .in('campaign_id', ids)
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .range(from, to)
    );
    rows.forEach((r: any) => {
      const phone = normalizePhone(r.phone);
      if (!phone) return;
      if (phoneFilter && !phone.includes(phoneFilter)) return;
      const sedeInfo = phoneToSede.get(phone) || { sedeId: 'sin_sede', sedeName: 'Sin sede' };
      if (sedeId && sedeInfo.sedeId !== sedeId) return;
      const meta = campaignMeta.get(r.campaign_id);
      const rendered = renderSimpleTemplate(meta?.template || '', r.variables || {});
      const norm = normalizeContent(rendered || meta?.name || '');
      rawAttempts.push({
        id: r.id,
        sourceType: 'campaign',
        campaignId: r.campaign_id,
        campaignName: meta?.name || 'Campaña',
        sedeId: sedeInfo.sedeId,
        sedeName: sedeInfo.sedeName,
        provider: meta?.provider || 'whatsapp_cloud',
        phone,
        messageId: r.whatsapp_message_id || '',
        content: rendered || meta?.name || '',
        normalizedContent: norm,
        contentHash: hashContent(norm),
        status: String(r.status || 'pending').toLowerCase(),
        deliveredAt: r.delivered_at || null,
        readAt: r.read_at || null,
        sentAt: r.sent_at || r.created_at || null,
        errorMessage: r.error_message || null,
        createdAt: r.created_at,
      });
    });
  }

  // 2. Intentos desde reminder_contacts
  const targetReminderIds = campaignId
    ? remindersList.filter((r: any) => r.id === campaignId).map((r: any) => r.id)
    : remindersList.map((r: any) => r.id);

  for (let i = 0; i < targetReminderIds.length; i += 50) {
    const ids = targetReminderIds.slice(i, i + 50);
    const rows = await fetchPaged((from, to) =>
      supabase
        .from('reminder_contacts')
        .select('*')
        .in('reminder_id', ids)
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .range(from, to)
    );
    rows.forEach((r: any) => {
      const phone = normalizePhone(r.phone);
      if (!phone) return;
      if (phoneFilter && !phone.includes(phoneFilter)) return;
      const sedeInfo = phoneToSede.get(phone) || { sedeId: 'sin_sede', sedeName: 'Sin sede' };
      if (sedeId && sedeInfo.sedeId !== sedeId) return;
      const meta = campaignMeta.get(r.reminder_id);
      const rendered = renderSimpleTemplate(meta?.template || '', r.variables || {});
      const norm = normalizeContent(rendered || meta?.name || '');
      rawAttempts.push({
        id: r.id,
        sourceType: 'reminder',
        campaignId: r.reminder_id,
        campaignName: meta?.name || 'Recordatorio',
        sedeId: sedeInfo.sedeId,
        sedeName: sedeInfo.sedeName,
        provider: meta?.provider || 'whatsapp_cloud',
        phone,
        messageId: r.whatsapp_message_id || '',
        content: rendered || meta?.name || '',
        normalizedContent: norm,
        contentHash: hashContent(norm),
        status: String(r.status || 'pending').toLowerCase(),
        deliveredAt: r.delivered_at || null,
        readAt: r.read_at || null,
        sentAt: r.sent_at || r.created_at || null,
        errorMessage: r.error_message || null,
        createdAt: r.created_at,
      });
    });
  }

  // 3. Mensajes outbound directos (cuando no se filtró por campaña específica) para detectar reintentos técnicos y envíos repetidos
  const outboundMessages = !campaignId
    ? await fetchPaged((from, to) =>
        supabase
          .from('messages')
          .select('id, contact_id, content, status, whatsapp_message_id, created_at')
          .eq('organization_id', organizationId)
          .eq('direction', 'outbound')
          .gte('created_at', startIso)
          .lte('created_at', endIso)
          .range(from, to)
      )
    : [];

  // Mapear wamid de mensajes para enriquecer entregas/lecturas reales
  const wamidStatusMap = new Map<string, string>();
  outboundMessages.forEach((m: any) => {
    if (m.whatsapp_message_id && m.status) {
      wamidStatusMap.set(m.whatsapp_message_id, String(m.status).toLowerCase());
    }
  });

  // Agregar mensajes outbound que no corresponden a ningún wamid ya capturado por campañas/recordatorios
  const capturedWamids = new Set(rawAttempts.map((a) => a.messageId).filter(Boolean));
  outboundMessages.forEach((m: any) => {
    if (m.whatsapp_message_id && capturedWamids.has(m.whatsapp_message_id)) return;
    const cInfo = contactIdToInfo.get(m.contact_id);
    if (!cInfo || !cInfo.phone) return;
    if (phoneFilter && !cInfo.phone.includes(phoneFilter)) return;
    if (sedeId && cInfo.sedeId !== sedeId) return;
    const norm = normalizeContent(m.content || '');
    if (!norm) return;
    rawAttempts.push({
      id: m.id,
      sourceType: 'direct',
      campaignId: 'direct_outbound',
      campaignName: 'Envío directo / Bot',
      sedeId: cInfo.sedeId,
      sedeName: cInfo.sedeName,
      provider: 'whatsapp',
      phone: cInfo.phone,
      messageId: m.whatsapp_message_id || '',
      content: String(m.content || ''),
      normalizedContent: norm,
      contentHash: hashContent(norm),
      status: String(m.status || 'sent').toLowerCase(),
      deliveredAt: m.status === 'delivered' || m.status === 'read' ? m.created_at : null,
      readAt: m.status === 'read' ? m.created_at : null,
      sentAt: m.created_at,
      errorMessage: null,
      createdAt: m.created_at,
    });
  });

  // Enriquecer estado con wamidStatusMap cuando el registro de campaña/recordatorio no fue actualizado
  rawAttempts.forEach((a) => {
    if (a.messageId && wamidStatusMap.has(a.messageId)) {
      const mStatus = wamidStatusMap.get(a.messageId)!;
      if (mStatus === 'read') {
        a.readAt = a.readAt || a.sentAt;
        a.deliveredAt = a.deliveredAt || a.sentAt;
        if (a.status === 'pending' || a.status === 'sent') a.status = 'read';
      } else if (mStatus === 'delivered') {
        a.deliveredAt = a.deliveredAt || a.sentAt;
        if (a.status === 'pending' || a.status === 'sent') a.status = 'delivered';
      } else if (mStatus === 'failed' && a.status !== 'delivered' && a.status !== 'read') {
        a.status = 'failed';
      }
    }
  });

  // Contar frecuencia por (phone + contentHash) across ALL campaigns para identificar comunicación repetitiva
  const phoneContentCounts = new Map<string, { count: number; campaigns: Set<string> }>();
  const phoneCampaignContentCounts = new Map<string, number>();

  rawAttempts.forEach((a) => {
    const pcKey = `${a.phone}|${a.contentHash}`;
    const pcEntry = phoneContentCounts.get(pcKey) || { count: 0, campaigns: new Set<string>() };
    pcEntry.count++;
    pcEntry.campaigns.add(a.campaignId);
    phoneContentCounts.set(pcKey, pcEntry);

    const pccKey = `${a.phone}|${a.campaignId}|${a.contentHash}`;
    phoneCampaignContentCounts.set(pccKey, (phoneCampaignContentCounts.get(pccKey) || 0) + 1);
  });

  // Agrupar intentos en comunicaciones lógicas únicas:
  // Un mismo messageId o una misma combinación (phone + campaignId + contentHash) dentro de la misma campaña forma una comunicación lógica
  // (los intentos adicionales se registran como reintentos técnicos o duplicados lógicos según corresponda).
  const logicalGroups = new Map<string, RawAttempt[]>();
  rawAttempts.forEach((a) => {
    const logicalKey = `${a.phone}|${a.campaignId}|${a.contentHash}`;
    const list = logicalGroups.get(logicalKey) || [];
    list.push(a);
    logicalGroups.set(logicalKey, list);
  });

  // Contadores independientes (Sección D)
  let totalLogicalCommunications = 0;
  const totalSendAttempts = rawAttempts.length;
  let totalProviderAccepted = 0;
  let totalConfirmedDeliveries = 0;
  let totalDefinitiveFailures = 0;
  let totalAntispamFailures = 0;
  let totalRateLimitFailures = 0;
  let totalTechnicalFailures = 0;
  let totalPending = 0;
  let totalDuplicatesIdentified = 0;

  let logicalDuplicatesCount = 0;
  let technicalRetriesCount = 0;
  let repetitiveCommunicationsCount = 0;
  let historicalOverwrittenCount = 0;

  const failureCounts: Record<FailureCategory, number> = {
    technical_error: 0,
    invalid_number: 0,
    antispam_block: 0,
    rate_limit: 0,
    provider_restriction: 0,
    temporary_failure: 0,
    possible_antispam_pending: 0,
    unknown_error: 0,
  };

  // Estructuras de diagnóstico antispam (Sección E)
  const repNumbersMap = new Map<string, { phone: string; totalAttempts: number; campaigns: Set<string>; antispamBlocks: number; lastSentAt: string | null }>();
  const freqContentMap = new Map<string, { contentPreview: string; contentHash: string; sendCount: number; recipients: Set<string>; antispamBlocks: number }>();
  const campDiagMap = new Map<string, { campaignId: string; campaignName: string; sourceType: 'campaign' | 'reminder' | 'direct'; totalAttempts: number; delivered: number; antispamBlocks: number; rateLimitBlocks: number; failed: number }>();
  const sedeDiagMap = new Map<string, { sedeId: string; sedeName: string; totalAttempts: number; delivered: number; failed: number; antispamBlocks: number }>();
  const periodDiagMap = new Map<string, { period: string; totalAttempts: number; antispamBlocks: number; rateLimitBlocks: number; otherFailures: number }>();
  const providerDiagMap = new Map<string, { provider: string; totalAttempts: number; antispamBlocks: number; rateLimitBlocks: number; providerRestrictions: number; technicalErrors: number }>();

  const consolidatedRecords: ReconciliationReport['records'] = [];

  for (const [logicalKey, group] of logicalGroups.entries()) {
    group.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    totalLogicalCommunications++;

    const representative = group[group.length - 1];
    const attempts = group.length;
    const pcInfo = phoneContentCounts.get(`${representative.phone}|${representative.contentHash}`);
    const hasRepetitiveContext = (pcInfo?.count || 0) > 1;

    // Clasificar tipo de repetición (Sección A)
    let repetitionType: RepetitionType = 'unique';
    if (attempts > 1) {
      // Múltiples registros en la misma campaña y destinatario
      const distinctWamids = new Set(group.map((g) => g.messageId).filter(Boolean));
      const hasEarlierFailureBeforeSuccess = group.some((g) => g.status === 'failed') &&
        group.some((g) => g.status === 'delivered' || g.status === 'read' || !!g.deliveredAt || !!g.readAt);

      if (hasEarlierFailureBeforeSuccess) {
        historicalOverwrittenCount++;
      }

      if (distinctWamids.size <= 1 && group.some((g) => g.status === 'failed')) {
        repetitionType = 'technical_retry';
        technicalRetriesCount += attempts - 1;
      } else {
        repetitionType = 'logical_duplicate';
        logicalDuplicatesCount += attempts - 1;
        totalDuplicatesIdentified += attempts - 1;
      }
    } else if ((pcInfo?.campaigns.size || 0) > 1) {
      repetitionType = 'repetitive_communication';
      repetitiveCommunicationsCount++;
    }

    // Regla D: los intentos fallidos anteriores NO convierten una comunicación finalmente entregada en fallida.
    const anyDelivered = group.some((g) => g.status === 'delivered' || g.status === 'read' || !!g.deliveredAt || !!g.readAt);
    const anyAccepted = group.some((g) => g.status === 'sent' || g.status === 'delivered' || g.status === 'read' || !!g.messageId);
    const anyFailed = group.some((g) => g.status === 'failed');

    let finalStatus: 'delivered' | 'accepted' | 'failed' | 'pending';
    if (anyDelivered) {
      finalStatus = 'delivered';
      totalConfirmedDeliveries++;
      totalProviderAccepted++;
    } else if (anyAccepted && !group.every((g) => g.status === 'failed')) {
      // Si el último intento no falló, está aceptado por el proveedor (pendiente de confirmación de entrega)
      if (representative.status === 'failed') {
        finalStatus = 'failed';
      } else {
        finalStatus = 'accepted';
        totalProviderAccepted++;
        totalPending++;
      }
    } else if (anyFailed) {
      finalStatus = 'failed';
    } else {
      finalStatus = 'pending';
      totalPending++;
    }

    // Clasificación del fallo (Sección B)
    let failureCategory: FailureCategory | null = null;
    const failedEntry = [...group].reverse().find((g) => g.status === 'failed');
    if (finalStatus === 'failed') {
      totalDefinitiveFailures++;
      failureCategory = classifyFailureReason(failedEntry?.errorMessage, hasRepetitiveContext);
      failureCounts[failureCategory]++;
      if (failureCategory === 'antispam_block') totalAntispamFailures++;
      if (failureCategory === 'rate_limit') totalRateLimitFailures++;
      if (failureCategory === 'technical_error') totalTechnicalFailures++;
    }

    // Acumular diagnósticos por intento real (para reflejar carga real en proveedor/sede/campaña)
    group.forEach((attempt) => {
      const attemptFailed = attempt.status === 'failed';
      const attemptFailureCat = attemptFailed
        ? classifyFailureReason(attempt.errorMessage, hasRepetitiveContext)
        : null;
      const isAntispam = attemptFailureCat === 'antispam_block';
      const isRateLimit = attemptFailureCat === 'rate_limit';
      const isProviderRestr = attemptFailureCat === 'provider_restriction';
      const isTechErr = attemptFailureCat === 'technical_error';
      const isDeliveredAttempt = attempt.status === 'delivered' || attempt.status === 'read' || !!attempt.deliveredAt || !!attempt.readAt;

      // Números repetitivos
      const rn = repNumbersMap.get(attempt.phone) || {
        phone: attempt.phone,
        totalAttempts: 0,
        campaigns: new Set<string>(),
        antispamBlocks: 0,
        lastSentAt: null,
      };
      rn.totalAttempts++;
      rn.campaigns.add(attempt.campaignId);
      if (isAntispam) rn.antispamBlocks++;
      if (!rn.lastSentAt || (attempt.sentAt && attempt.sentAt > rn.lastSentAt)) {
        rn.lastSentAt = attempt.sentAt;
      }
      repNumbersMap.set(attempt.phone, rn);

      // Contenido frecuente
      const fc = freqContentMap.get(attempt.contentHash) || {
        contentPreview: attempt.content.slice(0, 120) || '(Sin contenido)',
        contentHash: attempt.contentHash,
        sendCount: 0,
        recipients: new Set<string>(),
        antispamBlocks: 0,
      };
      fc.sendCount++;
      fc.recipients.add(attempt.phone);
      if (isAntispam) fc.antispamBlocks++;
      freqContentMap.set(attempt.contentHash, fc);

      // Campañas con rechazos antispam
      const cd = campDiagMap.get(attempt.campaignId) || {
        campaignId: attempt.campaignId,
        campaignName: attempt.campaignName,
        sourceType: attempt.sourceType,
        totalAttempts: 0,
        delivered: 0,
        antispamBlocks: 0,
        rateLimitBlocks: 0,
        failed: 0,
      };
      cd.totalAttempts++;
      if (isDeliveredAttempt) cd.delivered++;
      if (attemptFailed) cd.failed++;
      if (isAntispam) cd.antispamBlocks++;
      if (isRateLimit) cd.rateLimitBlocks++;
      campDiagMap.set(attempt.campaignId, cd);

      // Sedes con tasa de fallos
      const sd = sedeDiagMap.get(attempt.sedeId) || {
        sedeId: attempt.sedeId,
        sedeName: attempt.sedeName,
        totalAttempts: 0,
        delivered: 0,
        failed: 0,
        antispamBlocks: 0,
      };
      sd.totalAttempts++;
      if (isDeliveredAttempt) sd.delivered++;
      if (attemptFailed) sd.failed++;
      if (isAntispam) sd.antispamBlocks++;
      sedeDiagMap.set(attempt.sedeId, sd);

      // Periodos (YYYY-MM-DD)
      const dayKey = (attempt.sentAt || attempt.createdAt || '').slice(0, 10) || 'Sin fecha';
      const pd = periodDiagMap.get(dayKey) || {
        period: dayKey,
        totalAttempts: 0,
        antispamBlocks: 0,
        rateLimitBlocks: 0,
        otherFailures: 0,
      };
      pd.totalAttempts++;
      if (isAntispam) pd.antispamBlocks++;
      else if (isRateLimit) pd.rateLimitBlocks++;
      else if (attemptFailed) pd.otherFailures++;
      periodDiagMap.set(dayKey, pd);

      // Proveedores
      const pr = providerDiagMap.get(attempt.provider) || {
        provider: attempt.provider,
        totalAttempts: 0,
        antispamBlocks: 0,
        rateLimitBlocks: 0,
        providerRestrictions: 0,
        technicalErrors: 0,
      };
      pr.totalAttempts++;
      if (isAntispam) pr.antispamBlocks++;
      if (isRateLimit) pr.rateLimitBlocks++;
      if (isProviderRestr) pr.providerRestrictions++;
      if (isTechErr) pr.technicalErrors++;
      providerDiagMap.set(attempt.provider, pr);
    });

    consolidatedRecords.push({
      id: representative.id,
      logicalKey,
      sourceType: representative.sourceType,
      campaignId: representative.campaignId,
      campaignName: representative.campaignName,
      sedeName: representative.sedeName,
      provider: representative.provider,
      phone: representative.phone,
      messageId: representative.messageId,
      contentPreview: representative.content.slice(0, 100),
      attempts,
      finalStatus,
      failureCategory,
      failureCategoryLabel: failureCategory ? FAILURE_CATEGORY_LABELS[failureCategory] : '—',
      repetitionType,
      repetitionTypeLabel: REPETITION_TYPE_LABELS[repetitionType],
      providerResponse: failedEntry?.errorMessage || (finalStatus === 'delivered' ? 'Entregado confirmado' : 'Aceptado / En proceso'),
      sentAt: representative.sentAt,
    });
  }

  // Conciliación matemática verificable (Secciones C y F)
  const rawSentRecords = totalSendAttempts;
  const mathematicalDifference = rawSentRecords - totalConfirmedDeliveries - totalDefinitiveFailures - totalPending;
  const explanations: DifferenceExplanationItem[] = [];

  if (technicalRetriesCount > 0) {
    explanations.push({
      category: 'Reintentos técnicos contabilizados varias veces',
      count: technicalRetriesCount,
      description: 'Intentos repetidos sobre una misma comunicación lógica (unificados en el conteo lógico).',
      verifiableSource: 'Agrupación por teléfono + campaña + contenido + wamid',
    });
  }
  if (logicalDuplicatesCount > 0) {
    explanations.push({
      category: 'Duplicados lógicos en registros',
      count: logicalDuplicatesCount,
      description: 'Registros equivalentes para el mismo destinatario dentro de la misma campaña o recordatorio.',
      verifiableSource: 'campaign_contacts / reminder_contacts',
    });
  }
  if (historicalOverwrittenCount > 0) {
    explanations.push({
      category: 'Estados históricos sobrescritos tras reintento',
      count: historicalOverwrittenCount,
      description: 'Comunicaciones que tuvieron un fallo previo pero finalmente se confirmaron como entregadas.',
      verifiableSource: 'Historial de intentos y estados en messages',
    });
  }
  if (totalAntispamFailures > 0) {
    explanations.push({
      category: 'Bloqueos antispam (permanecen como fallos de entrega)',
      count: totalAntispamFailures,
      description: 'Rechazos por políticas antispam del proveedor; no se descuentan de los fallos totales.',
      verifiableSource: 'Códigos Meta 131048 / 131049 / 131050',
    });
  }
  if (totalRateLimitFailures + failureCounts.provider_restriction > 0) {
    explanations.push({
      category: 'Límites de frecuencia y restricciones del proveedor',
      count: totalRateLimitFailures + failureCounts.provider_restriction,
      description: 'Mensajes rechazados por throttling, ventana de 24h o restricciones de cuenta/plantilla.',
      verifiableSource: 'Códigos Meta 130429 / 131056 / 131047 / 131031',
    });
  }
  if (totalPending > 0) {
    explanations.push({
      category: 'Mensajes pendientes de confirmación',
      count: totalPending,
      description: 'Intentos aceptados por el proveedor o en cola sin webhook definitivo de entrega o fallo.',
      verifiableSource: 'Registros en estado sent / pending sin delivered_at ni failed',
    });
  }

  const explainedRetriesAndDupes = technicalRetriesCount + logicalDuplicatesCount;
  const unexplainedDifference = Math.abs(mathematicalDifference - explainedRetriesAndDupes);
  const isReconciled = unexplainedDifference === 0;
  const auditStatus = isReconciled
    ? 'Conciliado con trazabilidad verificable'
    : `Diferencia residual de ${unexplainedDifference} registro(s) requiere revisión de webhooks`;

  const uniqueRecipientsCount = repNumbersMap.size;
  const avgFrequencyPerRecipient = uniqueRecipientsCount > 0
    ? Math.round((totalSendAttempts / uniqueRecipientsCount) * 100) / 100
    : 0;

  const failureClassification = (Object.keys(FAILURE_CATEGORY_LABELS) as FailureCategory[]).map((cat) => {
    const count = failureCounts[cat];
    return {
      category: cat,
      label: FAILURE_CATEGORY_LABELS[cat],
      count,
      percentage: totalDefinitiveFailures > 0 ? Math.round((count / totalDefinitiveFailures) * 1000) / 10 : 0,
      remainsAsDeliveryFailure: true,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    filters: {
      startDate: startIso.slice(0, 10),
      endDate: endIso.slice(0, 10),
      sedeId,
      campaignId,
      phone: phoneFilter,
    },
    indicators: {
      totalLogicalCommunications,
      totalSendAttempts,
      totalProviderAccepted,
      totalConfirmedDeliveries,
      totalDefinitiveFailures,
      totalAntispamFailures,
      totalRateLimitFailures,
      totalTechnicalFailures,
      totalPending,
      totalDuplicatesIdentified,
      avgFrequencyPerRecipient,
    },
    reconciliation: {
      rawSentRecords,
      confirmedDeliveries: totalConfirmedDeliveries,
      definitiveFailures: totalDefinitiveFailures,
      pendingConfirmation: totalPending,
      mathematicalDifference,
      explainedDifference: explainedRetriesAndDupes,
      unexplainedDifference,
      isReconciled,
      auditStatus,
      explanations,
    },
    failureClassification,
    repetitionSummary: {
      logicalDuplicates: logicalDuplicatesCount,
      technicalRetries: technicalRetriesCount,
      repetitiveCommunications: repetitiveCommunicationsCount,
    },
    diagnostics: {
      repetitiveNumbers: Array.from(repNumbersMap.values())
        .filter((n) => n.totalAttempts > 1 || n.antispamBlocks > 0)
        .map((n) => ({
          phone: n.phone,
          totalAttempts: n.totalAttempts,
          uniqueCampaigns: n.campaigns.size,
          antispamBlocks: n.antispamBlocks,
          lastSentAt: n.lastSentAt,
        }))
        .sort((a, b) => b.totalAttempts - a.totalAttempts)
        .slice(0, 100),
      frequentContents: Array.from(freqContentMap.values())
        .map((c) => ({
          contentPreview: c.contentPreview,
          contentHash: c.contentHash,
          sendCount: c.sendCount,
          uniqueRecipients: c.recipients.size,
          antispamBlocks: c.antispamBlocks,
        }))
        .sort((a, b) => b.sendCount - a.sendCount)
        .slice(0, 50),
      campaignsWithAntispam: Array.from(campDiagMap.values())
        .map((c) => ({
          campaignId: c.campaignId,
          campaignName: c.campaignName,
          sourceType: c.sourceType,
          totalAttempts: c.totalAttempts,
          delivered: c.delivered,
          antispamBlocks: c.antispamBlocks,
          rateLimitBlocks: c.rateLimitBlocks,
          failureRate: c.totalAttempts > 0 ? Math.round((c.failed / c.totalAttempts) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.antispamBlocks - a.antispamBlocks || b.failureRate - a.failureRate),
      sedesFailureRates: Array.from(sedeDiagMap.values())
        .map((s) => ({
          ...s,
          failureRate: s.totalAttempts > 0 ? Math.round((s.failed / s.totalAttempts) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.failureRate - a.failureRate),
      periodsWithBlocks: Array.from(periodDiagMap.values()).sort((a, b) => a.period.localeCompare(b.period)),
      providersRestrictions: Array.from(providerDiagMap.values()).sort((a, b) => b.antispamBlocks - a.antispamBlocks),
    },
    records: consolidatedRecords.slice(0, 2000),
  };
}

export function buildReconciliationWorkbook(report: ReconciliationReport): Buffer {
  const wb = XLSX.utils.book_new();

  // Hoja 1: Resumen e Indicadores
  const summaryRows = [
    ['REPORTE DE CONCILIACIÓN MATEMÁTICA Y DIAGNÓSTICO ANTISPAM'],
    ['Generado el', report.generatedAt],
    ['Periodo', `${report.filters.startDate} a ${report.filters.endDate}`],
    ['Estado de auditoría', report.reconciliation.auditStatus],
    [],
    ['INDICADORES INDEPENDIENTES', 'VALOR'],
    ['Total de comunicaciones lógicas únicas', report.indicators.totalLogicalCommunications],
    ['Total de intentos de envío', report.indicators.totalSendAttempts],
    ['Total de intentos aceptados por el proveedor', report.indicators.totalProviderAccepted],
    ['Total de entregas confirmadas', report.indicators.totalConfirmedDeliveries],
    ['Total de fallos definitivos', report.indicators.totalDefinitiveFailures],
    ['Total de fallos antispam', report.indicators.totalAntispamFailures],
    ['Total de fallos por límite de frecuencia', report.indicators.totalRateLimitFailures],
    ['Total de fallos técnicos', report.indicators.totalTechnicalFailures],
    ['Total de mensajes pendientes', report.indicators.totalPending],
    ['Total de duplicados identificados', report.indicators.totalDuplicatesIdentified],
    ['Frecuencia promedio por destinatario', report.indicators.avgFrequencyPerRecipient],
    [],
    ['EXPLICACIÓN DE DIFERENCIAS', 'CANTIDAD', 'DESCRIPCIÓN', 'FUENTE VERIFICABLE'],
    ...report.reconciliation.explanations.map((e) => [e.category, e.count, e.description, e.verifiableSource]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Conciliacion');

  // Hoja 2: Clasificación de Fallos
  const failRows = [
    ['Categoría', 'Cantidad', '% sobre Fallos', 'Permanece como Fallo Real'],
    ...report.failureClassification.map((f) => [f.label, f.count, `${f.percentage}%`, f.remainsAsDeliveryFailure ? 'Sí' : 'No']),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(failRows), 'Clasificacion_Fallos');

  // Hoja 3: Diagnóstico Antispam (Campañas, Sedes, Periodos, Proveedores)
  const diagRows = [
    ['NÚMEROS CON ENVÍOS REPETITIVOS'],
    ['Teléfono', 'Intentos Totales', 'Campañas Únicas', 'Bloqueos Antispam', 'Último Envío'],
    ...report.diagnostics.repetitiveNumbers.map((n) => [n.phone, n.totalAttempts, n.uniqueCampaigns, n.antispamBlocks, n.lastSentAt || '—']),
    [],
    ['CAMPAÑAS CON RECHAZOS ANTISPAM'],
    ['Campaña / Recordatorio', 'Tipo', 'Intentos', 'Entregados', 'Antispam', 'Límite Frec.', 'Tasa Fallo %'],
    ...report.diagnostics.campaignsWithAntispam.map((c) => [c.campaignName, c.sourceType, c.totalAttempts, c.delivered, c.antispamBlocks, c.rateLimitBlocks, `${c.failureRate}%`]),
    [],
    ['SEDES CON TASA DE FALLOS'],
    ['Sede', 'Intentos', 'Entregados', 'Fallidos', 'Antispam', 'Tasa Fallo %'],
    ...report.diagnostics.sedesFailureRates.map((s) => [s.sedeName, s.totalAttempts, s.delivered, s.failed, s.antispamBlocks, `${s.failureRate}%`]),
    [],
    ['PERIODOS CON BLOQUEOS'],
    ['Fecha', 'Intentos', 'Antispam', 'Límite Frec.', 'Otros Fallos'],
    ...report.diagnostics.periodsWithBlocks.map((p) => [p.period, p.totalAttempts, p.antispamBlocks, p.rateLimitBlocks, p.otherFailures]),
    [],
    ['PROVEEDORES CON RESTRICCIONES'],
    ['Proveedor', 'Intentos', 'Antispam', 'Límite Frec.', 'Restricciones', 'Errores Técnicos'],
    ...report.diagnostics.providersRestrictions.map((p) => [p.provider, p.totalAttempts, p.antispamBlocks, p.rateLimitBlocks, p.providerRestrictions, p.technicalErrors]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(diagRows), 'Diagnostico_Antispam');

  // Hoja 4: Trazabilidad Individual
  const traceRows = [
    ['Teléfono', 'Campaña / Origen', 'Sede', 'Proveedor', 'Intentos', 'Estado Final', 'Categoría de Fallo', 'Tipo Repetición', 'Respuesta Proveedor', 'Fecha Envío'],
    ...report.records.map((r) => [
      r.phone,
      r.campaignName,
      r.sedeName,
      r.provider,
      r.attempts,
      r.finalStatus,
      r.failureCategoryLabel,
      r.repetitionTypeLabel,
      r.providerResponse,
      r.sentAt || '—',
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(traceRows), 'Trazabilidad');

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}
