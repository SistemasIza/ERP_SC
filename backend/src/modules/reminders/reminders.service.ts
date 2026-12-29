import * as XLSX from 'xlsx';
import { supabase } from '../../core/config/supabase';
import { multiWhatsAppService } from '../integrations/multiWhatsAppService';
import { whatsappCloudService } from '../integrations/platform/whatsappCloudService';
import { insertMessage } from '../../core/utils/messageInsert';

const PHONE_HEADER_PATTERN = /cel|celular|telefono|tel[eé]fono|phone|movil|m[oó]vil|whatsapp|numero|n[uú]mero|mobile|contacto/i;

export interface ParsedContact {
  phone: string;
  variables: Record<string, string>;
}

export interface ParsedExcel {
  headers: string[];
  phoneKey: string;
  rows: ParsedContact[];
  total: number;
}

export interface ReminderRow {
  id: string;
  organization_id: string;
  name: string;
  message_template: string;
  whatsapp_connection_id: string | null;
  status: string;
  schedule_type: string;
  scheduled_at: string | null;
  recurring_cron: string | null;
  recurring_timezone: string | null;
  delay_ms: number;
  total: number;
  sent: number;
  failed: number;
  last_sent_at: string | null;
  next_run_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface SendState {
  reminderId: string;
  paused: boolean;
  cancelled: boolean;
}

function normalizePhone(raw: any): string {
  if (raw === null || raw === undefined) return '';
  let str = '';
  if (typeof raw === 'number') {
    str = raw.toLocaleString('fullwide', { useGrouping: false });
  } else {
    str = String(raw).trim();
    if (/[eE]\+?/.test(str)) {
      const num = Number(str);
      if (!isNaN(num)) {
        str = num.toLocaleString('fullwide', { useGrouping: false });
      }
    }
  }
  const digits = str.replace(/\D/g, '');
  if (digits.length === 9 && !digits.startsWith('51')) {
    return '51' + digits;
  }
  return digits;
}

// Convierte valores de celdas: fechas de Excel (serial numérico u objeto Date) a YYYY-MM-DD.
// Solo convierte si la columna parece fecha, para no corromper variables numéricas (DNI, montos, etc.).
const DATE_HINT_PATTERN = /fecha|fec\.?|date|vence|vencimiento|revis|dia|day|nacimiento|nac\b|hora|fecha_revision/i;

function normalizeCellValue(value: any, key: string): string {
  if (typeof value === 'string') return value.trim();

  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const looksDate = DATE_HINT_PATTERN.test(key);
  // Algunas libraries escriben fechas como serial numérico sin texto cacheado.
  const serial = typeof value === 'number'
    ? value
    : looksDate && typeof value === 'string' && /^\d{5}(?:\.\d+)?$/.test(value.trim())
      ? Number(value.trim())
      : null;
  if (
    looksDate &&
    serial !== null &&
    Number.isInteger(serial) &&
    serial >= 20000 &&
    serial <= 70000
  ) {
    const parsed: any = XLSX.SSF.parse_date_code(serial);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }

  return String(value ?? '').trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function renderTemplate(template: string, variables: Record<string, string> = {}): string {
  let text = template;
  for (const [key, value] of Object.entries(variables || {})) {
    if (value === undefined || value === null) continue;
    const re = new RegExp(`\\{\\{\\s*${escapeRegExp(key)}\\s*\\}\\}`, 'gi');
    text = text.replace(re, String(value));
  }
  text = text.replace(/\{\{\s*[\w\s-]+\s*\}\}/g, '');
  return text;
}

export function parseExcelBase64(base64Data: string): ParsedExcel {
  const buffer = Buffer.from(base64Data, 'base64');
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellNF: true, cellText: true });

  // Buscar la primera hoja de datos con encabezado de teléfono. Las plantillas
  // pueden incluir títulos/leyendas por encima de la fila de encabezados.
  let bestJson: Array<Record<string, any>> = [];
  let bestPhoneKey = '';

  for (const sheetName of workbook.SheetNames) {
    if (/^(instrucciones|gu[ií]a|leyenda|ayuda)$/i.test(sheetName.trim())) continue;
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const aoa: any[][] = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: true,
    });

    let headerRow = -1;
    let foundPhone = '';
    for (let i = 0; i < Math.min(aoa.length, 20); i++) {
      const row = (aoa[i] || []).map((cell: any) => String(cell ?? '').trim());
      const phone = row.find((h: string) => PHONE_HEADER_PATTERN.test(h));
      if (phone) {
        headerRow = i;
        foundPhone = phone;
        break;
      }
    }
    if (headerRow === -1) continue;

    const rawHeaders = (aoa[headerRow] || []).map((c: any) => String(c ?? '').trim());
    const json: Array<Record<string, any>> = [];
    for (let r = headerRow + 1; r < aoa.length; r++) {
      const row = aoa[r] || [];
      const obj: Record<string, any> = {};
      rawHeaders.forEach((h, idx) => {
        if (h) obj[h] = row[idx] ?? '';
      });
      json.push(obj);
    }
    bestJson = json;
    bestPhoneKey = foundPhone;
    break;
  }

  if (bestJson.length === 0) {
    return { headers: [], phoneKey: '', rows: [], total: 0 };
  }

  const headers = Object.keys(bestJson[0]).map((h) => h.trim()).filter(Boolean);
  const phoneKey = bestPhoneKey || headers.find((h) => PHONE_HEADER_PATTERN.test(h)) || headers[0];

  const rows: ParsedContact[] = [];
  for (const row of bestJson) {
    const rawPhone = row[phoneKey];
    const phone = normalizePhone(rawPhone);
    if (!phone) continue;

    const variables: Record<string, string> = {};
    for (const h of headers) {
      variables[h] = normalizeCellValue(row[h], h);
    }

    rows.push({ phone, variables });
  }

  return { headers, phoneKey, rows, total: rows.length };
}

async function countContacts(reminderId: string, status: string): Promise<number> {
  const { count, error } = await supabase
    .from('reminder_contacts')
    .select('id', { count: 'exact', head: true })
    .eq('reminder_id', reminderId)
    .eq('status', status);
  if (error) {
    console.error('[Reminders] Error counting contacts:', error);
    return 0;
  }
  return count || 0;
}

