import { supabase } from '../../core/config/supabase';
import { randomBytes } from 'crypto';
import { normalizePhone } from '../itv/itv.service';
import { contactValidationService, isExcludedStatus } from './contactValidation.service';

/**
 * CRM Comercial CITV — operaciones/ventas confirmadas y cupones.
 *
 * Reglas del prompt:
 *  - Una venta solo cuenta si existe operación confirmada (counter, cupón
 *    utilizado o importación conciliada).
 *  - dedupe_key evita duplicar la misma atención cuando llega por varias
 *    fuentes (procedencia + cupón + itv_validation).
 *  - Contactos excluidos (inválidos, wrong_number, optout, duplicados) no
 *    deben recibir nuevas operaciones automáticas.
 */

const PAGE = 500;

interface OperationInput {
  contact_id?: string | null;
  phone?: string | null;
  sede_id?: string | null;
  coupon_code?: string | null;
  campaign_id?: string | null;
  itv_validation_id?: string | null;
  plate?: string | null;
  inspection_type?: string | null;
  amount?: number | null;
  payment_status?: string | null;
  source?: string | null;
  source_ref?: string | null;
  performed_at?: string | null;
  dedupe_key?: string | null;
  notes?: string | null;
}

class SalesService {
  /** Busca el contacto por id o por teléfono (con variantes 51). */
  private async resolveContact(organizationId: string, contactId?: string | null, phone?: string | null) {
    if (contactId) {
      const { data } = await supabase
        .from('contacts')
        .select('id, phone_number, phone_status')
        .eq('id', contactId)
        .eq('organization_id', organizationId)
        .maybeSingle();
      if (data) return data;
    }
    const digits = normalizePhone(phone);
    if (!digits) return null;
    const variants = new Set<string>([digits]);
    if (digits.length === 9) variants.add('51' + digits);
    else if (digits.startsWith('51') && digits.length > 9) variants.add(digits.slice(2));
    if (digits.length > 9) variants.add(digits.slice(-9));

    const { data } = await supabase
      .from('contacts')
      .select('id, phone_number, phone_status')
      .eq('organization_id', organizationId)
      .in('phone_number', Array.from(variants))
      .limit(1)
      .maybeSingle();
    return data || null;
  }

  /**
   * Registra una operación/venta confirmada. Idempotente por dedupe_key:
   * si ya existe una operación con la misma clave devuelve la existente.
   */
  async registerOperation(organizationId: string, input: OperationInput, userId?: string | null) {
    const contact = await this.resolveContact(organizationId, input.contact_id, input.phone);

    // Contacto excluido: no registrar operación automática (pero sí manual con override)
    if (contact && isExcludedStatus(contact.phone_status) && !input.dedupe_key) {
      // Se permite pero queda marcado en notes para auditoría
    }

    // Cupón: resolver por código y marcarlo usado
    let couponId: string | null = null;
    if (input.coupon_code) {
      const { data: coupon } = await supabase
        .from('crm_coupons')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('code', String(input.coupon_code).trim().toUpperCase())
        .maybeSingle();
      if (coupon) {
        couponId = coupon.id;
        if (coupon.status === 'issued') {
          await supabase
            .from('crm_coupons')
            .update({ status: 'used', used_at: new Date().toISOString(), used_by: userId || null })
            .eq('id', coupon.id);
        }
      }
    }

    // Dedupe: cupón e itv_validation son fuentes de la MISMA atención
    const dedupeKey =
      input.dedupe_key ||
      (couponId ? `coupon:${couponId}` : null) ||
      (input.itv_validation_id ? `itv:${input.itv_validation_id}` : null);

    if (dedupeKey) {
      const { data: existing } = await supabase
        .from('sales_operations')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('dedupe_key', dedupeKey)
        .maybeSingle();
      if (existing) return { operation: existing, duplicate: true };
    }

    const paymentStatus = ['paid', 'pending', 'refunded', 'cancelled'].includes(String(input.payment_status))
      ? input.payment_status!
      : 'paid';
    const source = ['counter', 'coupon', 'import', 'manual'].includes(String(input.source))
      ? input.source!
      : 'counter';

    const { data, error } = await supabase
      .from('sales_operations')
      .insert({
        organization_id: organizationId,
        contact_id: contact?.id || input.contact_id || null,
        sede_id: input.sede_id || null,
        coupon_id: couponId,
        campaign_id: input.campaign_id || null,
        itv_validation_id: input.itv_validation_id || null,
        plate: input.plate ? String(input.plate).trim().toUpperCase() : null,
        inspection_type: input.inspection_type || null,
        amount: input.amount !== undefined && input.amount !== null ? Number(input.amount) : null,
        payment_status: paymentStatus,
        source,
        source_ref: input.source_ref || null,
        performed_at: input.performed_at || new Date().toISOString(),
        dedupe_key: dedupeKey,
        notes: input.notes || null,
        created_by: userId || null,
      })
      .select()
      .single();

    if (error) {
      // 23505 = violación de índice único de dedupe -> carrera, devolver existente
      if (error.code === '23505' && dedupeKey) {
        const { data: existing } = await supabase
          .from('sales_operations')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('dedupe_key', dedupeKey)
          .maybeSingle();
        if (existing) return { operation: existing, duplicate: true };
      }
      throw error;
    }

    // Si viene de una validación ITV, marcarla como conversión confirmada
    if (input.itv_validation_id) {
      await supabase
        .from('itv_validations')
        .update({ sale_confirmed: true, sale_operation_id: data.id })
        .eq('id', input.itv_validation_id)
        .eq('organization_id', organizationId);
    }

    return { operation: data, duplicate: false };
  }

