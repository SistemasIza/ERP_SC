import * as XLSX from 'xlsx';
import { supabase } from '../../core/config/supabase';

export const REPORT_SOURCES = ['conversations', 'campaigns', 'reminders', 'leads'] as const;
export type ReportSource = typeof REPORT_SOURCES[number];

export interface ReportMetric {
  label: string;
  value: string | number;
  hint?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'datetime' | 'status' | 'tags';
}

export interface ReportSection {
  key: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: Record<string, any>[];
}

export interface GeneralReport {
  mode: 'general';
  source: ReportSource;
  title: string;
  description: string;
  generatedAt: string;
  filters: {
    startDate: string;
    endDate: string;
    status: string;
    channel: string;
    search: string;
  };
  summary: ReportMetric[];
  columns: ReportColumn[];
  rows: Record<string, any>[];
}

export interface DetailReport {
  mode: 'specific';
  source: ReportSource;
  title: string;
  generatedAt: string;
  entity: Record<string, any>;
  summary: ReportMetric[];
  sections: ReportSection[];
}

interface NormalizedFilters {
  startDate: Date;
  endDate: Date;
  status: string;
  channel: string;
  search: string;
}

export class ReportValidationError extends Error {}
export class ReportNotFoundError extends Error {}

const SOURCE_META: Record<ReportSource, { title: string; description: string }> = {
  conversations: {
    title: 'Reporte de conversaciones',
    description: 'Resumen de atención por canal, estado, asignación y lead.',
  },
  campaigns: {
    title: 'Reporte de campañas',
    description: 'Resultados consolidados de campañas masivas y contactos gestionados.',
  },
  reminders: {
    title: 'Reporte de recordatorios',
    description: 'Ejecuciones, entregas, fallos y programación de recordatorios.',
  },
  leads: {
    title: 'Reporte de leads',
    description: 'Seguimiento de clientes potenciales y su actividad conversacional.',
  },
};

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PAGE_SIZE = 1000;

const chunk = <T,>(items: T[], size = 100): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const fetchAll = async (buildQuery: (from: number, to: number) => any): Promise<any[]> => {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += batch.length;
    if (from >= 100000) throw new Error('El reporte supera el límite de 100 000 registros.');
  }

  return rows;
};

