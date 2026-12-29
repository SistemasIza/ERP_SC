import { randomBytes } from 'crypto';
import { supabase } from '../../core/config/supabase';

/**
 * Servicio de los Tableros ITV:
 *  1. Números válidos (se descartan los números fake).
 *  2. Clientes que interactúan (responden al mensaje recibido, excluyendo a
 *     quienes dicen que no son la persona de contacto).
 *  3. Clientes que pasan su ITV (alimentado por el counter o el cupón del CRM).
 */

// Frases típicas con las que un contacto indica que no es la persona buscada.
const NOT_CONTACT_PATTERNS: RegExp[] = [
  /\bno\s+soy\s+(la\s+)?persona\b/i,
  /\bno\s+soy\s+(el|la)\s+(cliente|titular|propietario|contacto)\b/i,
  /\bno\s+(es|ser)\s+(el|la)\s+(persona|cliente|titular|contacto)\b/i,
  /\bpersona\s+(incorrecta|equivocada)\b/i,
  /\b(número|numero)\s+(equivocado|incorrecto)\b/i,
  /\bme\s+equivoqu[eé]\b/i,
  /\bse\s+equivocaron\b/i,
  /\bno\s+conozco\s+(a\s+)?(ese|esta|la)\s+(persona|nombre)\b/i,
  /\bwrong\s+number\b/i,
  /\bnot\s+the\s+(right\s+)?person\b/i,
];

const ITV_TABLE = 'itv_validations';
const PUBLIC_LINKS_TABLE = 'itv_public_links';

/** Normaliza un teléfono a solo dígitos. */
export const normalizePhone = (raw: unknown): string => String(raw ?? '').replace(/\D/g, '');

/**
 * Valida números peruanos reales (9 dígitos de móvil que empiezan en 9,
 * opcionalmente con código de país 51). Descarta secuencias y dígitos
 * repetidos típicos de números fake de prueba.
 */
export function isValidPhoneNumber(raw: unknown): { valid: boolean; reason?: string } {
  const digits = normalizePhone(raw);
  if (!digits) return { valid: false, reason: 'sin dígitos' };

  let local = digits;
  if (digits.length === 11 && digits.startsWith('51')) local = digits.slice(2);
  else if (digits.length === 9 && digits.startsWith('51')) local = digits.slice(2);

  if (!/^9\d{8}$/.test(local)) {
    return { valid: false, reason: 'formato inválido' };
  }
  if (/^(\d)\1+$/.test(local)) {
    return { valid: false, reason: 'dígitos repetidos' };
  }
  if (/^123456789$/.test(local) || /^987654321$/.test(local)) {
    return { valid: false, reason: 'secuencia de prueba' };
  }
  return { valid: true };
}

/** Detecta respuestas que indican que no es la persona de contacto. */
export function isNotContactReply(raw: unknown): boolean {
  const text = String(raw ?? '').toLowerCase();
  if (!text.trim()) return false;
  return NOT_CONTACT_PATTERNS.some((pattern) => pattern.test(text));
}

const phoneKeys = (raw: unknown): string[] => {
  const digits = normalizePhone(raw);
  if (!digits) return [];
  const keys = new Set<string>([digits]);
  if (digits.length === 9) keys.add('51' + digits);
  else if (digits.startsWith('51') && digits.length > 9) keys.add(digits.slice(2));
  if (digits.length > 9) keys.add(digits.slice(-9));
  return Array.from(keys);
};