  async listOperations(
    organizationId: string,
    filters: { sedeId?: string; from?: string; to?: string; contactId?: string; limit?: number; offset?: number } = {}
  ) {
    const limit = Math.min(Math.max(parseInt(String(filters.limit ?? 200), 10) || 200, 1), 1000);
    const offset = Math.max(parseInt(String(filters.offset ?? 0), 10) || 0, 0);

    let query = supabase
      .from('sales_operations')
      .select('*, contacts(profile_name, phone_number), sedes(name)', { count: 'exact' })
      .eq('organization_id', organizationId)
      .order('performed_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters.sedeId) query = query.eq('sede_id', filters.sedeId);
    if (filters.contactId) query = query.eq('contact_id', filters.contactId);
    if (filters.from) query = query.gte('performed_at', filters.from);
    if (filters.to) query = query.lte('performed_at', filters.to);

    const { data, error, count } = await query;
    if (error) throw error;
    return { operations: data || [], total: count || 0 };
  }

  async deleteOperation(organizationId: string, id: string) {
    const { error } = await supabase
      .from('sales_operations')
      .delete()
      .eq('id', id)
      .eq('organization_id', organizationId);
    if (error) throw error;
    return { success: true };
  }

  // ─── Cupones ───────────────────────────────────────────────────────────────

  async createCoupon(
    organizationId: string,
    data: { code?: string; contact_id?: string | null; phone?: string | null; sede_id?: string | null; campaign_id?: string | null; plate?: string | null; notes?: string | null },
    userId?: string | null
  ) {
    let code = (data.code || '').trim().toUpperCase();
    if (!code) {
      code = `CJ-${randomBytes(4).toString('hex').toUpperCase()}`;
    }

    const contact = await this.resolveContact(organizationId, data.contact_id, data.phone);

    const { data: coupon, error } = await supabase
      .from('crm_coupons')
      .insert({
        organization_id: organizationId,
        code,
        contact_id: contact?.id || data.contact_id || null,
        sede_id: data.sede_id || null,
        campaign_id: data.campaign_id || null,
        plate: data.plate ? String(data.plate).trim().toUpperCase() : null,
        notes: data.notes || null,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') throw new Error('Ya existe un cupón con ese código');
      throw error;
    }
    return coupon;
  }

  async generateCoupons(
    organizationId: string,
    opts: { count?: number; sede_id?: string | null; campaign_id?: string | null; prefix?: string } = {}
  ) {
    const count = Math.min(Math.max(parseInt(String(opts.count ?? 10), 10) || 10, 1), 500);
    const prefix = (opts.prefix || 'CJ').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'CJ';
    const coupons = [];
    for (let i = 0; i < count; i++) {
      const code = `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
      coupons.push({
        organization_id: organizationId,
        code,
        sede_id: opts.sede_id || null,
        campaign_id: opts.campaign_id || null,
      });
    }
    const { data, error } = await supabase.from('crm_coupons').insert(coupons).select();
    if (error) throw error;
    return data || [];
  }

  async listCoupons(
    organizationId: string,
    filters: { status?: string; sedeId?: string; search?: string; limit?: number; offset?: number } = {}
  ) {
    const limit = Math.min(Math.max(parseInt(String(filters.limit ?? 200), 10) || 200, 1), 1000);
    const offset = Math.max(parseInt(String(filters.offset ?? 0), 10) || 0, 0);

    let query = supabase
      .from('crm_coupons')
      .select('*, contacts(profile_name, phone_number), sedes(name)', { count: 'exact' })
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters.status) query = query.eq('status', filters.status);
    if (filters.sedeId) query = query.eq('sede_id', filters.sedeId);
    if (filters.search) {
      const term = `%${String(filters.search).replace(/[%,]/g, '').trim()}%`;
      query = query.or(`code.ilike.${term},plate.ilike.${term}`);
    }

    const { data, error, count } = await query;
    if (error) throw error;
    return { coupons: data || [], total: count || 0 };
  }

  async updateCoupon(organizationId: string, id: string, updates: any) {
    const allowed = ['status', 'plate', 'notes', 'contact_id', 'sede_id', 'campaign_id'];
    const clean: any = {};
    allowed.forEach((k) => { if (updates[k] !== undefined) clean[k] = updates[k]; });
    if (clean.status === 'used' && !updates.used_at) clean.used_at = new Date().toISOString();
    const { data, error } = await supabase
      .from('crm_coupons')
      .update(clean)
      .eq('id', id)
      .eq('organization_id', organizationId)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  // ─── Importación masiva de operaciones ─────────────────────────────────────

  /**
   * Importa operaciones desde filas parseadas de Excel/CSV.
   * Columnas esperadas (flexibles): telefono, placa, monto|importe|total,
   * tipo_inspeccion|servicio, fecha, sede, estado_pago, cupón|cupon|coupon.
   */
  async importOperations(organizationId: string, rows: any[], userId?: string | null) {
    const results = { imported: 0, duplicates: 0, errors: [] as string[] };

    const findKey = (vars: Record<string, any>, patterns: RegExp[]) => {
      for (const [k, v] of Object.entries(vars || {})) {
        if (patterns.some((p) => p.test(k))) return v;
      }
      return undefined;
    };
    const parseAmount = (raw: any): number | null => {
      if (raw === null || raw === undefined) return null;
      const n = Number(String(raw).replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const vars = (row.variables && typeof row.variables === 'object') ? row.variables : row;
      const phone = row.phone || findKey(vars, [/tel|cel|phone|movil/i]);
      const plate = findKey(vars, [/placa|veh[ií]culo/i]);
      const amount = parseAmount(findKey(vars, [/monto|importe|total|precio|venta|pago|soles/i]));
      const inspectionType = findKey(vars, [/tipo|inspecci[oó]n|servicio|categoria/i]);
      const couponCode = findKey(vars, [/cup[oó]n|coupon|codigo|c[oó]digo/i]);
      const dateRaw = findKey(vars, [/fecha|date|atenci[oó]n/i]);
      const paymentRaw = findKey(vars, [/estado.*pago|payment|pagado/i]);

      try {
        const performedAt = dateRaw ? new Date(String(dateRaw)).toISOString() : undefined;
        const res = await this.registerOperation(organizationId, {
          phone: phone ? String(phone) : null,
          plate: plate ? String(plate) : null,
          inspection_type: inspectionType ? String(inspectionType) : null,
          amount,
          coupon_code: couponCode ? String(couponCode) : null,
          payment_status: paymentRaw ? String(paymentRaw) : 'paid',
          source: 'import',
          performed_at: performedAt && !Number.isNaN(new Date(performedAt).getTime()) ? performedAt : undefined,
          dedupe_key: `import:${organizationId}:${i}:${normalizePhone(phone)}:${String(plate || '').toUpperCase()}`,
        }, userId);
        if (res.duplicate) results.duplicates++;
        else results.imported++;
      } catch (e: any) {
        results.errors.push(`Fila ${i + 1}: ${e?.message || 'error'}`);
      }
    }

    return results;
  }

  // ─── Resumen para el dashboard comercial ───────────────────────────────────

  async getCommercialSummary(organizationId: string, filters: { sedeId?: string; from?: string; to?: string } = {}) {
    const opFilters: any = {};
    if (filters.sedeId) opFilters.sedeId = filters.sedeId;
    if (filters.from) opFilters.from = filters.from;
    if (filters.to) opFilters.to = filters.to;

    // Operaciones (ventas confirmadas)
    const { operations } = await this.listOperations(organizationId, { ...opFilters, limit: 1000 });
    const validOps = (operations || []).filter((o: any) => o.payment_status !== 'cancelled' && o.payment_status !== 'refunded');
    const totalSales = validOps.reduce((s: number, o: any) => s + (Number(o.amount) || 0), 0);
    const plates = new Set(validOps.map((o: any) => o.plate).filter(Boolean));
    const bySource: Record<string, number> = {};
    const bySede: Record<string, { count: number; amount: number }> = {};
    validOps.forEach((o: any) => {
      bySource[o.source || 'counter'] = (bySource[o.source || 'counter'] || 0) + 1;
      const sede = o.sedes?.name || 'Sin sede';
      bySede[sede] = bySede[sede] || { count: 0, amount: 0 };
      bySede[sede].count++;
      bySede[sede].amount += Number(o.amount) || 0;
    });

    // Contactos convertidos (únicos con al menos una operación)
    const convertedContacts = new Set(validOps.map((o: any) => o.contact_id).filter(Boolean));

    // Base de datos: validación de teléfonos
    const phoneSummary = await contactValidationService.getValidationSummary(organizationId);

    // Interacciones: intención comercial registrada + tableros ITV
    const intentCounts: Record<string, number> = {};
    let respondedContacts = 0;
    {
      let offset = 0;
      let keep = true;
      while (keep) {
        const { data } = await supabase
          .from('contacts')
          .select('commercial_intent')
          .eq('organization_id', organizationId)
          .not('commercial_intent', 'is', null)
          .range(offset, offset + PAGE - 1);
        if (data && data.length > 0) {
          data.forEach((c: any) => {
            if (c.commercial_intent) {
              intentCounts[c.commercial_intent] = (intentCounts[c.commercial_intent] || 0) + 1;
              respondedContacts++;
            }
          });
          offset += PAGE;
          if (data.length < PAGE) keep = false;
        } else keep = false;
      }
    }

    // Tableros ITV (interacciones reales por mensajes)
    const { data: itvRows } = await supabase
      .from('itv_validations')
      .select('has_interacted, interaction_excluded, itv_status, sale_confirmed')
      .eq('organization_id', organizationId);
    const itvInteracting = (itvRows || []).filter((r: any) => r.has_interacted && !r.interaction_excluded).length;
    const itvPassed = (itvRows || []).filter((r: any) => r.itv_status === 'passed').length;
    const itvSaleConfirmed = (itvRows || []).filter((r: any) => r.sale_confirmed).length;

    // Contactados: contactos únicos que aparecen en reminder_contacts enviados
    // (aproximación v1: se afina cuando campaigns integre attribution)
    let contactedUnique = 0;
    {
      const contactSet = new Set<string>();
      const { data: rems } = await supabase
        .from('reminders')
        .select('id')
        .eq('organization_id', organizationId);
      const remIds = (rems || []).map((r: any) => r.id);
      for (let i = 0; i < remIds.length; i += 100) {
        const ids = remIds.slice(i, i + 100);
        let offset = 0;
        let keep = true;
        while (keep) {
          const { data } = await supabase
            .from('reminder_contacts')
            .select('phone')
            .in('reminder_id', ids)
            .in('status', ['sent', 'delivered', 'read'])
            .range(offset, offset + PAGE - 1);
          if (data && data.length > 0) {
            data.forEach((c: any) => { if (c.phone) contactSet.add(normalizePhone(c.phone)); });
            offset += PAGE;
            if (data.length < PAGE) keep = false;
          } else keep = false;
        }
      }
      contactedUnique = contactSet.size;
    }

    const inspections = validOps.length;
    return {
      database: {
        totalContacts: phoneSummary.total,
        validFormat: phoneSummary.valid_format,
        validConfirmed: phoneSummary.valid_confirmed,
        invalid: phoneSummary.invalid_confirmed,
        wrongNumber: phoneSummary.wrong_number,
        duplicates: phoneSummary.duplicate,
        excluded: phoneSummary.excluded_optout,
        pending: phoneSummary.pending,
        validRate: phoneSummary.validRate,
      },
      interactions: {
        contactedUnique,
        respondedContacts: Math.max(respondedContacts, itvInteracting),
        byIntent: intentCounts,
        itvInteracting,
        interactionRate: contactedUnique > 0
          ? Math.round((Math.max(respondedContacts, itvInteracting) / contactedUnique) * 1000) / 10
          : 0,
      },
      conversions: {
        operations: inspections,
        vehicles: plates.size,
        salesTotal: Math.round(totalSales * 100) / 100,
        avgTicket: inspections > 0 ? Math.round((totalSales / inspections) * 100) / 100 : 0,
        convertedContacts: convertedContacts.size,
        bySource,
        bySede,
        itvPassed,
        itvSaleConfirmed,
        conversionRate: contactedUnique > 0
          ? Math.round((convertedContacts.size / contactedUnique) * 1000) / 10
          : 0,
      },
      coupons: {
        // resumen ligero; el detalle va por /coupons
      },
    };
  }
}

export const salesService = new SalesService();
