import { supabase } from '../../core/config/supabase';
import { isValidPhoneNumber, isNotContactReply, normalizePhone } from '../itv/itv.service';

/**
 * Validación y depuración automática de contactos (CRM Comercial CITV).
 *
 * Estados de contacts.phone_status:
 *   pending             -> aún no evaluado
 *   valid_format        -> formato correcto, pendiente de confirmación
 *   valid_confirmed     -> confirmado (respondió o entrega exitosa)
 *   invalid_confirmed   -> inválido confirmado (formato malo, fake, rebote)
 *   wrong_number        -> el número no corresponde al cliente
 *   duplicate           -> duplicado de otro contacto
 *   excluded_optout     -> pidió no recibir mensajes
 */

export type PhoneStatus =
  | 'pending'
  | 'valid_format'
  | 'valid_confirmed'
  | 'invalid_confirmed'
  | 'wrong_number'
  | 'duplicate'
  | 'excluded_optout';

// Respuestas que indican que no quieren más mensajes.
const OPTOUT_PATTERNS: RegExp[] = [
  /\bno\s+me\s+molesten\b/i,
  /\bno\s+me\s+escriban\b/i,
  /\bdejen?\s+de\s+(escribirme|enviarme|mandarme|molestarme)\b/i,
  /\bno\s+(quiero|deseo)\s+(recibir\s+)?mensajes\b/i,
  /\bno\s+quiero\s+que\s+me\s+(escriban|manden|contacten)\b/i,
  /\b(baja|desuscribirme|eliminarme)\b/i,
  /\bstop\b/i,
  /\bunsubscribe\b/i,
  /\bno\s+me\s+interesa\s+(nada|lo\s+que|su)\b/i,
];

export function isOptOutReply(raw: unknown): boolean {
  const text = String(raw ?? '').toLowerCase();
  if (!text.trim()) return false;
  return OPTOUT_PATTERNS.some((pattern) => pattern.test(text));
}

export type CommercialIntent =
  | 'opt_out'
  | 'wrong_number'
  | 'not_interested'
  | 'price_request'
  | 'location_request'
  | 'schedule_request'
  | 'info_request'
  | 'interested';

const INTENT_NOT_INTERESTED = /\bno\s+me\s+interesa\b|\bno\s+gracias\b|\bno\s+necesito\b|\bno\s+quiero\b(?!\s+(saber|info|informaci))|\bnah\b|\bnope\b|\bno\s+gracias\s+por\s+nada\b/i;
const INTENT_PRICE = /\bprecio\b|\bcu[aá]nto\b|\btarifa\b|\bcosto\b|\bimporte\b|\bcobran\b|\bs\/\.?\s*\d/i;
const INTENT_LOCATION = /\bd[oó]nde\b|\bubicaci[oó]n\b|\bdirecci[oó]n\b|\bc[oó]mo\s+llego\b|\bmapa\b|\ba\s+d[oó]nde\s+quedan\b/i;
const INTENT_SCHEDULE = /\bcita\b|\bagendar\b|\bagenda\b|\breservar\b|\breserva\b|\bprogramar\b|\bturno\b|\bcu[aá]ndo\s+(puedo|pueden|hay)\b|\bpuedo\s+(ir|pasar)\b/i;
const INTENT_INFO = /\binformaci[oó]n\b|\bquiero\s+saber\b|\bme\s+(cuentan|informan|dan)\b|\bm[aá]s\s+detalles\b|\bqu[eé]\s+(servicios|hacen|ofrecen)\b/i;
const INTENT_INTERESTED = /\binteresad[oa]\b|\bquiero\s+(hacer|realizar|sacar|sacar\s+mi)\b|\bme\s+interesa\b|\bs[ií]\s*,?\s*(quiero|me\s+interesa|claro)\b|\bapuntar\b|\bcotizar\b|\bproceder\b|\bconfirmar\b/i;

/**
 * Clasifica la intención comercial de un mensaje entrante del cliente.
 * El orden importa: primero exclusiones, luego solicitudes específicas,
 * al final el interés genérico.
 */
export function classifyIntent(raw: unknown): CommercialIntent | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  if (isOptOutReply(text)) return 'opt_out';
  if (isNotContactReply(text)) return 'wrong_number';
  if (INTENT_NOT_INTERESTED.test(text)) return 'not_interested';
  if (INTENT_PRICE.test(text)) return 'price_request';
  if (INTENT_LOCATION.test(text)) return 'location_request';
  if (INTENT_SCHEDULE.test(text)) return 'schedule_request';
  if (INTENT_INFO.test(text)) return 'info_request';
  if (INTENT_INTERESTED.test(text)) return 'interested';
  return null;
}