async function updateProgress(reminderId: string) {
  const [sent, failed] = await Promise.all([
    countContacts(reminderId, 'sent'),
    countContacts(reminderId, 'failed'),
  ]);
  await supabase
    .from('reminders')
    .update({ sent, failed, updated_at: new Date().toISOString() })
    .eq('id', reminderId);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RemindersService {
  private activeSends: Map<string, SendState> = new Map();
  // Se desactiva sola si la migracion que agrega whatsapp_message_id no esta aplicada.
  private wamidTrackingAvailable: boolean | null = null;
  // Cache de contadores sent/failed por organizacion (recuento desde reminder_contacts).
  private countsCache = new Map<string, { at: number; map: Map<string, { sent: number; failed: number }> }>();
  private static readonly COUNTS_TTL_MS = 60_000;
  private static readonly COUNTS_TIMEOUT_MS = 6_000;

  isSending(reminderId: string): boolean {
    return this.activeSends.has(reminderId);
  }

  async recoverInterruptedReminders() {
    const { error } = await supabase
      .from('reminders')
      .update({ status: 'draft', updated_at: new Date().toISOString() })
      .eq('status', 'sending');
    if (error) {
      const msg = error.message || '';
      if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('not find the table') || msg.includes('relation')) {
        console.log('\x1b[33m⚠️  [Recordatorios]\x1b[0m Tabla no existe aún. Omitiendo recuperación.');
      } else {
        console.error('\x1b[31m❌ [Recordatorios]\x1b[0m Error recuperando:', error.message);
      }
    } else {
      console.log('\x1b[32m✅ [Recordatorios]\x1b[0m Recuperación de envíos interrumpidos completada');
    }
  }

  async parseExcel(fileName: string | undefined, base64Data: string): Promise<ParsedExcel> {
    const result = parseExcelBase64(base64Data);
    console.log(`[Reminders] Parsed "${fileName || 'sin nombre'}" -> ${result.total} contactos, columna teléfono: "${result.phoneKey}"`);
    return result;
  }

  async createReminder(data: {
    organizationId: string;
    name: string;
    messageTemplate: string;
    whatsappConnectionId: string | null;
    scheduleType?: string;
    scheduledAt?: string | null;
    recurringCron?: string | null;
    recurringTimezone?: string | null;
    delayMs?: number;
    contacts: ParsedContact[];
    createdBy?: string | null;
    imageBase64?: string | null;
    metaTemplateName?: string | null;
    metaTemplateLanguage?: string | null;
  }) {
    const total = data.contacts.length;
    const status = data.scheduleType === 'now' ? 'draft' : 'scheduled';

    const insertData: any = {
      organization_id: data.organizationId,
      name: data.name,
      message_template: data.messageTemplate,
      whatsapp_connection_id: data.whatsappConnectionId,
      schedule_type: data.scheduleType || 'now',
      status,
      delay_ms: data.delayMs && data.delayMs > 0 ? data.delayMs : 6000,
      total,
      created_by: data.createdBy || null,
    };

    if (data.scheduledAt) insertData.scheduled_at = data.scheduledAt;
    if (data.recurringCron) insertData.recurring_cron = data.recurringCron;
    if (data.recurringTimezone) insertData.recurring_timezone = data.recurringTimezone;

    if (data.scheduleType === 'now') {
      insertData.next_run_at = new Date().toISOString();
    } else if (data.scheduleType === 'once' && data.scheduledAt) {
      insertData.next_run_at = data.scheduledAt;
    } else if (data.scheduleType === 'recurring') {
      // For daily recurring, set next_run_at to the scheduled time today (or tomorrow if past)
      const scheduledDate = data.scheduledAt ? new Date(data.scheduledAt) : new Date();
      const now = new Date();
      if (scheduledDate <= now) {
        scheduledDate.setDate(scheduledDate.getDate() + 1);
      }
      insertData.next_run_at = scheduledDate.toISOString();
    }
    if (data.imageBase64) insertData.image_base64 = data.imageBase64;
    if (data.metaTemplateName) insertData.meta_template_name = data.metaTemplateName;
    if (data.metaTemplateLanguage) insertData.meta_template_language = data.metaTemplateLanguage;

    const { data: reminder, error } = await supabase
      .from('reminders')
      .insert(insertData)
      .select()
      .single();

    if (error) throw error;

    const contacts = data.contacts.map((c) => ({
      reminder_id: reminder.id,
      phone: c.phone,
      variables: c.variables,
      status: 'pending',
    }));

    if (contacts.length > 0) {
      for (let i = 0; i < contacts.length; i += 500) {
        const { error: insertError } = await supabase
          .from('reminder_contacts')
          .insert(contacts.slice(i, i + 500));
        if (insertError) {
          console.error('[Reminders] Error inserting contacts:', insertError);
          throw insertError;
        }
      }
    }

    return reminder;
  }

  async listReminders(organizationId: string): Promise<ReminderRow[]> {
    const { data, error } = await supabase
      .from('reminders')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    const rows = (data || []) as ReminderRow[];
    if (rows.length === 0) return rows;

    // Los contadores `sent`/`failed` de la tabla reminders solo reflejan el
    // resultado del envio; los fallos de entrega que reporta Meta por webhook
    // actualizan reminder_contacts.status sin tocar esos contadores. Recalculamos
    // desde los contactos para que la lista muestre el mismo detalle que el popup.
    // Los envios activos (sending/paused) ya actualizan sus contadores en vivo,
    // asi que se saltan el recuento para no mostrar datos cacheados viejos.
    const recountIds = rows.filter((r) => r.status !== 'sending' && r.status !== 'paused').map((r) => r.id);
    if (recountIds.length === 0) return rows;

    const counts = await this.getDeliveryCounts(organizationId, recountIds);
    rows.forEach((r) => {
      if (r.status === 'sending' || r.status === 'paused') return;
      const c = counts.get(r.id);
      if (c && (c.sent > 0 || c.failed > 0)) {
        r.sent = Math.max(Number(r.sent) || 0, c.sent);
        r.failed = Math.max(Number(r.failed) || 0, c.failed);
      }
    });

    return rows;
  }

  // Recuento de enviados/fallidos desde reminder_contacts, con cache por
  // organizacion y timeout: si Supabase esta lento se devuelven los contadores
  // guardados en vez de dejar que /api/reminders supere el limite de 10s.
  private async getDeliveryCounts(
    organizationId: string,
    reminderIds: string[],
  ): Promise<Map<string, { sent: number; failed: number }>> {
    const cached = this.countsCache.get(organizationId);
    const now = Date.now();
    if (cached && now - cached.at < RemindersService.COUNTS_TTL_MS) {
      const filtered = new Map<string, { sent: number; failed: number }>();
      for (const id of reminderIds) {
        const c = cached.map.get(id);
        if (c) filtered.set(id, c);
      }
      return filtered;
    }

    const fetchCounts = async () => {
      const counts = new Map<string, { sent: number; failed: number }>();
      const PAGE = 1000;
      let offset = 0;
      let keepFetching = true;
      let complete = true;
      while (keepFetching) {
        const { data: contacts, error: contactsError } = await supabase
          .from('reminder_contacts')
          .select('reminder_id, status')
          .in('reminder_id', reminderIds)
          .in('status', ['sent', 'delivered', 'read', 'failed'])
          .order('reminder_id', { ascending: true })
          .range(offset, offset + PAGE - 1);

        if (contactsError) {
          console.error('[Reminders] Error counting contacts:', contactsError);
          complete = false;
          break;
        }
        (contacts || []).forEach((c: any) => {
          const entry = counts.get(c.reminder_id) || { sent: 0, failed: 0 };
          if (c.status === 'sent' || c.status === 'delivered' || c.status === 'read') entry.sent++;
          else if (c.status === 'failed') entry.failed++;
          counts.set(c.reminder_id, entry);
        });
        if (!contacts || contacts.length < PAGE) keepFetching = false;
        else offset += PAGE;
      }
      return { counts, complete };
    };

    try {
      const result = await Promise.race([
        fetchCounts(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), RemindersService.COUNTS_TIMEOUT_MS)),
      ]);
      if (result === null) return new Map();
      // Solo cachear resultados completos: uno parcial mostraria cifras incorrectas
      // durante 60s y ademas taparia el reintento en la siguiente llamada.
      if (result.complete) {
        this.countsCache.set(organizationId, { at: now, map: result.counts });
      }
      return result.counts;
    } catch (err) {
      console.error('[Reminders] Error recounting delivery:', err);
      return new Map();
    }
  }

  // ─── Estadísticas globales del módulo (cards del dashboard) ────────────────
  // Agrega sobre reminder_contacts de toda la organización: filtro automático
  // de números, clientes únicos, pendientes de envío, entregados/tasa y ventas
  // (suma de variables tipo monto/precio + conteo de vehículos por placa).
  async getStats(organizationId: string) {
    const { data: reminders, error: remErr } = await supabase
      .from('reminders')
      .select('id, status')
      .eq('organization_id', organizationId);
    if (remErr) throw remErr;

    const reminderList = reminders || [];
    const reminderIds = reminderList.map((r: any) => r.id);

    const isValidPhone = (raw: any): boolean => {
      const digits = String(raw ?? '').replace(/\D/g, '');
      if (!digits) return false;
      const local = digits.startsWith('51') && digits.length === 11 ? digits.slice(2) : digits;
      return local.length === 9 && local.startsWith('9');
    };

    const MONEY_KEY = /monto|total|precio|importe|venta|pago|soles|costo|tarifa/i;
    const PLATE_KEY = /placa|veh[ií]culo|vehicle|auto\b/i;

    const parseAmount = (raw: any): number => {
      if (raw === null || raw === undefined) return 0;
      const str = String(raw).trim();
      if (!str) return 0;
      const cleaned = str.replace(/[S/\s]/g, '');
      const hasComma = cleaned.includes(',');
      const hasDot = cleaned.includes('.');
      let normalized: string;
      if (hasComma && hasDot) {
        // El último separador es el decimal
        normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '');
      } else if (hasComma) {
        normalized = cleaned.replace(',', '.');
      } else {
        normalized = cleaned;
      }
      const num = Number(normalized.replace(/[^\d.\-]/g, ''));
      return Number.isFinite(num) ? num : 0;
    };

    let validNumbers = 0;
    let invalidNumbers = 0;
    let pending = 0;
    let delivered = 0;
    let failed = 0;
    let vehicles = 0;
    let salesTotal = 0;
    const uniqueClients = new Set<string>();

    const PAGE = 1000;
    const ID_CHUNK = 100;

    for (let i = 0; i < reminderIds.length; i += ID_CHUNK) {
      const ids = reminderIds.slice(i, i + ID_CHUNK);
      let offset = 0;
      let keepFetching = true;
      while (keepFetching) {
        const { data: contacts, error } = await supabase
          .from('reminder_contacts')
          .select('phone, status, variables')
          .in('reminder_id', ids)
          .order('id')
          .range(offset, offset + PAGE - 1);
        if (error) throw error;

        for (const c of contacts || []) {
          const phone = String(c.phone ?? '').trim();
          const digits = phone.replace(/\D/g, '');
          if (digits) {
            uniqueClients.add(digits.startsWith('51') && digits.length === 11 ? digits.slice(2) : digits);
            if (isValidPhone(phone)) validNumbers++;
            else invalidNumbers++;
          }

          const status = String(c.status || '').toLowerCase();
          if (status === 'pending') pending++;
          else if (status === 'failed') failed++;
          else if (status === 'sent' || status === 'delivered' || status === 'read') delivered++;

          const vars = (c.variables && typeof c.variables === 'object') ? c.variables : {};
          const entries = Object.entries(vars);
          const moneyEntry = entries.find(([k]) => MONEY_KEY.test(k));
          if (moneyEntry) salesTotal += parseAmount(moneyEntry[1]);
          const plateEntry = entries.find(([k, v]) => PLATE_KEY.test(k) && String(v ?? '').trim() !== '');
          if (plateEntry) vehicles++;
        }

        if (!contacts || contacts.length < PAGE) keepFetching = false;
        else offset += PAGE;
      }
    }

    const totalContacts = validNumbers + invalidNumbers;
    const scheduledReminders = reminderList.filter((r: any) => r.status === 'scheduled').length;

    return {
      validNumbers,
      invalidNumbers,
      totalContacts,
      uniqueClients: uniqueClients.size,
      pending,
      delivered,
      failed,
      deliveryRate: totalContacts > 0 ? Math.round((delivered / totalContacts) * 10000) / 100 : 0,
      totalReminders: reminderList.length,
      scheduledReminders,
      salesTotal: Math.round(salesTotal * 100) / 100,
      vehicles,
    };
  }

  async getReminder(reminderId: string, organizationId: string) {
    const { data, error } = await supabase
      .from('reminders')
      .select('*')
      .eq('id', reminderId)
      .eq('organization_id', organizationId)
      .single();

    if (error || !data) return null;
    return data;
  }

  async getReminderContacts(reminderId: string, organizationId: string, limit = 500, offset = 0) {
    const { data: contacts, error, count } = await supabase
      .from('reminder_contacts')
      .select('*', { count: 'exact' })
      .eq('reminder_id', reminderId)
      .order('created_at', { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    let rows = contacts || [];
    try {
      const reminder = await this.getReminder(reminderId, organizationId);
      if (reminder) {
        rows = await this.enrichContactsWithDelivery(rows, reminder, organizationId);
        // Si obtuvimos todos los contactos y los contadores enriquecidos difieren
        // de lo guardado en `reminders`, sincronizamos para que la vista de cards
        // muestre exactamente las mismas cifras que el popup.
        if (offset === 0 && rows.length === (count || rows.length) && reminder.status !== 'sending' && reminder.status !== 'paused') {
          const enrichedSent = rows.filter((c: any) => c.status === 'sent' || !!c.read_at || !!c.delivered_at).length;
          const enrichedFailed = rows.filter((c: any) => c.status === 'failed').length;
          if (enrichedSent !== (Number(reminder.sent) || 0) || enrichedFailed !== (Number(reminder.failed) || 0)) {
            await supabase
              .from('reminders')
              .update({ sent: enrichedSent, failed: enrichedFailed, updated_at: new Date().toISOString() })
              .eq('id', reminderId);
            this.countsCache.delete(organizationId);
          }
        }
      }
    } catch (enrichErr: any) {
      console.warn('[Reminders] No se pudo enriquecer el estado de entrega:', enrichErr?.message || enrichErr);
    }

    return { contacts: rows, count: count || 0 };
  }

  async getAllReminderContacts(reminderId: string, organizationId: string) {
    const reminder = await this.getReminder(reminderId, organizationId);
    if (!reminder) throw new Error('Recordatorio no encontrado');

    const PAGE_SIZE = 1000;
    let allContacts: any[] = [];
    let offset = 0;
    let keepFetching = true;

    while (keepFetching) {
      const { data, error } = await supabase
        .from('reminder_contacts')
        .select('*')
        .eq('reminder_id', reminderId)
        .order('created_at', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) throw error;
      if (data && data.length > 0) {
        allContacts = allContacts.concat(data);
        offset += PAGE_SIZE;
        if (data.length < PAGE_SIZE) {
          keepFetching = false;
        }
      } else {
        keepFetching = false;
      }
    }

    try {
      return await this.enrichContactsWithDelivery(allContacts, reminder, organizationId);
    } catch (enrichErr: any) {
      console.warn('[Reminders] No se pudo enriquecer el estado de entrega:', enrichErr?.message || enrichErr);
      return allContacts;
    }
  }

  /**
   * Completa el estado real de entrega de cada contacto usando la tabla `messages`.
   *
   * La tabla `reminder_contacts` puede no tener las columnas `whatsapp_message_id`,
   * `delivered_at` ni `read_at` (migracion pendiente). En ese caso el envio solo
   * guarda `sent_at`, por lo que el estado entregado/leido se deduce del mensaje
   * saliente real registrado en el chat (mismo contenido y misma conversacion).
   *
   * Ademas repara en lectura los contactos antiguos que quedaron en `pending`
   * aunque el recordatorio ya se envio (caso tipico: el UPDATE de envio fallo
   * porque la columna `whatsapp_message_id` no existe en la base de datos).
   */
  private async enrichContactsWithDelivery(contacts: any[], reminder: any, organizationId: string): Promise<any[]> {
    const list = contacts || [];
    if (list.length === 0 || !reminder) return list;

    const lastSent = reminder.last_sent_at ? new Date(reminder.last_sent_at).getTime() : null;
    const created = reminder.created_at ? new Date(reminder.created_at).getTime() : null;
    const anchor = lastSent ?? created;
    if (!anchor || Number.isNaN(anchor)) return list;

    const delay = Math.max(Number(reminder.delay_ms) || 3000, 500);
    const total = Math.max(Number(reminder.total) || list.length, list.length);
    // `last_sent_at` puede ser el inicio o el fin del envio: cubrimos ambos extremos.
    const span = delay * total + 10 * 60 * 1000;
    const from = new Date(anchor - span).toISOString();
    const to = new Date(anchor + span).toISOString();

    const byPhone = new Map<string, any[]>();
    const PAGE = 1000;
    let offset = 0;
    let keepFetching = true;
    while (keepFetching) {
      const { data, error } = await supabase
        .from('messages')
        .select('id, created_at, status, content, contacts(phone_number)')
        .eq('organization_id', organizationId)
        .eq('direction', 'outbound')
        .gte('created_at', from)
        .lte('created_at', to)
        .order('created_at', { ascending: true })
        .range(offset, offset + PAGE - 1);

      if (error) break;
      (data || []).forEach((m: any) => {
        const stored = m.contacts?.phone_number;
        if (!stored) return;
        this.phoneKeys(stored).forEach((key) => {
          const arr = byPhone.get(key) || [];
          arr.push(m);
          byPhone.set(key, arr);
        });
      });
      if (!data || data.length < PAGE) keepFetching = false;
      else offset += PAGE;
    }

    if (byPhone.size === 0) return list;

    const usedMessageIds = new Set<string>();

    return list.map((c) => {
      const candidates = (() => {
        for (const key of this.phoneKeys(c.phone)) {
          const arr = byPhone.get(key);
          if (arr && arr.length > 0) return arr;
        }
        return [];
      })();

      const available = candidates.filter((m) => !usedMessageIds.has(m.id));
      if (available.length === 0) return c;

      let expected: string | null = null;
      try {
        expected = renderTemplate(reminder.message_template || '', c.variables || {});
      } catch {
        expected = null;
      }

      const expectedTrimmed = expected != null ? expected.trim() : null;
      const exactMatches = expectedTrimmed
        ? available.filter((m) => String(m.content ?? '').trim() === expectedTrimmed)
        : [];

      // Puede haber el mismo texto en varios recordatorios (plantillas repetidas).
      // Elegimos el mensaje mas cercano al inicio de ESTE envio.
      let message = exactMatches.length > 1
        ? exactMatches.reduce((best: any, m: any) => {
            const distance = Math.abs(new Date(m.created_at).getTime() - anchor);
            return !best || distance < best.distance ? { message: m, distance } : best;
          }, null)?.message
        : exactMatches[0];

      // Si el recordatorio ya tiene sent_at, priorizar el mensaje mas cercano a esa hora.
      if (!message && c.sent_at) {
        const sentAt = new Date(c.sent_at).getTime();
        message = available.reduce((best: any, m: any) => {
          const distance = Math.abs(new Date(m.created_at).getTime() - sentAt);
          return !best || distance < best.distance ? { message: m, distance } : best;
        }, null)?.message;
      }

      if (!message) {
        // Solo reparamos contactos "pending" cuando hay coincidencia exacta del texto:
        // asi no marcamos como enviado un mensaje manual distinto.
        return c;
      }

      // No convertir en "enviado" un contacto de un recordatorio que aun no ha enviado.
      const wasAlreadyProcessed = c.status === 'sent' || c.status === 'failed' || !!c.sent_at;
      if (!wasAlreadyProcessed && !(Number(reminder.sent) > 0 && reminder.last_sent_at)) {
        return c;
      }

      usedMessageIds.add(message.id);

      const messageStatus = String(message.status || '').toLowerCase();
      const enriched: any = { ...c };

      if (!c.sent_at) enriched.sent_at = message.created_at;
      if (c.status !== 'failed' && messageStatus !== 'failed') enriched.status = 'sent';

      if (messageStatus === 'failed') {
        enriched.status = 'failed';
        enriched.error_message = c.error_message || 'Meta reportó fallo de entrega';
      } else if (messageStatus) {
        enriched.delivery_status = messageStatus;
        if (messageStatus === 'delivered' || messageStatus === 'read') {
          enriched.delivered_at = c.delivered_at || message.created_at;
        }
        if (messageStatus === 'read') {
          enriched.read_at = c.read_at || message.created_at;
        }
      }

      return enriched;
    });
  }

  // Claves de comparación de teléfono (con/sin prefijo de país, últimos 9 dígitos)
  // para emparejar el teléfono del recordatorio con el guardado en contacts.phone_number.
  private phoneKeys(raw: any): string[] {
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (!digits) return [];
    const keys = new Set<string>([digits]);
    if (digits.length === 9) keys.add('51' + digits);
    else if (digits.startsWith('51') && digits.length > 9) keys.add(digits.slice(2));
    if (digits.length > 9) keys.add(digits.slice(-9));
    return Array.from(keys);
  }

  // Para cada contacto YA ENVIADO, indica si el cliente respondió (mensaje entrante)
  // en su conversación DESPUÉS de recibir el recordatorio.
  async buildReplyMap(sentContacts: any[], organizationId: string): Promise<Record<string, { replied: boolean; repliedAt: string | null; conversationId: string | null }>> {
    const result: Record<string, { replied: boolean; repliedAt: string | null; conversationId: string | null }> = {};
    const validContacts = (sentContacts || []).filter((c: any) => c && c.phone && c.sent_at);
    if (validContacts.length === 0) return result;

    const minSentAt = validContacts.reduce(
      (min: string, c: any) => (String(c.sent_at) < min ? String(c.sent_at) : min),
      String(validContacts[0].sent_at)
    );

    // 1. Conversaciones con actividad desde el primer envío (acota el volumen)
    const convByPhone = new Map<string, string>();
    const PAGE = 1000;
    let offset = 0;
    let keepFetching = true;
    while (keepFetching) {
      const { data, error } = await supabase
        .from('conversations')
        .select('id, contacts(phone_number)')
        .eq('organization_id', organizationId)
        .gte('last_message_at', minSentAt)
        .range(offset, offset + PAGE - 1);

      if (error) break;
      (data || []).forEach((conv: any) => {
        const stored = conv.contacts?.phone_number;
        if (!stored) return;
        this.phoneKeys(stored).forEach((key) => {
          if (!convByPhone.has(key)) convByPhone.set(key, conv.id);
        });
      });
      if (!data || data.length < PAGE) keepFetching = false;
      else offset += PAGE;
    }

    // 2. Emparejar cada contacto enviado con su conversación
    const contactConv = new Map<string, string>();
    const convIds = new Set<string>();
    validContacts.forEach((c: any) => {
      for (const key of this.phoneKeys(c.phone)) {
        const convId = convByPhone.get(key);
        if (convId) {
          contactConv.set(c.phone, convId);
          convIds.add(convId);
          break;
        }
      }
      if (!contactConv.has(c.phone)) {
        result[c.phone] = { replied: false, repliedAt: null, conversationId: null };
      }
    });
    if (convIds.size === 0) return result;

    // 3. Mensajes entrantes desde el primer envío (en lotes para no saturar la URL)
    const inboundByConv = new Map<string, string[]>();
    const convIdList = Array.from(convIds);
    for (let i = 0; i < convIdList.length; i += 500) {
      const { data: msgs } = await supabase
        .from('messages')
        .select('conversation_id, created_at')
        .eq('organization_id', organizationId)
        .eq('direction', 'inbound')
        .in('conversation_id', convIdList.slice(i, i + 500))
        .gte('created_at', minSentAt)
        .order('created_at', { ascending: true })
        .limit(5000);

      (msgs || []).forEach((m: any) => {
        const list = inboundByConv.get(m.conversation_id) || [];
        list.push(m.created_at);
        inboundByConv.set(m.conversation_id, list);
      });
    }

    // 4. Primer mensaje entrante posterior al envío de cada contacto
    validContacts.forEach((c: any) => {
      const convId = contactConv.get(c.phone);
      if (!convId) return;
      const sentAt = new Date(c.sent_at).getTime();
      const first = (inboundByConv.get(convId) || []).find((t) => new Date(t).getTime() >= sentAt);
      result[c.phone] = {
        replied: Boolean(first),
        repliedAt: first || null,
        conversationId: convId,
      };
    });

    return result;
  }

  async getContactReplies(reminderId: string, organizationId: string): Promise<Record<string, { replied: boolean; repliedAt: string | null; conversationId: string | null }>> {
    const contacts = await this.getAllReminderContacts(reminderId, organizationId);
    const sentContacts = contacts.filter((c: any) => c.status === 'sent' && c.sent_at);
    return this.buildReplyMap(sentContacts, organizationId);
  }

  async exportReminderReportExcel(reminderId: string, organizationId: string): Promise<{ buffer: Buffer; fileName: string }> {
    const reminder = await this.getReminder(reminderId, organizationId);
    if (!reminder) throw new Error('Recordatorio no encontrado');

    const contacts = await this.getAllReminderContacts(reminderId, organizationId);

    // Extraer todas las variables únicas encontradas en los contactos
    const variableKeysSet = new Set<string>();
    contacts.forEach((c) => {
      if (c.variables && typeof c.variables === 'object') {
        Object.keys(c.variables).forEach((k) => variableKeysSet.add(k));
      }
    });
    const variableKeys = Array.from(variableKeysSet);

    // En el reporte solo se muestran DNI y placa (suficientes para el seguimiento)
    const reportVarKeys = variableKeys.filter((k) => /dni|placa/i.test(k));
    const reportVarLabels = reportVarKeys.map((k) => {
      const lower = k.toLowerCase();
      if (lower === 'dni') return 'DNI';
      if (lower === 'placa') return 'PLACA';
      return k;
    });

    // ¿Respondió el cliente después del envío?
    const replyMap = await this.buildReplyMap(
      contacts.filter((c) => c.status === 'sent' && c.sent_at),
      organizationId
    );

    // Mapeo de estados legibles
    const statusLabels: Record<string, string> = {
      sent: 'ENTREGADO / ENVIADO',
      failed: 'FALLIDO / NO ENTREGADO',
      pending: 'PENDIENTE',
      skipped: 'OMITIDO',
    };

    // Encabezados de la tabla de detalle
    const headers = [
      '#',
      'Teléfono',
      'Estado de Entrega',
      '¿Respondió la Conversación?',
      'Fecha y Hora de Envío',
      'Mensaje Enviado',
      'Motivo de Error / Detalle',
      ...reportVarLabels,
    ];

    // Filas de detalle
    const dataRows = contacts.map((c, index) => {
      const renderedMsg = renderTemplate(reminder.message_template, c.variables || {});
      const sentTimeStr = c.sent_at ? new Date(c.sent_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—';
      const statusLabel = statusLabels[c.status] || (c.status ? c.status.toUpperCase() : 'PENDIENTE');
      const reply = replyMap[c.phone];
      const replyLabel = c.status !== 'sent' ? '—'
        : reply?.replied
          ? `SÍ (${new Date(reply.repliedAt as string).toLocaleString('es-PE', { timeZone: 'America/Lima' })})`
          : 'NO';

      const varValues = reportVarKeys.map((k) => c.variables?.[k] ?? '');

      return [
        index + 1,
        c.phone || '',
        statusLabel,
        replyLabel,
        sentTimeStr,
        renderedMsg,
        c.error_message || (c.status === 'sent' ? 'Sin errores' : '—'),
        ...varValues,
      ];
    });

    const wb = XLSX.utils.book_new();

    // Hoja 1: Detalle de Contactos
    const wsDetailData = [headers, ...dataRows];
    const wsDetail = XLSX.utils.aoa_to_sheet(wsDetailData);

    // Ancho de columnas
    wsDetail['!cols'] = [
      { wch: 6 },   // #
      { wch: 16 },  // Teléfono
      { wch: 24 },  // Estado
      { wch: 32 },  // Respondió conversación
      { wch: 22 },  // Fecha Envío
      { wch: 60 },  // Mensaje
      { wch: 35 },  // Error
      ...reportVarKeys.map((k) => ({ wch: Math.max(k.length + 8, 16) })),
    ];

    XLSX.utils.book_append_sheet(wb, wsDetail, 'Detalle de Envíos');

    // Hoja 2: Resumen Ejecutivo
    const total = contacts.length || reminder.total || 0;
    const sent = contacts.filter((c) => c.status === 'sent').length;
    const failed = contacts.filter((c) => c.status === 'failed').length;
    const pending = contacts.filter((c) => c.status === 'pending').length;
    const successRate = total > 0 ? `${Math.round((sent / total) * 100)}%` : '0%';
    const repliedCount = Object.values(replyMap).filter((r) => r.replied).length;

    const scheduleLabels: Record<string, string> = {
      now: 'Inmediato',
      once: 'Una vez',
      recurring: 'Recurrente',
    };

    const summaryData = [
      ['REPORTE EJECUTIVO DE RECORDATORIO'],
      [''],
      ['Propiedad', 'Valor'],
      ['Nombre del Recordatorio', reminder.name],
      ['ID Recordatorio', reminder.id],
      ['Estado Actual', reminder.status?.toUpperCase()],
      ['Tipo de Programación', scheduleLabels[reminder.schedule_type] || reminder.schedule_type],
      ['Total de Contactos', total],
      ['Mensajes Entregados con Éxito', sent],
      ['Mensajes Fallidos / No Entregados', failed],
      ['Mensajes Pendientes', pending],
      ['Tasa de Efectividad / Entrega', successRate],
      ['Contactos que Respondieron la Conversación', `${repliedCount}${sent > 0 ? ` (${Math.round((repliedCount / sent) * 100)}% de entregados)` : ''}`],
      ['Fecha de Creación', reminder.created_at ? new Date(reminder.created_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—'],
      ['Último Envío Realizado', reminder.last_sent_at ? new Date(reminder.last_sent_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—'],
      ['Próxima Ejecución Programada', reminder.next_run_at ? new Date(reminder.next_run_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—'],
      ['Plantilla Meta / Mensaje Base', reminder.meta_template_name || 'Personalizado'],
      ['Texto Base del Mensaje', reminder.message_template],
      [''],
      ['Generado el', new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })],
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
    wsSummary['!cols'] = [{ wch: 32 }, { wch: 70 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen Ejecutivo');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const cleanName = (reminder.name || 'recordatorio')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_')
      .substring(0, 30);
    const dateStr = new Date().toISOString().split('T')[0];
    const fileName = `reporte_recordatorio_${cleanName}_${dateStr}.xlsx`;

    return { buffer, fileName };
  }

  async exportGeneralRemindersExcel(organizationId: string): Promise<{ buffer: Buffer; fileName: string }> {
    const reminders = await this.listReminders(organizationId);

    const scheduleLabels: Record<string, string> = {
      now: 'Inmediato',
      once: 'Una vez',
      recurring: 'Recurrente',
    };

    const statusLabels: Record<string, string> = {
      draft: 'Borrador',
      scheduled: 'Programado',
      sending: 'Enviando',
      paused: 'Pausado',
      completed: 'Completado',
      cancelled: 'Cancelado',
      failed: 'Fallido',
    };

    const headers = [
      '#',
      'Nombre del Recordatorio',
      'Tipo de Envío',
      'Estado',
      'Total Contactos',
      'Entregados con Éxito',
      'Fallidos / No Entregados',
      'Pendientes',
      '% Efectividad',
      'Fecha Creación',
      'Último Envío',
      'Próxima Ejecución',
    ];

    let totalContactsAll = 0;
    let totalSentAll = 0;
    let totalFailedAll = 0;

    const rows = reminders.map((r, i) => {
      const pending = Math.max(0, (r.total || 0) - (r.sent || 0) - (r.failed || 0));
      const rate = r.total > 0 ? `${Math.round(((r.sent || 0) / r.total) * 100)}%` : '0%';

      totalContactsAll += (r.total || 0);
      totalSentAll += (r.sent || 0);
      totalFailedAll += (r.failed || 0);

      return [
        i + 1,
        r.name,
        scheduleLabels[r.schedule_type] || r.schedule_type,
        statusLabels[r.status] || r.status,
        r.total || 0,
        r.sent || 0,
        r.failed || 0,
        pending,
        rate,
        r.created_at ? new Date(r.created_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—',
        r.last_sent_at ? new Date(r.last_sent_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—',
        r.next_run_at ? new Date(r.next_run_at).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : '—',
      ];
    });

    const wb = XLSX.utils.book_new();
    const wsData = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(wsData);

    ws['!cols'] = [
      { wch: 6 },   // #
      { wch: 30 },  // Nombre
      { wch: 15 },  // Tipo
      { wch: 16 },  // Estado
      { wch: 16 },  // Total
      { wch: 20 },  // Enviados
      { wch: 22 },  // Fallidos
      { wch: 14 },  // Pendientes
      { wch: 14 },  // Efectividad
      { wch: 20 },  // Creación
      { wch: 20 },  // Último envío
      { wch: 20 },  // Próxima ejecución
    ];

    XLSX.utils.book_append_sheet(wb, ws, 'Lista de Recordatorios');

    // Hoja Resumen Consolidado
    const generalRate = totalContactsAll > 0 ? `${Math.round((totalSentAll / totalContactsAll) * 100)}%` : '0%';
    const summaryData = [
      ['REPORTE CONSOLIDADO GENERAL DE RECORDATORIOS'],
      [''],
      ['Métrica', 'Total'],
      ['Total de Campañas / Recordatorios', reminders.length],
      ['Total de Contactos Gestionados', totalContactsAll],
      ['Total Mensajes Entregados con Éxito', totalSentAll],
      ['Total Mensajes Fallidos', totalFailedAll],
      ['Tasa Global de Entrega / Éxito', generalRate],
      [''],
      ['Fecha de Generación', new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })],
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
    wsSummary['!cols'] = [{ wch: 35 }, { wch: 25 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen General');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const dateStr = new Date().toISOString().split('T')[0];
    const fileName = `reporte_general_recordatorios_${dateStr}.xlsx`;

    return { buffer, fileName };
  }

  async getReminderLogs(reminderId: string, organizationId: string) {
    const { data: logs, error } = await supabase
      .from('reminder_logs')
      .select('*')
      .eq('reminder_id', reminderId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) throw error;
    return logs || [];
  }

  async updateReminder(reminderId: string, organizationId: string, updates: any) {
    const { data, error } = await supabase
      .from('reminders')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', reminderId)
      .eq('organization_id', organizationId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  async deleteReminder(reminderId: string, organizationId: string) {
    const state = this.activeSends.get(reminderId);
    if (state) {
      state.cancelled = true;
      this.activeSends.delete(reminderId);
    }
    const { error } = await supabase
      .from('reminders')
      .delete()
      .eq('id', reminderId)
      .eq('organization_id', organizationId);

    if (error) throw error;
    return { success: true };
  }

  async startSending(reminderId: string, organizationId: string) {
    if (this.activeSends.has(reminderId)) {
      throw new Error('El recordatorio ya se está enviando');
    }

    const reminder = await this.getReminder(reminderId, organizationId);

    if (!reminder.whatsapp_connection_id) {
      throw new Error('El recordatorio no tiene una conexión WhatsApp asignada');
    }

    // Try Baileys first
    let connection = multiWhatsAppService.getConnection(reminder.whatsapp_connection_id);
    let isCloudApi = false;

    // If not found in Baileys, try Cloud API
    if (!connection || connection.status !== 'connected') {
      const { data: platformConn } = await supabase
        .from('platform_connections')
        .select('*')
        .eq('id', reminder.whatsapp_connection_id)
        .eq('status', 'connected')
        .single();

      if (platformConn) {
        await whatsappCloudService.initializeConnection(platformConn);
        const cloudConn = whatsappCloudService['connections'].get(platformConn.id);
        if (cloudConn) {
          connection = cloudConn as any;
          isCloudApi = true;
          console.log(`[Reminders] Using Cloud API for ${reminder.name}, phone_number_id: ${cloudConn.config?.phoneNumberId}, template: ${reminder.meta_template_name}`);
        }
      }
    }

    if (!connection || (connection as any).status !== 'connected') {
      throw new Error('La conexión WhatsApp no está conectada. Verifica el estado del dispositivo.');
    }

    await supabase
      .from('reminders')
      .update({ status: 'sending', last_sent_at: new Date().toISOString() })
      .eq('id', reminderId);

    const logEntry = await supabase
      .from('reminder_logs')
      .insert({
        reminder_id: reminderId,
        started_at: new Date().toISOString(),
      })
      .select()
      .single();

    const state: SendState = { reminderId, paused: false, cancelled: false };
    this.activeSends.set(reminderId, state);

    this.runSendLoop(state, reminder, connection, logEntry?.data?.id, isCloudApi).catch((err) => {
      console.error('[Reminders] Send loop error:', err);
      this.activeSends.delete(reminderId);
    });

    return { success: true, status: 'sending' };
  }

  async pauseSending(reminderId: string) {
    const state = this.activeSends.get(reminderId);
    if (!state) {
      await supabase
        .from('reminders')
        .update({ status: 'paused' })
        .eq('id', reminderId);
      return { success: true, status: 'paused' };
    }
    state.paused = true;
    await supabase
      .from('reminders')
      .update({ status: 'paused' })
      .eq('id', reminderId);
    return { success: true, status: 'paused' };
  }

  async resumeSending(reminderId: string, organizationId: string) {
    const state = this.activeSends.get(reminderId);
    if (!state) {
      return this.startSending(reminderId, organizationId);
    }
    state.paused = false;
    await supabase
      .from('reminders')
      .update({ status: 'sending' })
      .eq('id', reminderId);
    return { success: true, status: 'sending' };
  }

  async cancelReminder(reminderId: string, organizationId: string) {
    const state = this.activeSends.get(reminderId);
    if (state) {
      state.cancelled = true;
      this.activeSends.delete(reminderId);
    }
    await supabase
      .from('reminders')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', reminderId)
      .eq('organization_id', organizationId);
    return { success: true };
  }

  private async runSendLoop(state: SendState, reminder: any, connection: any, logId?: string, isCloudApi = false) {
    const adapter = isCloudApi
      ? whatsappCloudService.createServiceAdapter(connection)
      : multiWhatsAppService.createWaServiceAdapter(connection);
    const delayMs = Math.max(Number(reminder.delay_ms) || 3000, 500);

    try {
      while (state.paused && !state.cancelled) {
        await sleep(500);
      }
      if (state.cancelled) return;

      const { data: contacts } = await supabase
        .from('reminder_contacts')
        .select('*')
        .eq('reminder_id', reminder.id)
        .eq('status', 'pending')
        .order('created_at', { ascending: true });

      // Detecta una sola vez (y no por contacto) si la plantilla aprobada de Meta usa
      // parámetros posicionales ({{1}}) o nombrados ({{nombre}}). Meta lanza #132000 si
      // enviamos parameter_name a una plantilla posicional (o index a una nombrada).
      let tplUseNamedParams = true;
      let tplLang = (reminder.meta_template_language || 'es') as string;
      const rawTplName = reminder.meta_template_name ? String(reminder.meta_template_name).trim() : null;
      if (isCloudApi && rawTplName) {
        tplLang = reminder.meta_template_language || 'es';
        try {
          const templates = await whatsappCloudService.getMetaTemplates(connection.id);
          const metaTpl = (templates || []).find(
            (t: any) => t.name === rawTplName && t.language === tplLang
          ) || (templates || []).find((t: any) => t.name === rawTplName);
          const body = (metaTpl?.components || []).find((c: any) => c.type === 'BODY') || {};
          const raw: any[] = body.variables || [];
          if (raw.length > 0) {
            tplUseNamedParams = raw.some((v: any) => !/^\d+$/.test(String(v?.name ?? '')));
          } else {
            tplUseNamedParams = /\{\{\s*[A-Za-z_]/.test(String(body.text || ''));
          }
        } catch (e: any) {
          console.warn(`[Reminders] No se pudo verificar formato de plantilla (${e?.message || e}); asume nombrado.`);
        }
        console.log(`[Reminders] Plantilla "${reminder.meta_template_name}" lang=${tplLang} formato=${tplUseNamedParams ? 'nombrado' : 'posicional'}`);
      }

      let currentSent = await countContacts(reminder.id, 'sent');
      let currentFailed = await countContacts(reminder.id, 'failed');

      for (const contact of contacts || []) {
        if (state.cancelled) return;

        while (state.paused && !state.cancelled) {
          await sleep(500);
        }
        if (state.cancelled) return;

        try {
          const text = renderTemplate(reminder.message_template, contact.variables);
          const phone = normalizePhone(contact.phone);
          let sendResult: any;
          if (isCloudApi && rawTplName) {
            const langCode = tplLang;
            if (!(adapter as any).sendTemplateMessage) {
              throw new Error('sendTemplateMessage no disponible en el adaptador');
            }
            // Extrae las variables en el orden en que aparecen en el mensaje ({{var}}).
            let varNames = [...reminder.message_template.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]);
            if (varNames.length === 0 && contact.variables && typeof contact.variables === 'object') {
              varNames = Object.keys(contact.variables);
            }
            const parameters = varNames.map((name, i) => {
              const base: any = { type: 'text', text: String(contact.variables?.[name] ?? '') };
              if (tplUseNamedParams) {
                base.parameter_name = name;
              } else {
                base.index = i + 1;
              }
              return base;
            });
            console.log(`[Reminders] Template: "${rawTplName}", lang: ${langCode}, formato: ${tplUseNamedParams ? 'nombrado' : 'posicional'}, vars: [${varNames.join(', ')}]`);
            if (varNames.length > 0) {
              sendResult = await (adapter as any).sendTemplateMessage(phone, rawTplName, langCode, [
                { type: 'body', parameters },
              ]);
            } else {
              console.log(`[Reminders] Sending template without parameters`);
              sendResult = await (adapter as any).sendTemplateMessage(phone, rawTplName, langCode);
            }
          } else if (reminder.image_base64 && !isCloudApi) {
            sendResult = await (adapter as any).sendImageMessage(phone, reminder.image_base64, text);
          } else {
            sendResult = await adapter.sendTextMessage(phone, text);
          }

          // wamid (Cloud API) / key.id (Baileys): permite cruzar los status webhooks.
          const wamid: string | null = sendResult?.messages?.[0]?.id || sendResult?.key?.id || null;

          currentSent++;

          // Actualizacion base: no depende de columnas opcionales (wamid/delivery).
          const sentAtIso = new Date().toISOString();
          const { error: sentUpdateError } = await supabase
            .from('reminder_contacts')
            .update({
              status: 'sent',
              sent_at: sentAtIso,
              error_message: null,
            })
            .eq('id', contact.id);
          if (sentUpdateError) {
            console.error(`[Reminders] No se pudo marcar como enviado ${contact.phone}:`, sentUpdateError.message);
          }

          // El wamid es opcional: si la migracion add_wamid_tracking_to_reminder_contacts.sql
          // todavia no se aplico, no debe impedir guardar el estado de envio.
          if (wamid && this.wamidTrackingAvailable !== false) {
            const { error: wamidError } = await supabase
              .from('reminder_contacts')
              .update({ whatsapp_message_id: wamid })
              .eq('id', contact.id);
            if (wamidError) {
              this.wamidTrackingAvailable = false;
              console.warn('[Reminders] No se pudo guardar whatsapp_message_id (columna no disponible); se omite para el resto del envio:', wamidError.message);
            } else {
              this.wamidTrackingAvailable = true;
            }
          }

          // Registrar en el módulo de Chat: Contacto, Conversación y Mensaje enviado
          try {
            const orgId = reminder.organization_id;
            const contactName = contact.variables?.nombre_completo ||
                                contact.variables?.nombre ||
                                contact.variables?.name ||
                                contact.variables?.cliente ||
                                'Sin nombre';

            // 1. Obtener o crear contacto sin pisar su nombre si ya existe
            let { data: dbContact } = await supabase
              .from('contacts')
              .select('id, profile_name')
              .eq('organization_id', orgId)
              .eq('phone_number', phone)
              .maybeSingle();

            if (!dbContact) {
              const { data: newContact } = await supabase
                .from('contacts')
                .insert({
                  organization_id: orgId,
                  phone_number: phone,
                  profile_name: contactName,
                  last_active_at: new Date().toISOString(),
                })
                .select('id, profile_name')
                .single();
              dbContact = newContact;
            } else {
              // Si ya existía, solo actualiza la fecha de actividad (y si no tenía nombre válido, se le asigna)
              const patch: any = { last_active_at: new Date().toISOString() };
              if ((!dbContact.profile_name || dbContact.profile_name === 'Sin nombre') && contactName !== 'Sin nombre') {
                patch.profile_name = contactName;
              }
              await supabase
                .from('contacts')
                .update(patch)
                .eq('id', dbContact.id);
            }

            if (dbContact?.id) {
              // 2. Buscar o crear conversación (la más reciente; .maybeSingle()
              // fallaba con duplicados y creaba conversaciones nuevas)
              const { data: convRows } = await supabase
                .from('conversations')
                .select('id')
                .eq('organization_id', orgId)
                .eq('contact_id', dbContact.id)
                .order('last_message_at', { ascending: false, nullsFirst: false })
                .limit(1);
              let conv = convRows && convRows.length > 0 ? convRows[0] : null;

              if (!conv) {
                const insertConv: any = {
                  organization_id: orgId,
                  contact_id: dbContact.id,
                  status: 'open',
                  last_message_at: new Date().toISOString(),
                };
                if (isCloudApi) {
                  insertConv.platform_type = 'whatsapp';
                  insertConv.platform_connection_id = connection.id;
                }
                const { data: newConv } = await supabase
                  .from('conversations')
                  .insert(insertConv)
                  .select('id')
                  .single();
                conv = newConv;
              } else {
                await supabase
                  .from('conversations')
                  .update({ last_message_at: new Date().toISOString() })
                  .eq('id', conv.id);
              }

              // 3. Insertar mensaje en la conversación
              if (conv?.id) {
                await insertMessage({
                  organization_id: orgId,
                  conversation_id: conv.id,
                  contact_id: dbContact.id,
                  direction: 'outbound',
                  type: 'text',
                  sender_type: 'system',
                  content: text,
                  status: 'sent',
                  whatsapp_message_id: wamid,
                });
              }
            }
          } catch (chatSyncErr: any) {
            console.warn(`[Reminders] No se pudo sincronizar chat para ${phone}:`, chatSyncErr?.message || chatSyncErr);
          }

        } catch (err: any) {
          const metaError = err?.response?.data?.error || err?.response?.data;
          const errorMsg = metaError
            ? `Meta API ${metaError.code || ''}: ${metaError.message || JSON.stringify(metaError)}`
            : String(err?.message || err);
          console.error(`[Reminders] Send FAILED for ${contact.phone}: ${errorMsg}`);

          currentFailed++;
          await supabase
            .from('reminder_contacts')
            .update({
              status: 'failed',
              sent_at: new Date().toISOString(),
              error_message: errorMsg,
            })
            .eq('id', contact.id);
        }

        // Actualizar progreso en tiempo real en la tabla principal
        await supabase
          .from('reminders')
          .update({
            sent: currentSent,
            failed: currentFailed,
            updated_at: new Date().toISOString(),
          })
          .eq('id', reminder.id);

        // Log progress visually
        const processed = currentSent + currentFailed;
        const total = reminder.total;
        const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
        const filled = Math.round(pct / 10);
        const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
        console.log(`\x1b[36m⏱️ [Recordatorio]\x1b[0m ${reminder.name} | Progreso: \x1b[32m[${bar}]\x1b[0m ${pct}% (${processed}/${total})`);

        await sleep(delayMs);
      }
      const [sentCount, failedCount] = await Promise.all([
        countContacts(reminder.id, 'sent'),
        countContacts(reminder.id, 'failed'),
      ]);

      if (logId) {
        await supabase
          .from('reminder_logs')
          .update({
            total_sent: sentCount,
            total_failed: failedCount,
            finished_at: new Date().toISOString(),
          })
          .eq('id', logId);
      }

      const newStatus = reminder.schedule_type === 'recurring' ? 'scheduled' : 'completed';
      const updateData: any = { status: newStatus, updated_at: new Date().toISOString() };

      // For recurring, calculate next_run_at (next day at same time)
      if (reminder.schedule_type === 'recurring') {
        const tz = reminder.recurring_timezone || 'America/Lima';
        const lastRun = new Date();
        lastRun.setDate(lastRun.getDate() + 1);
        updateData.next_run_at = lastRun.toISOString();
      } else {
        updateData.next_run_at = null;
      }

      await supabase
        .from('reminders')
        .update(updateData)
        .eq('id', reminder.id);
    } finally {
      this.activeSends.delete(reminder.id);
    }
  }

  startScheduler() {
    console.log('[Reminders] ⏰ Scheduler de recordatorios iniciado (cada 30 segundos)');

    setInterval(async () => {
      try {
        const now = new Date().toISOString();
        const { data: dueReminders } = await supabase
          .from('reminders')
          .select('*')
          .eq('status', 'scheduled')
          .lte('next_run_at', now)
          .not('next_run_at', 'is', null);

        if (!dueReminders || dueReminders.length === 0) return;

        console.log(`[Reminders] 📋 ${dueReminders.length} recordatorio(s) programado(s) listos para enviar`);

        for (const reminder of dueReminders) {
          if (this.activeSends.has(reminder.id)) continue;

          console.log(`[Reminders] 🚀 Enviando recordatorio programado: "${reminder.name}" (${reminder.schedule_type})`);
          try {
            await this.startSending(reminder.id, reminder.organization_id);
          } catch (err: any) {
            console.error(`[Reminders] ❌ Error iniciando recordatorio "${reminder.name}":`, err.message || err);
          }
        }
      } catch (err: any) {
        console.error('[Reminders] ⚠️ Error en scheduler:', err.message || err);
      }
    }, 30_000);
  }
}

export const remindersService = new RemindersService();