class ITVService {
  /** Obtiene los 3 tableros (contadores reales, sin datos ficticios). */
  async getMetrics(organizationId: string, sedeId?: string | null) {
    let query = supabase
      .from(ITV_TABLE)
      .select('is_valid_number, has_interacted, interaction_excluded, itv_status')
      .eq('organization_id', organizationId);

    if (sedeId) query = query.eq('sede_id', sedeId);

    const { data, error } = await query;

    if (error) {
      console.error('[ITV] Error al obtener métricas:', error);
      throw error;
    }

    const rows = data || [];
    return {
      validNumbers: rows.filter((r: any) => r.is_valid_number === true).length,
      interactingCustomers: rows.filter(
        (r: any) => r.is_valid_number === true && r.has_interacted === true && r.interaction_excluded !== true
      ).length,
      customersWithITV: rows.filter(
        (r: any) => r.is_valid_number === true && r.itv_status === 'passed'
      ).length,
      excludedContacts: rows.filter((r: any) => r.interaction_excluded === true).length,
      pendingITV: rows.filter((r: any) => r.itv_status === 'pending').length,
      failedITV: rows.filter((r: any) => r.itv_status === 'failed').length,
    };
  }

  /** Listado de registros ITV (tableros) con filtros opcionales. */
  async getRecords(
    organizationId: string,
    filters: { board?: string; search?: string; sedeId?: string; limit?: number; offset?: number } = {}
  ) {
    const limit = Math.min(Math.max(parseInt(String(filters.limit ?? 200), 10) || 200, 1), 1000);
    const offset = Math.max(parseInt(String(filters.offset ?? 0), 10) || 0, 0);

    let query = supabase
      .from(ITV_TABLE)
      .select('*', { count: 'exact' })
      .eq('organization_id', organizationId)
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters.board === 'valid') query = query.eq('is_valid_number', true);
    if (filters.board === 'interactions') {
      query = query.eq('is_valid_number', true).eq('has_interacted', true).eq('interaction_excluded', false);
    }
    if (filters.board === 'itv') query = query.eq('is_valid_number', true).eq('itv_status', 'passed');
    if (filters.sedeId) query = query.eq('sede_id', filters.sedeId);

    if (filters.search) {
      const term = `%${String(filters.search).replace(/[%,]/g, '').trim()}%`;
      query = query.or(`phone_number.ilike.${term},profile_name.ilike.${term},itv_coupon_code.ilike.${term}`);
    }