/** Estados que excluyen al contacto de campañas/recordatorios automáticos. */
export const EXCLUDED_PHONE_STATUSES: PhoneStatus[] = [
  'invalid_confirmed',
  'wrong_number',
  'duplicate',
  'excluded_optout',
];

export function isExcludedStatus(status: string | null | undefined): boolean {
  return EXCLUDED_PHONE_STATUSES.includes((status || 'pending') as PhoneStatus);
}

// Último recurso de normalización: acepta números con +, espacios, guiones.
export function normalizeContactPhone(raw: unknown): string {
  return normalizePhone(raw);
}

const PAGE = 500;

class ContactValidationService {
  /**
   * Clasifica formato/fake/duplicados de TODOS los contactos de la org.
   * Actualiza contacts.phone_status* solo cuando cambia y registra el
   * evento en contact_phone_events para trazabilidad.
   */
  async validateOrganizationContacts(organizationId: string) {
    // 1) Traer todos los contactos (paginado)
    const contacts: Array<{ id: string; phone_number: string | null; phone_status: string | null; custom_attributes: any }> = [];
    let offset = 0;
    let keepFetching = true;
    while (keepFetching) {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, phone_number, phone_status, custom_attributes')
        .eq('organization_id', organizationId)
        .order('id')
        .range(offset, offset + PAGE - 1);
      if (error) throw error;
      if (data && data.length > 0) {
        contacts.push(...(data as any[]));
        offset += PAGE;
        if (data.length < PAGE) keepFetching = false;
      } else {
        keepFetching = false;
      }
    }

    // 2) Duplicados por teléfono normalizado (mejor estado gana)
    const byPhone = new Map<string, typeof contacts>();
    for (const c of contacts) {
      const key = normalizeContactPhone(c.phone_number);
      if (!key) continue;
      const list = byPhone.get(key) || [];
      list.push(c);
      byPhone.set(key, list);
    }
    const duplicateIds = new Set<string>();
    const rank: Record<string, number> = {
      valid_confirmed: 6, valid_format: 5, pending: 4,
      invalid_confirmed: 3, wrong_number: 2, duplicate: 1, excluded_optout: 0,
    };
    for (const list of byPhone.values()) {
      if (list.length < 2) continue;
      // Conservar el de mejor estado; los demás -> duplicate
      const sorted = [...list].sort((a, b) => (rank[b.phone_status || 'pending'] ?? 0) - (rank[a.phone_status || 'pending'] ?? 0));
      for (const dup of sorted.slice(1)) duplicateIds.add(dup.id);
    }

    // 3) Clasificar y actualizar solo lo que cambió
    let evaluated = 0;
    let changed = 0;
    const events: any[] = [];
    const now = new Date().toISOString();

    for (const c of contacts) {
      evaluated++;
      let status: PhoneStatus;
      let reason: string | null = null;

      if (duplicateIds.has(c.id)) {
        status = 'duplicate';
        reason = 'teléfono duplicado en otro contacto';
      } else {
        const check = isValidPhoneNumber(c.phone_number);
        if (check.valid) {
          status = 'valid_format';
          reason = 'formato correcto, pendiente de confirmación';
        } else {
          status = 'invalid_confirmed';
          reason = check.reason || 'formato inválido';
        }
      }

      // No pisar estados que requieren evidencia externa (confirmado, wrong_number, optout)
      const current = (c.phone_status || 'pending') as PhoneStatus;
      if (
        current === 'valid_confirmed' ||
        current === 'wrong_number' ||
        current === 'excluded_optout'
      ) {
        continue;
      }
      if (current === status && (c as any).phone_status_reason === reason) continue;

      const { error: updErr } = await supabase
        .from('contacts')
        .update({
          phone_status: status,
          phone_status_reason: reason,
          phone_status_source: 'bulk_validation',
          phone_status_updated_at: now,
        })
        .eq('id', c.id);
      if (updErr) {
        console.error('[ContactValidation] Error actualizando contacto', c.id, updErr);
        continue;
      }
      changed++;
      events.push({
        organization_id: organizationId,
        contact_id: c.id,
        phone_number: normalizeContactPhone(c.phone_number) || null,
        status,
        reason,
        source: 'bulk_validation',
        created_at: now,
      });
    }

    // 4) Insertar eventos por lotes
    for (let i = 0; i < events.length; i += 200) {
      const { error: evErr } = await supabase
        .from('contact_phone_events')
        .insert(events.slice(i, i + 200));
      if (evErr) console.error('[ContactValidation] Error insertando eventos:', evErr);
    }

    return { evaluated, changed, duplicates: duplicateIds.size };
  }