const parseBoundary = (value: unknown, startOfDay: boolean): Date => {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new ReportValidationError('Las fechas deben usar el formato AAAA-MM-DD.');
  }
  const date = new Date(`${raw}T${startOfDay ? '00:00:00.000' : '23:59:59.999'}Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new ReportValidationError('Una de las fechas no es válida.');
  }
  return date;
};

export const normalizeReportFilters = (query: Record<string, any>): NormalizedFilters => {
  const endDate = query.endDate ? parseBoundary(query.endDate, false) : new Date();
  const startDate = query.startDate ? parseBoundary(query.startDate, true) : new Date(endDate);
  if (!query.startDate) {
    startDate.setUTCDate(startDate.getUTCDate() - 29);
    startDate.setUTCHours(0, 0, 0, 0);
  }
  if (startDate > endDate) throw new ReportValidationError('La fecha inicial no puede ser mayor que la fecha final.');

  return {
    startDate,
    endDate,
    status: String(query.status || '').trim().slice(0, 50),
    channel: String(query.channel || '').trim().toLowerCase().slice(0, 30),
    search: String(query.search || '').trim().slice(0, 120),
  };
};

export const isReportSource = (value: string): value is ReportSource =>
  REPORT_SOURCES.includes(value as ReportSource);

const requireUuid = (value: string) => {
  if (!UUID_PATTERN.test(value)) throw new ReportValidationError('El registro seleccionado no es válido.');
};

const safeSearch = (value: string) => value.replace(/[%,()]/g, ' ').replace(/\s+/g, ' ').trim();

const applyDateRange = (query: any, column: string, filters: NormalizedFilters) =>
  query.gte(column, filters.startDate.toISOString()).lte(column, filters.endDate.toISOString());

const percent = (part: number, total: number) => total > 0 ? Math.round((part / total) * 1000) / 10 : 0;

const channelValues = (channel: string): string[] => {
  if (channel === 'whatsapp') return ['whatsapp', 'whatsapp_cloud'];
  if (channel === 'messenger') return ['messenger', 'facebook_messenger', 'facebook'];
  return channel ? [channel] : [];
};

const channelLabel = (value: string) => {
  if (value === 'whatsapp' || value === 'whatsapp_cloud') return 'WhatsApp';
  if (value === 'facebook_messenger' || value === 'facebook' || value === 'messenger') return 'Messenger';
  if (value === 'instagram') return 'Instagram';
  if (value === 'telegram') return 'Telegram';
  if (value === 'tiktok') return 'TikTok';
  return value ? value.replace(/_/g, ' ') : 'Sin canal';
};

const conversationStatusLabels: Record<string, string> = {
  open: 'Abierta',
  closed: 'Cerrada',
  archived: 'Archivada',
  pending: 'Pendiente',
};

const sendStatusLabels: Record<string, string> = {
  draft: 'Borrador',
  ready: 'Lista',
  scheduled: 'Programada',
  sending: 'Enviando',
  paused: 'Pausada',
  completed: 'Completada',
  cancelled: 'Cancelada',
  failed: 'Fallida',
  pending: 'Pendiente',
  sent: 'Enviada',
  skipped: 'Omitida',
  delivered: 'Entregada',
  read: 'Leída',
  received: 'Recibida',
};

const scheduleLabels: Record<string, string> = {
  now: 'Inmediato',
  once: 'Una vez',
  recurring: 'Recurrente',
};

const messageDirectionLabels: Record<string, string> = {
  inbound: 'Entrante',
  outbound: 'Saliente',
};

const messageTypeLabels: Record<string, string> = {
  text: 'Texto',
  image: 'Imagen',
  audio: 'Audio',
  video: 'Video',
  document: 'Documento',
  sticker: 'Sticker',
  location: 'Ubicación',
  contacts: 'Contacto',
  button: 'Botón',
  reaction: 'Reacción',
};

const getUnreadCounts = async (organizationId: string, conversationIds: string[]) => {
  const counts = new Map<string, number>();
  for (const ids of chunk(conversationIds)) {
    const rows = await fetchAll((from, to) => supabase
      .from('messages')
      .select('conversation_id')
      .eq('organization_id', organizationId)
      .in('conversation_id', ids)
      .eq('direction', 'inbound')
      .neq('status', 'read')
      .order('id')
      .range(from, to));
    for (const row of rows) counts.set(row.conversation_id, (counts.get(row.conversation_id) || 0) + 1);
  }
  return counts;
};

const getConversationCountsByContact = async (organizationId: string, contactIds: string[]) => {
  const counts = new Map<string, number>();
  for (const ids of chunk(contactIds)) {
    const rows = await fetchAll((from, to) => supabase
      .from('conversations')
      .select('contact_id')
      .eq('organization_id', organizationId)
      .in('contact_id', ids)
      .order('id')
      .range(from, to));
    for (const row of rows) counts.set(row.contact_id, (counts.get(row.contact_id) || 0) + 1);
  }
  return counts;
};

const getMessagesForConversations = async (organizationId: string, conversationIds: string[]) => {
  const messages: any[] = [];
  for (const ids of chunk(conversationIds)) {
    messages.push(...await fetchAll((from, to) => supabase
      .from('messages')
      .select('id, conversation_id, direction, type, content, status, media_url, created_at')
      .eq('organization_id', organizationId)
      .in('conversation_id', ids)
      .order('created_at')
      .order('id')
      .range(from, to)));
  }
  return messages.sort((a, b) =>
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id.localeCompare(b.id));
};

const variableKeys = (rows: any[]) => Array.from(new Set(rows.flatMap(row =>
  row.variables && typeof row.variables === 'object' ? Object.keys(row.variables) : []))).sort();

const renderTemplate = (template: string, variables: Record<string, any>) =>
  String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) =>
    variables[key] === undefined || variables[key] === null ? `{{${key}}}` : String(variables[key]));

const buildMessageRows = (messages: any[]) => messages.map(message => ({
  ...message,
  direction: messageDirectionLabels[message.direction] || message.direction,
  type: messageTypeLabels[message.type] || message.type,
  status: sendStatusLabels[message.status] || message.status,
}));

interface SendStats {
  total: number;
  sent: number;
  failed: number;
}

const getSendStats = async (
  table: 'campaign_contacts' | 'reminder_contacts',
  parentField: 'campaign_id' | 'reminder_id',
  records: any[],
): Promise<Map<string, SendStats>> => {
  const stats = new Map<string, SendStats>();
  for (const ids of chunk(records.map(record => record.id))) {
    const rows = await fetchAll((from, to) => supabase
      .from(table)
      .select(`${parentField}, status`)
      .in(parentField, ids)
      .order('id')
      .range(from, to));
    for (const row of rows) {
      const current = stats.get(row[parentField]) || { total: 0, sent: 0, failed: 0 };
      current.total += 1;
      if (row.status === 'sent') current.sent += 1;
      if (row.status === 'failed') current.failed += 1;
      stats.set(row[parentField], current);
    }
  }
  return stats;
};

const buildSendRows = (records: any[], templateField: string, stats?: Map<string, SendStats>) => records.map(record => {
  const contactStats = stats?.get(record.id);
  const total = contactStats?.total || Number(record.total) || 0;
  const sent = contactStats ? contactStats.sent : Number(record.sent) || 0;
  const failed = contactStats ? contactStats.failed : Number(record.failed) || 0;
  return {
    id: record.id,
    date: record.created_at,
    name: record.name,
    status: sendStatusLabels[record.status] || record.status,
    total,
    sent,
    failed,
    pending: Math.max(0, total - sent - failed),
    rate: percent(sent, total),
    startedAt: record.started_at || record.last_sent_at || null,
    finishedAt: record.finished_at || null,
    template: record[templateField] || '',
    scheduleType: scheduleLabels[record.schedule_type] || record.schedule_type || null,
  };
});

const sendSummary = (records: any[]): ReportMetric[] => {
  const total = records.reduce((sum, record) => sum + (Number(record.total) || 0), 0);
  const sent = records.reduce((sum, record) => sum + (Number(record.sent) || 0), 0);
  const failed = records.reduce((sum, record) => sum + (Number(record.failed) || 0), 0);
  return [
    { label: 'Envíos', value: records.length, hint: 'Campañas o recordatorios en el periodo' },
    { label: 'Contactos gestionados', value: total },
    { label: 'Enviados', value: sent },
    { label: 'Fallidos', value: failed },
    { label: 'Tasa de entrega', value: `${percent(sent, total)}%` },
  ];
};

const getGeneralConversations = async (organizationId: string, filters: NormalizedFilters): Promise<GeneralReport> => {
  const search = safeSearch(filters.search);
  let matchingContactIds: string[] | undefined;
  if (search) {
    const contacts = await fetchAll((from, to) => supabase
      .from('contacts')
      .select('id')
      .eq('organization_id', organizationId)
      .or(`profile_name.ilike.*${search}*,phone_number.ilike.*${search}*`)
      .order('id')
      .range(from, to));
    matchingContactIds = contacts.map(contact => contact.id);
  }

  const conversations = await fetchAll((from, to) => {
    let query = supabase
      .from('conversations')
      .select('id, contact_id, status, assigned_to, created_at, last_message_at, platform_type, contacts(phone_number, profile_name, custom_attributes), assigned_agent:users!conversations_assigned_to_fkey(id, name, email)')
      .eq('organization_id', organizationId)
      .order('created_at')
      .order('id')
      .range(from, to);
    query = applyDateRange(query, 'created_at', filters);
    if (filters.status) query = query.eq('status', filters.status);
    const channels = channelValues(filters.channel);
    if (channels.length === 1) query = query.eq('platform_type', channels[0]);
    else if (channels.length > 1) query = query.in('platform_type', channels);
    if (matchingContactIds) {
      query = query.in('contact_id', matchingContactIds.length ? matchingContactIds : ['00000000-0000-0000-0000-000000000000']);
    }
    return query;
  });

  const unreadCounts = await getUnreadCounts(organizationId, conversations.map(item => item.id));
  const rows = conversations.map(conversation => {
    const contact = conversation.contacts || {};
    const attributes = contact.custom_attributes || {};
    return {
      id: conversation.id,
      date: conversation.created_at,
      contact: contact.profile_name || contact.phone_number || 'Sin nombre',
      phone: contact.phone_number || '',
      channel: channelLabel(conversation.platform_type),
      status: conversationStatusLabels[conversation.status] || conversation.status,
      assigned: conversation.assigned_agent?.name || 'Sin asignar',
      lastActivity: conversation.last_message_at,
      unread: unreadCounts.get(conversation.id) || 0,
      lead: attributes.is_potential_lead ? 'Sí' : 'No',
      group: attributes.is_group || String(contact.phone_number || '').includes('-') ? 'Sí' : 'No',
    };
  });

  const open = conversations.filter(item => item.status === 'open').length;
  const unread = rows.reduce((sum, row) => sum + row.unread, 0);
  const leads = rows.filter(row => row.lead === 'Sí').length;
  const unassigned = rows.filter(row => row.assigned === 'Sin asignar').length;

  return {
    mode: 'general',
    source: 'conversations',
    ...SOURCE_META.conversations,
    generatedAt: new Date().toISOString(),
    filters: {
      startDate: filters.startDate.toISOString(),
      endDate: filters.endDate.toISOString(),
      status: filters.status,
      channel: filters.channel,
      search: filters.search,
    },
    summary: [
      { label: 'Conversaciones', value: conversations.length },
      { label: 'Abiertas', value: open },
      { label: 'Sin leer', value: unread, hint: 'Mensajes entrantes pendientes de lectura' },
      { label: 'Leads', value: leads },
      { label: 'Sin asignar', value: unassigned },
    ],
    columns: [
      { key: 'date', label: 'Fecha', type: 'datetime' },
      { key: 'contact', label: 'Contacto' },
      { key: 'phone', label: 'Teléfono' },
      { key: 'channel', label: 'Canal' },
      { key: 'status', label: 'Estado', type: 'status' },
      { key: 'assigned', label: 'Asignado' },
      { key: 'lastActivity', label: 'Última actividad', type: 'datetime' },
      { key: 'unread', label: 'Sin leer', type: 'number' },
      { key: 'lead', label: 'Lead' },
      { key: 'group', label: 'Grupo' },
    ],
    rows,
  };
};

const getGeneralCampaigns = async (organizationId: string, filters: NormalizedFilters): Promise<GeneralReport> => {
  const search = safeSearch(filters.search);
  const campaigns = await fetchAll((from, to) => {
    let query = supabase
      .from('campaigns')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at')
      .order('id')
      .range(from, to);
    query = applyDateRange(query, 'created_at', filters);
    if (filters.status) query = query.eq('status', filters.status);
    if (search) query = query.ilike('name', `%${search}%`);
    return query;
  });
  const stats = await getSendStats('campaign_contacts', 'campaign_id', campaigns);
  const rows = buildSendRows(campaigns, 'message_template', stats);

  return {
    mode: 'general',
    source: 'campaigns',
    ...SOURCE_META.campaigns,
    generatedAt: new Date().toISOString(),
    filters: {
      startDate: filters.startDate.toISOString(),
      endDate: filters.endDate.toISOString(),
      status: filters.status,
      channel: filters.channel,
      search: filters.search,
    },
    summary: sendSummary(rows),
    columns: [
      { key: 'date', label: 'Creación', type: 'datetime' },
      { key: 'name', label: 'Campaña' },
      { key: 'status', label: 'Estado', type: 'status' },
      { key: 'total', label: 'Contactos', type: 'number' },
      { key: 'sent', label: 'Enviados', type: 'number' },
      { key: 'failed', label: 'Fallidos', type: 'number' },
      { key: 'pending', label: 'Pendientes', type: 'number' },
      { key: 'rate', label: '% Entrega', type: 'number' },
      { key: 'startedAt', label: 'Inicio', type: 'datetime' },
      { key: 'finishedAt', label: 'Fin', type: 'datetime' },
    ],
    rows,
  };
};

const getGeneralReminders = async (organizationId: string, filters: NormalizedFilters): Promise<GeneralReport> => {
  const search = safeSearch(filters.search);
  const reminders = await fetchAll((from, to) => {
    let query = supabase
      .from('reminders')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at')
      .order('id')
      .range(from, to);
    query = applyDateRange(query, 'created_at', filters);
    if (filters.status) query = query.eq('status', filters.status);
    if (search) query = query.ilike('name', `%${search}%`);
    return query;
  });
  const stats = await getSendStats('reminder_contacts', 'reminder_id', reminders);
  const rows = buildSendRows(reminders, 'message_template', stats);

  return {
    mode: 'general',
    source: 'reminders',
    ...SOURCE_META.reminders,
    generatedAt: new Date().toISOString(),
    filters: {
      startDate: filters.startDate.toISOString(),
      endDate: filters.endDate.toISOString(),
      status: filters.status,
      channel: filters.channel,
      search: filters.search,
    },
    summary: sendSummary(rows),
    columns: [
      { key: 'date', label: 'Creación', type: 'datetime' },
      { key: 'name', label: 'Recordatorio' },
      { key: 'status', label: 'Estado', type: 'status' },
      { key: 'total', label: 'Contactos', type: 'number' },
      { key: 'sent', label: 'Enviados', type: 'number' },
      { key: 'failed', label: 'Fallidos', type: 'number' },
      { key: 'pending', label: 'Pendientes', type: 'number' },
      { key: 'rate', label: '% Entrega', type: 'number' },
      { key: 'startedAt', label: 'Último envío', type: 'datetime' },
      { key: 'scheduleType', label: 'Programación' },
    ],
    rows,
  };
};

const getGeneralLeads = async (organizationId: string, filters: NormalizedFilters): Promise<GeneralReport> => {
  const search = safeSearch(filters.search);
  const contacts = await fetchAll((from, to) => {
    let query = supabase
      .from('contacts')
      .select('id, phone_number, profile_name, custom_attributes, last_active_at, created_at')
      .eq('organization_id', organizationId)
      .contains('custom_attributes', { is_potential_lead: true })
      .order('created_at')
      .order('id')
      .range(from, to);
    query = applyDateRange(query, 'created_at', filters);
    if (search) query = query.or(`profile_name.ilike.*${search}*,phone_number.ilike.*${search}*`);
    return query;
  });
  const conversationCounts = await getConversationCountsByContact(organizationId, contacts.map(contact => contact.id));
  const rows = contacts.map(contact => {
    const attributes = contact.custom_attributes || {};
    const tags = Array.isArray(attributes.tags) ? attributes.tags.filter((tag: any) => typeof tag === 'string' && tag.trim()) : [];
    return {
      id: contact.id,
      date: contact.created_at,
      name: contact.profile_name || contact.phone_number || 'Sin nombre',
      phone: contact.phone_number || '',
      tags,
      conversations: conversationCounts.get(contact.id) || 0,
      lastActive: contact.last_active_at,
      source: attributes.source || attributes.lead_source || 'No indicado',
    };
  });

  return {
    mode: 'general',
    source: 'leads',
    ...SOURCE_META.leads,
    generatedAt: new Date().toISOString(),
    filters: {
      startDate: filters.startDate.toISOString(),
      endDate: filters.endDate.toISOString(),
      status: filters.status,
      channel: filters.channel,
      search: filters.search,
    },
    summary: [
      { label: 'Leads', value: contacts.length, hint: 'Altas dentro del periodo seleccionado' },
      { label: 'Con conversaciones', value: rows.filter(row => row.conversations > 0).length },
      { label: 'Conversaciones', value: rows.reduce((sum, row) => sum + row.conversations, 0) },
      { label: 'Con etiquetas', value: rows.filter(row => row.tags.length > 0).length },
      { label: 'Activos 7 días', value: rows.filter(row => row.lastActive && new Date(row.lastActive).getTime() >= Date.now() - 7 * 86400000).length },
    ],
    columns: [
      { key: 'date', label: 'Alta', type: 'datetime' },
      { key: 'name', label: 'Lead' },
      { key: 'phone', label: 'Teléfono' },
      { key: 'tags', label: 'Etiquetas', type: 'tags' },
      { key: 'conversations', label: 'Conversaciones', type: 'number' },
      { key: 'lastActive', label: 'Última actividad', type: 'datetime' },
      { key: 'source', label: 'Origen' },
    ],
    rows,
  };
};

export const getGeneralReport = async (
  organizationId: string,
  source: ReportSource,
  query: Record<string, any>,
): Promise<GeneralReport> => {
  const filters = normalizeReportFilters(query);
  switch (source) {
    case 'conversations': return getGeneralConversations(organizationId, filters);
    case 'campaigns': return getGeneralCampaigns(organizationId, filters);
    case 'reminders': return getGeneralReminders(organizationId, filters);
    case 'leads': return getGeneralLeads(organizationId, filters);
  }
};

const getConversationDetail = async (organizationId: string, id: string): Promise<DetailReport> => {
  const { data: rawConversation, error } = await supabase
    .from('conversations')
    .select('id, contact_id, status, assigned_to, created_at, last_message_at, platform_type, contacts(id, phone_number, profile_name, profile_picture, custom_attributes, bot_state, created_at), assigned_agent:users!conversations_assigned_to_fkey(id, name, email)')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw error;
  if (!rawConversation) throw new ReportNotFoundError('Conversación no encontrada.');
  const conversation = rawConversation as any;

  const messages = await fetchAll((from, to) => supabase
    .from('messages')
    .select('id, direction, type, content, status, media_url, created_at')
    .eq('conversation_id', id)
    .eq('organization_id', organizationId)
    .order('created_at')
    .order('id')
    .range(from, to));
  const inbound = messages.filter(message => message.direction === 'inbound').length;
  const outbound = messages.filter(message => message.direction === 'outbound').length;
  const unread = messages.filter(message => message.direction === 'inbound' && message.status !== 'read').length;
  const contact = conversation.contacts || {};

  return {
    mode: 'specific',
    source: 'conversations',
    title: `Detalle de conversación · ${contact.profile_name || contact.phone_number || id}`,
    generatedAt: new Date().toISOString(),
    entity: {
      id: conversation.id,
      contacto: contact.profile_name || contact.phone_number || 'Sin nombre',
      telefono: contact.phone_number || '',
      canal: channelLabel(conversation.platform_type),
      estado: conversationStatusLabels[conversation.status] || conversation.status,
      asignado: conversation.assigned_agent?.name || 'Sin asignar',
      creacion: conversation.created_at,
      ultimaActividad: conversation.last_message_at,
      etiquetas: Array.isArray(contact.custom_attributes?.tags) ? contact.custom_attributes.tags.join(', ') : '',
      lead: contact.custom_attributes?.is_potential_lead ? 'Sí' : 'No',
    },
    summary: [
      { label: 'Mensajes', value: messages.length },
      { label: 'Recibidos', value: inbound },
      { label: 'Enviados', value: outbound },
      { label: 'Sin leer', value: unread },
      { label: 'Primer mensaje', value: messages[0]?.created_at || '—' },
      { label: 'Último mensaje', value: messages[messages.length - 1]?.created_at || '—' },
    ],
    sections: [{
      key: 'messages',
      title: 'Historial completo de mensajes',
      description: 'Todos los mensajes de la conversación, ordenados cronológicamente.',
      columns: [
        { key: 'created_at', label: 'Fecha y hora', type: 'datetime' },
        { key: 'direction', label: 'Dirección' },
        { key: 'type', label: 'Tipo' },
        { key: 'status', label: 'Estado', type: 'status' },
        { key: 'content', label: 'Contenido' },
        { key: 'media_url', label: 'Multimedia' },
      ],
      rows: buildMessageRows(messages),
    }],
  };
};

const getCampaignDetail = async (organizationId: string, id: string): Promise<DetailReport> => {
  const { data: campaign, error } = await supabase
    .from('campaigns')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw error;
  if (!campaign) throw new ReportNotFoundError('Campaña no encontrada.');

  const contacts = await fetchAll((from, to) => supabase
    .from('campaign_contacts')
    .select('*')
    .eq('campaign_id', id)
    .order('created_at')
    .order('id')
    .range(from, to));
  const keys = variableKeys(contacts);
  const total = contacts.length || Number(campaign.total) || 0;
  const sent = contacts.filter(contact => contact.status === 'sent').length;
  const failed = contacts.filter(contact => contact.status === 'failed').length;
  const rows = contacts.map((contact, index) => ({
    index: index + 1,
    phone: contact.phone,
    status: sendStatusLabels[contact.status] || contact.status,
    sentAt: contact.sent_at,
    message: renderTemplate(campaign.message_template, contact.variables || {}),
    error: contact.error_message || '',
    ...Object.fromEntries(keys.map(key => [key, contact.variables?.[key] ?? ''])),
  }));

  return {
    mode: 'specific',
    source: 'campaigns',
    title: `Detalle de campaña · ${campaign.name}`,
    generatedAt: new Date().toISOString(),
    entity: {
      id: campaign.id,
      nombre: campaign.name,
      estado: sendStatusLabels[campaign.status] || campaign.status,
      creacion: campaign.created_at,
      inicio: campaign.started_at,
      fin: campaign.finished_at,
      plantilla: campaign.message_template,
    },
    summary: [
      { label: 'Contactos', value: total },
      { label: 'Enviados', value: sent },
      { label: 'Fallidos', value: failed },
      { label: 'Pendientes', value: Math.max(0, total - sent - failed) },
      { label: '% Entrega', value: `${percent(sent, total)}%` },
    ],
    sections: [{
      key: 'contacts',
      title: 'Detalle completo de contactos',
      description: 'Incluye todas las variables registradas para cada contacto.',
      columns: [
        { key: 'index', label: '#', type: 'number' },
        { key: 'phone', label: 'Teléfono' },
        { key: 'status', label: 'Estado', type: 'status' },
        { key: 'sentAt', label: 'Envío', type: 'datetime' },
        { key: 'message', label: 'Mensaje renderizado' },
        { key: 'error', label: 'Error' },
        ...keys.map(key => ({ key, label: key, type: 'text' as const })),
      ],
      rows,
    }],
  };
};

const getReminderDetail = async (organizationId: string, id: string): Promise<DetailReport> => {
  const { data: reminder, error } = await supabase
    .from('reminders')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw error;
  if (!reminder) throw new ReportNotFoundError('Recordatorio no encontrado.');

  const [contacts, logs] = await Promise.all([
    fetchAll((from, to) => supabase
      .from('reminder_contacts')
      .select('*')
      .eq('reminder_id', id)
      .order('created_at')
      .order('id')
      .range(from, to)),
    fetchAll((from, to) => supabase
      .from('reminder_logs')
      .select('*')
      .eq('reminder_id', id)
      .order('started_at')
      .order('id')
      .range(from, to)),
  ]);
  const keys = variableKeys(contacts);
  const total = contacts.length || Number(reminder.total) || 0;
  const sent = contacts.filter(contact => contact.status === 'sent').length;
  const failed = contacts.filter(contact => contact.status === 'failed').length;
  const delivered = contacts.filter(contact => contact.delivered_at).length;
  const read = contacts.filter(contact => contact.read_at).length;
  const rows = contacts.map((contact, index) => ({
    index: index + 1,
    phone: contact.phone,
    status: sendStatusLabels[contact.status] || contact.status,
    sentAt: contact.sent_at,
    deliveredAt: contact.delivered_at,
    readAt: contact.read_at,
    message: renderTemplate(reminder.message_template, contact.variables || {}),
    error: contact.error_message || '',
    ...Object.fromEntries(keys.map(key => [key, contact.variables?.[key] ?? ''])),
  }));

  return {
    mode: 'specific',
    source: 'reminders',
    title: `Detalle de recordatorio · ${reminder.name}`,
    generatedAt: new Date().toISOString(),
    entity: {
      id: reminder.id,
      nombre: reminder.name,
      estado: sendStatusLabels[reminder.status] || reminder.status,
      programacion: scheduleLabels[reminder.schedule_type] || reminder.schedule_type,
      creacion: reminder.created_at,
      ultimoEnvio: reminder.last_sent_at,
      proximaEjecucion: reminder.next_run_at,
      plantilla: reminder.message_template,
    },
    summary: [
      { label: 'Contactos', value: total },
      { label: 'Enviados', value: sent },
      { label: 'Entregados', value: delivered },
      { label: 'Leídos', value: read },
      { label: 'Fallidos', value: failed },
      { label: 'Pendientes', value: Math.max(0, total - sent - failed) },
      { label: '% Entrega', value: `${percent(sent, total)}%` },
    ],
    sections: [
      {
        key: 'contacts',
        title: 'Detalle completo de contactos',
        description: 'Incluye variables, entrega, lectura y errores de cada envío.',
        columns: [
          { key: 'index', label: '#', type: 'number' },
          { key: 'phone', label: 'Teléfono' },
          { key: 'status', label: 'Estado', type: 'status' },
          { key: 'sentAt', label: 'Envío', type: 'datetime' },
          { key: 'deliveredAt', label: 'Entrega', type: 'datetime' },
          { key: 'readAt', label: 'Lectura', type: 'datetime' },
          { key: 'message', label: 'Mensaje renderizado' },
          { key: 'error', label: 'Error' },
          ...keys.map(key => ({ key, label: key, type: 'text' as const })),
        ],
        rows,
      },
      {
        key: 'logs',
        title: 'Historial de ejecuciones',
        columns: [
          { key: 'started_at', label: 'Inicio', type: 'datetime' },
          { key: 'finished_at', label: 'Fin', type: 'datetime' },
          { key: 'total_sent', label: 'Enviados', type: 'number' },
          { key: 'total_failed', label: 'Fallidos', type: 'number' },
        ],
        rows: logs,
      },
    ],
  };
};

const getLeadDetail = async (organizationId: string, id: string): Promise<DetailReport> => {
  const { data: contact, error } = await supabase
    .from('contacts')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .contains('custom_attributes', { is_potential_lead: true })
    .maybeSingle();
  if (error) throw error;
  if (!contact) throw new ReportNotFoundError('Lead no encontrado.');

  const conversations = await fetchAll((from, to) => supabase
    .from('conversations')
    .select('id, status, platform_type, created_at, last_message_at, assigned_agent:users!conversations_assigned_to_fkey(id, name, email)')
    .eq('contact_id', id)
    .eq('organization_id', organizationId)
    .order('created_at')
    .order('id')
    .range(from, to));
  const messages = await getMessagesForConversations(organizationId, conversations.map(conversation => conversation.id));
  const attributes = contact.custom_attributes || {};
  const tags = Array.isArray(attributes.tags) ? attributes.tags : [];
  const attributeRows = Object.entries(attributes)
    .filter(([key]) => key !== 'tags')
    .map(([field, value]) => ({ field, value: typeof value === 'object' ? JSON.stringify(value) : String(value ?? '') }));

  return {
    mode: 'specific',
    source: 'leads',
    title: `Detalle de lead · ${contact.profile_name || contact.phone_number || id}`,
    generatedAt: new Date().toISOString(),
    entity: {
      id: contact.id,
      nombre: contact.profile_name || contact.phone_number || 'Sin nombre',
      telefono: contact.phone_number || '',
      alta: contact.created_at,
      ultimaActividad: contact.last_active_at,
      etiquetas: tags.join(', '),
      origen: attributes.source || attributes.lead_source || 'No indicado',
    },
    summary: [
      { label: 'Conversaciones', value: conversations.length },
      { label: 'Mensajes', value: messages.length },
      { label: 'Recibidos', value: messages.filter(message => message.direction === 'inbound').length },
      { label: 'Enviados', value: messages.filter(message => message.direction === 'outbound').length },
      { label: 'Etiquetas', value: tags.length },
    ],
    sections: [
      {
        key: 'attributes',
        title: 'Datos registrados del lead',
        columns: [
          { key: 'field', label: 'Campo' },
          { key: 'value', label: 'Valor' },
        ],
        rows: attributeRows,
      },
      {
        key: 'conversations',
        title: 'Conversaciones del lead',
        columns: [
          { key: 'created_at', label: 'Creación', type: 'datetime' },
          { key: 'platform_type', label: 'Canal' },
          { key: 'status', label: 'Estado', type: 'status' },
          { key: 'assigned_agent', label: 'Asignado' },
          { key: 'last_message_at', label: 'Última actividad', type: 'datetime' },
        ],
        rows: conversations.map(conversation => ({
          ...conversation,
          platform_type: channelLabel(conversation.platform_type),
          status: conversationStatusLabels[conversation.status] || conversation.status,
          assigned_agent: conversation.assigned_agent?.name || 'Sin asignar',
        })),
      },
      {
        key: 'messages',
        title: 'Historial completo de mensajes',
        columns: [
          { key: 'created_at', label: 'Fecha y hora', type: 'datetime' },
          { key: 'conversation_id', label: 'Conversación' },
          { key: 'direction', label: 'Dirección' },
          { key: 'type', label: 'Tipo' },
          { key: 'status', label: 'Estado', type: 'status' },
          { key: 'content', label: 'Contenido' },
          { key: 'media_url', label: 'Multimedia' },
        ],
        rows: buildMessageRows(messages),
      },
    ],
  };
};

export const getDetailReport = async (
  organizationId: string,
  source: ReportSource,
  id: string,
): Promise<DetailReport> => {
  requireUuid(id);
  switch (source) {
    case 'conversations': return getConversationDetail(organizationId, id);
    case 'campaigns': return getCampaignDetail(organizationId, id);
    case 'reminders': return getReminderDetail(organizationId, id);
    case 'leads': return getLeadDetail(organizationId, id);
  }
};

const excelValue = (value: any): any => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return `'${value}`;
  return value;
};