    const { data, error, count } = await query;
    if (error) {
      console.error('[ITV] Error al listar registros:', error);
      throw error;
    }
    return { records: data || [], total: count || 0 };
  }

  /**
   * Sincroniza los tableros con datos REALES de la base de datos:
   * contactos, conversaciones y mensajes entrantes. Solo almacena números
   * válidos; los números fake se descartan (nunca se guardan).
   */
  async syncFromDatabase(organizationId: string) {
    const { data: contacts, error: contactsError } = await supabase
      .from('contacts')
      .select('id, phone_number, profile_name, sede_id')
      .eq('organization_id', organizationId)
      .limit(5000);

    if (contactsError) {
      console.error('[ITV] Error al leer contactos:', contactsError);
      throw contactsError;
    }

    const { data: conversations, error: convError } = await supabase
      .from('conversations')
      .select('id, contact_id')
      .eq('organization_id', organizationId)
      .limit(10000);

    if (convError) console.warn('[ITV] Error al leer conversaciones:', convError);

    const convByContact = new Map<string, string>();
    (conversations || []).forEach((conv: any) => {
      if (conv.contact_id && !convByContact.has(conv.contact_id)) {
        convByContact.set(conv.contact_id, conv.id);
      }
    });

    const convIds = Array.from(convByContact.values());
    const inboundByConv = new Map<string, string[]>();
    for (let i = 0; i < convIds.length; i += 400) {
      const { data: messages } = await supabase
        .from('messages')
        .select('conversation_id, content, created_at')
        .eq('organization_id', organizationId)
        .eq('direction', 'inbound')
        .in('conversation_id', convIds.slice(i, i + 400))
        .order('created_at', { ascending: true })
        .limit(20000);

      (messages || []).forEach((msg: any) => {
        const list = inboundByConv.get(msg.conversation_id) || [];
        list.push(msg.content || '');
        inboundByConv.set(msg.conversation_id, list);
      });
    }

    const { data: existing } = await supabase
      .from(ITV_TABLE)
      .select('id, phone_number, sede_id, itv_status, itv_source, itv_coupon_code, itv_validated_at, itv_validated_by, itv_origin_answer')
      .eq('organization_id', organizationId);

    const existingByPhone = new Map<string, any>();
    (existing || []).forEach((row: any) => {
      phoneKeys(row.phone_number).forEach((key) => {
        if (!existingByPhone.has(key)) existingByPhone.set(key, row);
      });
    });

    const upserts: any[] = [];
    let skippedFake = 0;

    for (const contact of contacts || []) {
      const validation = isValidPhoneNumber(contact.phone_number);
      if (!validation.valid) {
        skippedFake += 1; // Los números fake NO se almacenan en los tableros
        continue;
      }

      const phone = normalizePhone(contact.phone_number);
      const replies = inboundByConv.get(convByContact.get(contact.id) || '') || [];
      const exclusionReply = replies.find(isNotContactReply);
      const realReply = replies.find((text) => text.trim() && !isNotContactReply(text));
      const previous = existingByPhone.get(phone);

      upserts.push({
        id: previous?.id || undefined,
        organization_id: organizationId,
        contact_id: contact.id,
        phone_number: phone,
        sede_id: contact.sede_id || previous?.sede_id || null,
        profile_name: contact.profile_name || null,
        is_valid_number: true,
        number_invalid_reason: null,
        has_interacted: Boolean(realReply),
        interaction_excluded: Boolean(exclusionReply) && !realReply,
        interaction_excluded_reason: exclusionReply ? 'No es la persona de contacto' : null,
        interacted_at: realReply ? new Date().toISOString() : previous?.interacted_at || null,
        // El estado ITV lo conserva el counter / cupón; la sincronización no lo inventa.
        itv_status: previous?.itv_status || 'pending',
        itv_source: previous?.itv_source || null,
        itv_coupon_code: previous?.itv_coupon_code || null,
        itv_origin_answer: previous?.itv_origin_answer || null,
        itv_validated_at: previous?.itv_validated_at || null,
        itv_validated_by: previous?.itv_validated_by || null,
        updated_at: new Date().toISOString(),
      });
    }

    if (upserts.length > 0) {
      const { error } = await supabase.from(ITV_TABLE).upsert(upserts, {
        onConflict: 'organization_id,phone_number',
      });
      if (error) {
        console.error('[ITV] Error al sincronizar:', error);
        throw error;
      }
    }

    return { synced: upserts.length, skippedFake };
  }

  /** Alta/manual: el counter registra o actualiza un cliente (cupón / cómo se enteró). */
  async upsertRecord(organizationId: string, payload: any, userId?: string | null) {
    const validation = isValidPhoneNumber(payload.phone_number);
    const phone = normalizePhone(payload.phone_number);

    if (!phone) throw new Error('El número de teléfono es obligatorio');

    const record: any = {
      organization_id: organizationId,
      phone_number: phone,
      profile_name: payload.profile_name || null,
      is_valid_number: validation.valid,
      number_invalid_reason: validation.reason || null,
      has_interacted: Boolean(payload.has_interacted),
      interaction_excluded: Boolean(payload.interaction_excluded),
      interaction_excluded_reason: payload.interaction_excluded_reason || null,
      itv_status: ['pending', 'passed', 'failed'].includes(payload.itv_status) ? payload.itv_status : 'pending',
      itv_source: ['counter', 'coupon', 'flow', 'manual'].includes(payload.itv_source) ? payload.itv_source : 'manual',
      itv_coupon_code: payload.itv_coupon_code || null,
      itv_origin_answer: payload.itv_origin_answer || null,
      updated_at: new Date().toISOString(),
    };

    // sede_id solo se envía si viene en el payload (así un upsert no pisa
    // la sede ya asignada cuando el counter no la especifica).
    if (payload.sede_id !== undefined) record.sede_id = payload.sede_id || null;

    if (record.itv_status !== 'pending') {
      record.itv_validated_at = new Date().toISOString();
      record.itv_validated_by = userId || null;
    }

    const { data, error } = await supabase
      .from(ITV_TABLE)
      .upsert(record, { onConflict: 'organization_id,phone_number' })
      .select()
      .single();

    if (error) {
      console.error('[ITV] Error al guardar registro:', error);
      throw error;
    }
    return data;
  }

  /** Actualización parcial (marcar ITV, corregir número, etc.). */
  async updateRecord(organizationId: string, id: string, updates: any, userId?: string | null) {
    const allowed = [
      'profile_name', 'is_valid_number', 'has_interacted', 'interaction_excluded',
      'interaction_excluded_reason', 'itv_status', 'itv_source', 'itv_coupon_code',
      'itv_origin_answer', 'sede_id',
    ];
    const clean: any = { updated_at: new Date().toISOString() };
    allowed.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(updates, key)) clean[key] = updates[key];
    });

    if (clean.itv_status && clean.itv_status !== 'pending') {
      clean.itv_validated_at = new Date().toISOString();
      clean.itv_validated_by = userId || null;
    }

    const { data, error } = await supabase
      .from(ITV_TABLE)
      .update(clean)
      .eq('id', id)
      .eq('organization_id', organizationId)
      .select()
      .single();

    if (error) {
      console.error('[ITV] Error al actualizar registro:', error);
      throw error;
    }
    return data;
  }

  async deleteRecord(organizationId: string, id: string) {
    const { error } = await supabase
      .from(ITV_TABLE)
      .delete()
      .eq('id', id)
      .eq('organization_id', organizationId);
    if (error) throw error;
    return { success: true };
  }

  /** Crea/obtiene el enlace público (token) de una organización. */
  async ensurePublicLink(organizationId: string, name?: string) {
    const { data: existing } = await supabase
      .from(PUBLIC_LINKS_TABLE)
      .select('*')
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (existing) return existing;

    const token = randomBytes(18).toString('hex');
    const { data, error } = await supabase
      .from(PUBLIC_LINKS_TABLE)
      .insert({ organization_id: organizationId, token, name: name || 'Validación CITV' })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async getPublicLink(organizationId: string) {
    const { data } = await supabase
      .from(PUBLIC_LINKS_TABLE)
      .select('*')
      .eq('organization_id', organizationId)
      .maybeSingle();
    return data || null;
  }

  async setPublicLinkActive(organizationId: string, isActive: boolean) {
    const { data } = await supabase
      .from(PUBLIC_LINKS_TABLE)
      .update({ is_active: isActive })
      .eq('organization_id', organizationId)
      .select()
      .single();
    return data || null;
  }

  /** Listado público: solo clientes válidos, teléfono enmascarado. */
  async getPublicRecords(token: string, phone?: string) {
    const { data: link, error: linkError } = await supabase
      .from(PUBLIC_LINKS_TABLE)
      .select('organization_id, name, is_active')
      .eq('token', token)
      .maybeSingle();

    if (linkError) throw linkError;
    if (!link || !link.is_active) return null;

    let query = supabase
      .from(ITV_TABLE)
      .select('profile_name, phone_number, itv_status, itv_validated_at')
      .eq('organization_id', link.organization_id)
      .eq('is_valid_number', true)
      .order('itv_validated_at', { ascending: false })
      .limit(1000);

    if (phone) {
      const keys = phoneKeys(phone);
      if (keys.length === 0) return { name: link.name, records: [] };
      query = query.in('phone_number', keys);
    }

    const { data, error } = await query;
    if (error) throw error;

    const records = (data || []).map((row: any) => ({
      profile_name: row.profile_name || 'Cliente',
      phone: `${row.phone_number.slice(0, 3)}••••${row.phone_number.slice(-3)}`,
      itv_status: row.itv_status,
      itv_validated_at: row.itv_validated_at,
      passed: row.itv_status === 'passed',
    }));

    return { name: link.name, records };
  }
}

export const itvService = new ITVService();