  /** Marca manualmente el estado de un contacto (override desde la UI). */
  async setPhoneStatus(
    organizationId: string,
    contactId: string,
    status: PhoneStatus,
    reason?: string | null,
    source = 'manual'
  ) {
    const { data: contact, error: getErr } = await supabase
      .from('contacts')
      .select('id, phone_number')
      .eq('id', contactId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    if (getErr || !contact) return null;

    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('contacts')
      .update({
        phone_status: status,
        phone_status_reason: reason || null,
        phone_status_source: source,
        phone_status_updated_at: now,
      })
      .eq('id', contactId)
      .select('id, phone_status, phone_status_reason')
      .single();
    if (error) throw error;

    await supabase.from('contact_phone_events').insert({
      organization_id: organizationId,
      contact_id: contactId,
      phone_number: normalizeContactPhone(contact.phone_number) || null,
      status,
      reason: reason || null,
      source,
      created_at: now,
    });

    return data;
  }

  /** Registra una respuesta entrante: intención comercial + posible cambio de estado. */
  async recordInboundInteraction(
    organizationId: string,
    contactId: string,
    text: string,
    source = 'inbound_message'
  ) {
    const intent = classifyIntent(text);
    if (!intent) return { intent: null };

    const now = new Date().toISOString();
    const updates: Record<string, any> = {
      commercial_intent: intent,
      commercial_intent_updated_at: now,
    };

    // Efectos colaterales sobre el estado del teléfono
    let phoneEvent: { status: PhoneStatus; reason: string } | null = null;
    if (intent === 'opt_out') {
      updates.phone_status = 'excluded_optout';
      updates.phone_status_reason = 'solicitó no recibir mensajes';
      updates.phone_status_source = source;
      updates.phone_status_updated_at = now;
      phoneEvent = { status: 'excluded_optout', reason: 'solicitó no recibir mensajes' };
    } else if (intent === 'wrong_number') {
      updates.phone_status = 'wrong_number';
      updates.phone_status_reason = 'el número no corresponde al cliente';
      updates.phone_status_source = source;
      updates.phone_status_updated_at = now;
      phoneEvent = { status: 'wrong_number', reason: 'el número no corresponde al cliente' };
    } else {
      // Cualquier respuesta real confirma que el número existe -> valid_confirmed
      // (solo si no está ya excluido)
      const { data: current } = await supabase
        .from('contacts')
        .select('phone_status')
        .eq('id', contactId)
        .maybeSingle();
      const st = (current?.phone_status || 'pending') as PhoneStatus;
      if (st !== 'valid_confirmed' && st !== 'excluded_optout' && st !== 'wrong_number') {
        updates.phone_status = 'valid_confirmed';
        updates.phone_status_reason = `respondió al mensaje (${intent})`;
        updates.phone_status_source = source;
        updates.phone_status_updated_at = now;
        phoneEvent = { status: 'valid_confirmed', reason: `respondió al mensaje (${intent})` };
      }
    }

    await supabase.from('contacts').update(updates).eq('id', contactId);

    if (phoneEvent) {
      const { data: c } = await supabase
        .from('contacts')
        .select('phone_number')
        .eq('id', contactId)
        .maybeSingle();
      await supabase.from('contact_phone_events').insert({
        organization_id: organizationId,
        contact_id: contactId,
        phone_number: normalizeContactPhone(c?.phone_number) || null,
        status: phoneEvent.status,
        reason: phoneEvent.reason,
        source,
        created_at: now,
      });
    }

    return { intent };
  }

  /** Resumen por estado para el dashboard. */
  async getValidationSummary(organizationId: string) {
    const counts = {
      pending: 0,
      valid_format: 0,
      valid_confirmed: 0,
      invalid_confirmed: 0,
      wrong_number: 0,
      duplicate: 0,
      excluded_optout: 0,
    };
    let total = 0;
    let offset = 0;
    let keepFetching = true;
    while (keepFetching) {
      const { data, error } = await supabase
        .from('contacts')
        .select('phone_status')
        .eq('organization_id', organizationId)
        .range(offset, offset + PAGE - 1);
      if (error) throw error;
      if (data && data.length > 0) {
        for (const row of data as any[]) {
          const st = String(row.phone_status || 'pending');
          const record = counts as Record<string, number>;
          record[st] = (record[st] || 0) + 1;
          total++;
        }
        offset += PAGE;
        if (data.length < PAGE) keepFetching = false;
      } else {
        keepFetching = false;
      }
    }
    const evaluated = total - counts.pending;
    const validLike = counts.valid_format + counts.valid_confirmed;
    return {
      ...counts,
      total,
      evaluated,
      validRate: evaluated > 0 ? Math.round((validLike / evaluated) * 1000) / 10 : 0,
    };
  }
}

export const contactValidationService = new ContactValidationService();