const sheetName = (value: string) => value.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Detalle';

const addDataSheet = (workbook: XLSX.WorkBook, name: string, columns: ReportColumn[], rows: Record<string, any>[]) => {
  const data = [
    columns.map(column => column.label),
    ...rows.map(row => columns.map(column => excelValue(row[column.key]))),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(data);
  sheet['!cols'] = columns.map(column => ({ wch: Math.min(Math.max(column.label.length + 4, 14), 48) }));
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName(name));
};

const addSummarySheet = (workbook: XLSX.WorkBook, title: string, metrics: ReportMetric[], entity?: Record<string, any>) => {
  const rows: any[][] = [[title], ['Generado el', new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })], ['']];
  if (entity) {
    rows.push(['Datos del registro', 'Valor']);
    for (const [key, value] of Object.entries(entity)) {
      rows.push([key, typeof value === 'object' ? JSON.stringify(value) : excelValue(value)]);
    }
    rows.push(['']);
  }
  rows.push(['Métrica', 'Valor']);
  for (const metric of metrics) rows.push([metric.label, excelValue(metric.value)]);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [{ wch: 34 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(workbook, sheet, 'Resumen');
};

export const buildGeneralWorkbook = (report: GeneralReport): Buffer => {
  const workbook = XLSX.utils.book_new();
  addSummarySheet(workbook, report.title, report.summary);
  addDataSheet(workbook, report.title, report.columns, report.rows);
  const filters = XLSX.utils.aoa_to_sheet([
    ['Filtro', 'Valor'],
    ['Desde', report.filters.startDate],
    ['Hasta', report.filters.endDate],
    ['Estado', report.filters.status || 'Todos'],
    ['Canal', report.filters.channel || 'Todos'],
    ['Búsqueda', report.filters.search || '—'],
  ]);
  filters['!cols'] = [{ wch: 24 }, { wch: 60 }];
  XLSX.utils.book_append_sheet(workbook, filters, 'Filtros');
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
};

export const buildDetailWorkbook = (report: DetailReport): Buffer => {
  const workbook = XLSX.utils.book_new();
  addSummarySheet(workbook, report.title, report.summary, report.entity);
  for (const section of report.sections) addDataSheet(workbook, section.title, section.columns, section.rows);
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
};

export const reportFileName = (report: GeneralReport | DetailReport) => {
  const name = report.mode === 'general' ? `reporte_general_${report.source}` : `reporte_especifico_${report.source}`;
  return `${name}_${new Date().toISOString().split('T')[0]}.xlsx`;
};
