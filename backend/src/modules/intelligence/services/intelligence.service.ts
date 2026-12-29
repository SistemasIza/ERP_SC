import { supabase } from '../../../core/config/supabase';
import {
  CouponRuleError,
  EXCEPTION_ROLES,
  computeSaleFinancials,
  validateCouponGeneration,
  validateCouponRedemption,
  validateCouponTransition,
} from '../domain/coupons';
import { reconcile } from '../domain/reconciliation';
import { computeCommercialSummary } from '../domain/metrics';
import { computeIncrementality, UNAVAILABLE_MESSAGE } from '../domain/incremental';
import { ROLE_CATALOG, hasPermission } from '../domain/rbac';
import {
  AuditEntryInput,
  Coupon,
  CouponStatus,
  MessageStatus,
  ReconciliationFilters,
  SaleRecord,
} from '../domain/types';
import {
  IntelligenceError,
  assertSchema,
  createImportBatch,
  loadIntelligenceData,
  mapMessageStatus,
  normalizeHeaders,
  parseTabularInput,
  pick,
  saveReconciliationRun,
  toIso,
  toNumber,
  writeAuditEntry,
} from './repository';

export interface ActorContext {
  id: string | null;
  email?: string | null;
  role?: string | null;
  organizationId: string;
}

const parseFilters = (query: Record<string, any>): ReconciliationFilters => ({
  from: query.from || undefined,
  to: query.to || undefined,
  sedeId: query.sedeId || undefined,
  campaignId: query.campaignId || undefined,
  status: query.status ? (String(query.status).toLowerCase() as MessageStatus) : undefined,
  provider: query.provider || undefined,
  phone: query.phone || undefined,
  plate: query.plate || undefined,
  messageId: query.messageId || undefined,
});

const audit = async (orgId: string, actor: ActorContext, entry: Omit<AuditEntryInput, 'actorId' | 'actorEmail' | 'actorRole'>) => {
  await writeAuditEntry(orgId, {
    ...entry,
    actorId: actor.id,
    actorEmail: actor.email || null,
    actorRole: actor.role || null,
  });
};

export class IntelligenceService {
  async getBootstrap(orgId: string, actor?: ActorContext) {
    await assertSchema();
    let sedesQuery = supabase.from('sedes').select('id, name').eq('organization_id', orgId).order('name');
    if (actor?.role === 'supervisor_sede') {
      const { data: assigned } = await supabase
        .from('ci_user_sedes').select('sede_id').eq('organization_id', orgId).eq('user_id', actor.id);
      const allowed = (assigned || []).map((r: any) => r.sede_id);
      sedesQuery = sedesQuery.in('id', allowed.length ? allowed : ['00000000-0000-0000-0000-000000000000']);
    }
    const [sedes, campaigns, batches] = await Promise.all([
      sedesQuery,
      supabase.from('campaigns').select('id, name, status, campaign_code, started_at, finished_at').eq('organization_id', orgId).order('created_at', { ascending: false }).limit(200),
      supabase.from('ci_import_batches').select('*').eq('organization_id', orgId).order('imported_at', { ascending: false }).limit(50),
    ]);
    return {
      sedes: sedes.data || [],
      campaigns: campaigns.data || [],
      importBatches: batches.data || [],
      roles: ROLE_CATALOG,
      unavailableMessage: UNAVAILABLE_MESSAGE,
      filters: {
        statuses: ['pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying'],
        couponStatuses: ['generated', 'sent', 'delivered', 'available', 'redeemed', 'expired', 'cancelled'],
      },
    };
  }

  async runReconciliation(params: {
    orgId: string;
    filters: ReconciliationFilters;
    reportedCounts?: { sent: number; delivered: number; failed: number };
    actor: ActorContext;
    persist?: boolean;
  }) {
    await assertSchema();
    const data = await loadIntelligenceData(params.orgId, params.filters);
    const report = reconcile({
      messages: data.messages,
      providerRows: data.providerRows,
      filters: params.filters,
      reportedCounts: params.reportedCounts,
      sedeNames: data.sedeNames,
    });
    let runId: string | null = null;
    if (params.persist !== false) {
      runId = await saveReconciliationRun(params.orgId, report, params.actor.id, {
        reportedCounts: params.reportedCounts || null,
        sources: data.sources,
      });
      await audit(params.orgId, params.actor, {
        operation: 'reconciliation.run',
        entityType: 'ci_reconciliation_runs',
        entityId: runId,
        reason: 'Ejecución de conciliación reproducible',
        relatedRunId: runId,
        newValue: {
          inputChecksumSha256: report.inputChecksumSha256,
          indicators: Object.fromEntries(report.indicators.map((i) => [i.key, i.value])),
          findingsCount: report.findings.length,
        },
        metadata: { filters: params.filters, sources: data.sources },
      });
    }
    return { ...report, runId, sources: data.sources };
  }

  async getRun(orgId: string, runId: string) {
    const [run, findings] = await Promise.all([
      supabase.from('ci_reconciliation_runs').select('*').eq('organization_id', orgId).eq('id', runId).single(),
      supabase.from('ci_reconciliation_findings').select('*').eq('organization_id', orgId).eq('run_id', runId).order('created_at'),
    ]);
    if (run.error || !run.data) throw new IntelligenceError('RUN_NOT_FOUND', 'Corrida de conciliación no encontrada', 404);
    return { ...(run.data as any), findings: findings.data || [] };
  }

  async listRuns(orgId: string, limit = 30) {
    const { data, error } = await supabase
      .from('ci_reconciliation_runs')
      .select('id, created_at, filters, reported_counts, input_checksum_sha256, engine_version, findings_count, is_reconciled, exclusive_partition')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(Math.min(limit, 100));
    if (error) throw new IntelligenceError('DB_ERROR', error.message, 500);
    return data || [];
  }

  /** Reconstruye la conciliación de una corrida y verifica que el checksum coincida. */
  async reproduceRun(orgId: string, runId: string) {
    const run = await this.getRun(orgId, runId);
    const result = await this.runReconciliation({
      orgId,
      filters: (run.filters || {}) as ReconciliationFilters,
      reportedCounts: run.reported_counts && Object.keys(run.reported_counts).length ? run.reported_counts : undefined,
      actor: { id: null, organizationId: orgId },
      persist: false,
    });
    return {
      report: result,
      runId: run.id,
      expectedChecksum: run.input_checksum_sha256,
      actualChecksum: result.inputChecksumSha256,
      checksumMatches: run.input_checksum_sha256 === result.inputChecksumSha256,
      reproducedAt: new Date().toISOString(),
    };
  }

  async getDashboard(orgId: string, filters: ReconciliationFilters) {
    const data = await loadIntelligenceData(orgId, filters);
    const reconciliation = reconcile({ messages: data.messages, providerRows: data.providerRows, filters, sedeNames: data.sedeNames });
    const commercial = computeCommercialSummary({
      reconciliation,
      coupons: data.coupons,
      sales: data.sales,
      campaigns: data.campaigns,
    });
    return {
      generatedAt: reconciliation.generatedAt,
      filters,
      sources: data.sources,
      reconciliation: {
        indicators: reconciliation.indicators,
        formulas: reconciliation.formulas,
        exclusivePartition: reconciliation.exclusivePartition,
        mathematicalCheck: reconciliation.mathematicalCheck,
        findingsCount: reconciliation.findings.length,
        criticalFindings: reconciliation.findings.filter((f) => f.severity === 'critical').length,
        bySede: reconciliation.bySede,
      },
      commercial,
      incrementality: {
        available: false,
        unavailableMessage: UNAVAILABLE_MESSAGE,
        methodology: 'Diferencia en diferencias con grupo de control comparable; se requieren grupos tratado/control y ventas en periodo pre y durante.',
        requirements: [
          'Registro de grupo tratado y grupo de control comparable (POST /api/intelligence/imports/control-group)',
          'Ventas reales en el periodo previo y durante la campaña',
          'Mínimo de observaciones por celda para una estimación verificable',
        ],
      },
    };
  }

  /** Detalle verificable de cada tarjeta/indicador del dashboard ejecutivo. */
  async getMetricDetails(orgId: string, filters: ReconciliationFilters, key: string) {
    const data = await loadIntelligenceData(orgId, filters);
    const report = reconcile({ messages: data.messages, providerRows: data.providerRows, filters, sedeNames: data.sedeNames });
    const summary = computeCommercialSummary({ reconciliation: report, coupons: data.coupons, sales: data.sales, campaigns: data.campaigns });
    const metric = key === 'difference_count'
      ? { key, label: 'Diferencias e inconsistencias', value: report.findings.length, formula: 'COUNT(hallazgos de conciliación y diferencias CRM/proveedor)' }
      : summary.metrics.find((m) => m.key === key);
    if (!metric) throw new IntelligenceError('METRIC_NOT_FOUND', `Indicador desconocido: ${key}`, 404);

    const details: Record<string, unknown> = {};
    if (key === 'difference_count' || key.startsWith('messages')) {
      const bucket = key === 'messages_delivered' ? 'delivered' : key === 'messages_failed' ? 'failed' : null;
      if (key !== 'difference_count') details.messages = bucket ? report.details.filter((d) => d.exclusiveBucket === bucket) : report.details;
      details.findings = report.findings;
      details.bySede = report.bySede;
    } else if (key.startsWith('coupons')) {
      details.coupons = data.coupons;
      details.couponEvents = data.couponEvents;
    } else if (key.startsWith('sales') || ['discounts_granted', 'campaign_total_cost', 'revenue_generated', 'gross_margin',
      'redemption_rate', 'message_to_sale_rate', 'cost_per_redeemed_coupon', 'campaign_roi'].includes(key)) {
      details.sales = data.sales;
      details.coupons = data.coupons;
      details.campaigns = data.campaigns;
    } else if (key === 'clients_contacted') {
      details.uniquePhonesDelivered = Array.from(new Set(report.details.filter((d) => d.exclusiveBucket === 'delivered').map((d) => d.phone)));
    }
    return { metric, details, reconciliationChecksum: report.inputChecksumSha256 };
  }

  // ── Campañas promocionales ──────────────────────────────────────────────────
  async listCampaigns(orgId: string) {
    const data = await loadIntelligenceData(orgId);
    return data.campaigns;
  }

  async upsertPromotionalCampaign(orgId: string, body: any, actor: ActorContext, campaignId?: string) {
    await assertSchema();
    const previous = campaignId
      ? (await supabase.from('ci_promotional_campaigns').select('*').eq('organization_id', orgId).eq('campaign_id', campaignId).maybeSingle()).data
      : null;
    const code = body.campaign_code || body.code;
    if (!body.name && !campaignId) throw new IntelligenceError('VALIDATION', 'El nombre de la campaña es obligatorio');
    if (code) {
      const dup = await supabase.from('campaigns')
        .select('id').eq('organization_id', orgId).eq('campaign_code', code)
        .maybeSingle();
      if (dup.data && dup.data.id !== campaignId) {
        throw new IntelligenceError('DUPLICATE_CAMPAIGN_CODE', `Ya existe una campaña con código "${code}"`, 409);
      }
    }
    let id = campaignId;
    if (!id) {
      const { data, error } = await supabase.from('campaigns').insert({
        organization_id: orgId,
        name: body.name,
        message_template: body.message_template || body.description || body.name,
        campaign_code: code || null,
        announcement_date: body.announcement_date || null,
        start_date: body.start_date || null,
        end_date: body.end_date || null,
        status: 'draft',
        created_by: actor.id,
      }).select('id').single();
      if (error) throw new IntelligenceError('DB_ERROR', error.message, 500);
      id = data.id as string;
    } else {
      const { error } = await supabase.from('campaigns').update({
        ...(body.name ? { name: body.name } : {}),
        ...(code ? { campaign_code: code } : {}),
        ...(body.announcement_date !== undefined ? { announcement_date: body.announcement_date } : {}),
        ...(body.start_date !== undefined ? { start_date: body.start_date } : {}),
        ...(body.end_date !== undefined ? { end_date: body.end_date } : {}),
        updated_at: new Date().toISOString(),
      }).eq('organization_id', orgId).eq('id', id);
      if (error) throw new IntelligenceError('DB_ERROR', error.message, 500);
    }
    const promoPayload = {
      campaign_id: id,
      organization_id: orgId,
      promotion_type: body.promotion_type || 'discount',
      description: body.description || null,
      target_audience: body.target_audience || null,
      commercial_owner_id: body.commercial_owner_id || actor.id,
      budget: body.budget !== undefined ? Number(body.budget) : 0,
      currency: body.currency || 'PEN',
      participating_sede_ids: body.participating_sede_ids || [],
      allow_multiple_redemptions: !!body.allow_multiple_redemptions,
      one_coupon_per_plate: body.one_coupon_per_plate !== false,
      promo_status: body.promo_status || 'planned',
      updated_at: new Date().toISOString(),
    };
    const { error: promoErr } = await supabase.from('ci_promotional_campaigns').upsert(promoPayload, { onConflict: 'campaign_id' });
    if (promoErr) throw new IntelligenceError('DB_ERROR', promoErr.message, 500);

    await audit(orgId, actor, {
      operation: campaignId ? 'campaign.update' : 'campaign.create',
      entityType: 'campaigns',
      entityId: id,
      previousValue: previous,
      newValue: promoPayload,
      reason: body.reason || 'Registro/actualización de campaña promocional',
    });
    return { id, ...promoPayload };
  }

  // ── Cupones ─────────────────────────────────────────────────────────────────
  async listCoupons(orgId: string, filters: { status?: string; sedeId?: string; campaignId?: string; plate?: string; code?: string } = {}) {
    const data = await loadIntelligenceData(orgId);
    return data.coupons.filter((c) =>
      (!filters.status || c.status === filters.status) &&
      (!filters.sedeId || c.sedeId === filters.sedeId) &&
      (!filters.campaignId || c.campaignId === filters.campaignId) &&
      (!filters.plate || String(c.plate || '').toUpperCase() === String(filters.plate).toUpperCase()) &&
      (!filters.code || c.code.toUpperCase().includes(String(filters.code).toUpperCase()))
    );
  }

  async createCoupon(orgId: string, body: any, actor: ActorContext) {
    await assertSchema();
    const { data: existing } = await supabase.from('crm_coupons').select('code, plate, campaign_id, status').eq('organization_id', orgId);
    const promo = body.campaign_id
      ? (await supabase.from('ci_promotional_campaigns').select('*').eq('organization_id', orgId).eq('campaign_id', body.campaign_id).maybeSingle()).data
      : null;
    validateCouponGeneration({
      code: body.code,
      existingCodes: (existing || []).map((c: any) => c.code),
      plate: body.plate || null,
      campaignId: body.campaign_id || null,
      oneCouponPerPlate: promo ? promo.one_coupon_per_plate : true,
      existingCoupons: (existing || []).map((c: any) => ({
        id: c.id, code: c.code, plate: c.plate, campaignId: c.campaign_id, status: c.status,
      })) as Coupon[],
    });
    const status: CouponStatus = body.status || 'generated';
    const { data, error } = await supabase.from('crm_coupons').insert({
      organization_id: orgId,
      code: String(body.code).trim().toUpperCase(),
      contact_id: body.contact_id || null,
      campaign_id: body.campaign_id || null,
      sede_id: body.sede_id || null,
      plate: body.plate || null,
      status: 'issued',
      coupon_status: status,
      discount_type: body.discount_type || null,
      discount_value: body.discount_value !== undefined ? Number(body.discount_value) : null,
      max_redemptions: Number(body.max_redemptions || 1),
      expires_at: body.expires_at || null,
      message_logical_id: body.message_logical_id || null,
      notes: body.notes || null,
    }).select('*').single();
    if (error) {
      if (String(error.message).includes('duplicate') || error.code === '23505') {
        throw new IntelligenceError('DUPLICATE_CODE', 'Ya existe un cupón con ese código', 409);
      }
      throw new IntelligenceError('DB_ERROR', error.message, 500);
    }
    await supabase.from('ci_coupon_events').insert({
      organization_id: orgId,
      coupon_id: data.id,
      event_type: 'generated',
      previous_status: null,
      new_status: status,
      sede_id: body.sede_id || null,
      actor_id: actor.id,
      reason: body.reason || 'Generación de cupón',
    });
    await audit(orgId, actor, {
      operation: 'coupon.create',
      entityType: 'crm_coupons',
      entityId: data.id,
      previousValue: null,
      newValue: data,
      reason: body.reason || 'Generación de cupón único',
    });
    return data;
  }

  async transitionCoupon(orgId: string, couponId: string, body: any, actor: ActorContext) {
    await assertSchema();
    const { data: row, error } = await supabase.from('crm_coupons').select('*').eq('organization_id', orgId).eq('id', couponId).single();
    if (error || !row) throw new IntelligenceError('NOT_FOUND', 'Cupón no encontrado', 404);
    const next = String(body.status || '').toLowerCase() as CouponStatus;
    const current = mapCoupon(row.coupon_status || row.status);
    validateCouponTransition(current, next);
    if (!hasPermission(actor.role, next === 'cancelled' ? 'coupon:void' : 'coupon:create')) {
      throw new IntelligenceError('FORBIDDEN', 'Sin permiso para cambiar el estado del cupón', 403);
    }
    if ((next === 'cancelled' || next === 'expired') && (!body.reason || body.reason.trim().length < 10)) {
      throw new IntelligenceError('REASON_REQUIRED', 'Se requiere una justificación de al menos 10 caracteres', 400);
    }
    const patch: Record<string, unknown> = { coupon_status: next, status: next === 'redeemed' ? 'used' : next === 'expired' ? 'expired' : next === 'cancelled' ? 'cancelled' : 'issued' };
    if (next === 'sent') patch.sent_at = body.sent_at || new Date().toISOString();
    if (next === 'delivered') patch.delivered_at = body.delivered_at || new Date().toISOString();
    const { data: updated, error: updErr } = await supabase.from('crm_coupons').update(patch)
      .eq('organization_id', orgId).eq('id', couponId).select('*').single();
    if (updErr) throw new IntelligenceError('DB_ERROR', updErr.message, 500);
    await supabase.from('ci_coupon_events').insert({
      organization_id: orgId,
      coupon_id: couponId,
      event_type: next,
      previous_status: current,
      new_status: next,
      sede_id: body.sede_id || row.sede_id || null,
      actor_id: actor.id,
      reason: body.reason || `Transición a ${next}`,
    });
    await audit(orgId, actor, {
      operation: next === 'cancelled' ? 'coupon.void' : `coupon.${next}`,
      entityType: 'crm_coupons',
      entityId: couponId,
      previousValue: { status: current },
      newValue: { status: next, ...patch },
      reason: body.reason || `Transición de estado a ${next}`,
      sedeId: body.sede_id || row.sede_id || null,
    });
    return updated;
  }

  async redeemCoupon(orgId: string, couponId: string, body: any, actor: ActorContext) {
    await assertSchema();
    const [couponRes, eventsRes, redemptionsRes] = await Promise.all([
      supabase.from('crm_coupons').select('*').eq('organization_id', orgId).eq('id', couponId).single(),
      supabase.from('ci_coupon_events').select('*').eq('organization_id', orgId).eq('coupon_id', couponId).order('occurred_at'),
      supabase.from('ci_coupon_redemptions').select('*').eq('organization_id', orgId).eq('coupon_id', couponId),
    ]);
    if (couponRes.error || !couponRes.data) throw new IntelligenceError('NOT_FOUND', 'Cupón no encontrado', 404);
    const row = couponRes.data as any;
    const coupon: Coupon = {
      id: row.id,
      code: row.code,
      plate: row.plate || null,
      contactId: row.contact_id || null,
      sedeId: row.sede_id || null,
      campaignId: row.campaign_id || null,
      generatedAt: row.issued_at || row.created_at,
      sentAt: row.sent_at || null,
      deliveredAt: row.delivered_at || null,
      expiresAt: row.expires_at || null,
      status: mapCoupon(row.coupon_status || row.status),
      maxRedemptions: Number(row.max_redemptions || 1),
      redemptionCount: (redemptionsRes.data || []).length,
    };
    const isException = !!body.is_exception;
    if (isException && !EXCEPTION_ROLES.includes(actor.role || '')) {
      throw new IntelligenceError('EXCEPTION_FORBIDDEN', 'No tiene permisos para autorizar excepciones de canje', 403);
    }

    const promo = coupon.campaignId
      ? (await supabase.from('ci_promotional_campaigns').select('*').eq('organization_id', orgId).eq('campaign_id', coupon.campaignId).maybeSingle()).data
      : null;
    const otherPlateCoupons = coupon.plate
      ? ((await supabase.from('crm_coupons').select('*').eq('organization_id', orgId).eq('plate', coupon.plate)).data || [])
          .filter((c: any) => mapCoupon(c.coupon_status || c.status) === 'redeemed')
      : [];

    let saleId: string = body.sale_operation_id || '';
    let saleRecord: SaleRecord;
    let prospectiveFinancials: ReturnType<typeof computeSaleFinancials> | null = null;
    if (saleId) {
      const { data: existingSale, error: saleErr } = await supabase
        .from('sales_operations').select('*').eq('organization_id', orgId).eq('id', saleId).single();
      if (saleErr || !existingSale) throw new IntelligenceError('SALE_NOT_FOUND', 'La venta indicada no existe en esta organización', 404);
      saleRecord = mapSaleRow(existingSale);
    } else {
      if (!body.original_amount && body.original_amount !== 0) {
        throw new IntelligenceError('SALE_REQUIRED', 'Se requiere una venta existente o los datos de una venta verificable', 400);
      }
      prospectiveFinancials = computeSaleFinancials({
        originalAmount: Number(body.original_amount),
        discountAmount: body.discount_amount !== undefined ? Number(body.discount_amount) : Number(body.discount_value || 0),
        finalAmount: body.final_amount !== undefined ? Number(body.final_amount) : undefined,
        discountCost: body.discount_cost !== undefined ? Number(body.discount_cost) : undefined,
        productCost: body.product_cost !== undefined && body.product_cost !== null ? Number(body.product_cost) : null,
      });
      saleRecord = {
        id: 'prospective',
        campaignId: coupon.campaignId,
        couponId,
        contactId: coupon.contactId,
        sedeId: body.sede_id || coupon.sedeId,
        plate: body.plate || coupon.plate,
        performedAt: body.performed_at || new Date().toISOString(),
        paymentStatus: body.payment_status || 'paid',
        source: 'coupon',
        sourceFile: body.sale_id || null,
        sourceBatchId: null,
        originalAmount: prospectiveFinancials.originalAmount,
        discountAmount: prospectiveFinancials.discountAmount,
        finalAmount: prospectiveFinancials.finalAmount,
        discountCost: prospectiveFinancials.discountCost,
        productCost: prospectiveFinancials.productCost,
        grossMargin: prospectiveFinancials.grossMargin,
      };
    }

    // Validar todas las reglas ANTES de escribir venta o canje: evita ventas huérfanas.
    const financials = validateCouponRedemption({
      coupon,
      events: (eventsRes.data || []).map((e: any) => ({
        id: e.id, couponId: e.coupon_id, eventType: e.event_type,
        previousStatus: e.previous_status, newStatus: e.new_status,
        sedeId: e.sede_id, actorId: e.actor_id, reason: e.reason,
        saleOperationId: e.sale_operation_id, occurredAt: e.occurred_at,
      })),
      sale: saleRecord,
      actorId: actor.id || '',
      actorRole: actor.role || '',
      sedeId: body.sede_id || null,
      isException,
      exceptionReason: body.exception_reason || null,
      exceptionAuthorizedBy: body.exception_authorized_by || actor.id,
      oneCouponPerPlate: promo ? promo.one_coupon_per_plate : true,
      allowMultipleRedemptions: promo ? promo.allow_multiple_redemptions : false,
      otherCouponsForPlate: otherPlateCoupons.map((c: any) => ({ ...coupon, id: c.id, status: mapCoupon(c.coupon_status || c.status), campaignId: c.campaign_id })),
    });
    if (prospectiveFinancials) {
      const dedupeKey = body.sale_id || `redeem:${couponId}:${body.performed_at || new Date().toISOString()}`;
      const { data: createdSale, error: saleErr } = await supabase.from('sales_operations').insert({
        organization_id: orgId,
        contact_id: coupon.contactId,
        sede_id: body.sede_id || coupon.sedeId,
        coupon_id: couponId,
        campaign_id: coupon.campaignId,
        plate: body.plate || coupon.plate,
        amount: financials.finalAmount,
        original_amount: financials.originalAmount,
        discount_amount: financials.discountAmount,
        final_amount: financials.finalAmount,
        discount_cost: financials.discountCost,
        product_cost: financials.productCost,
        gross_margin: financials.grossMargin,
        payment_status: body.payment_status || 'paid',
        source: 'coupon',
        source_ref: body.sale_id || null,
        performed_at: body.performed_at || new Date().toISOString(),
        dedupe_key: dedupeKey,
        created_by: actor.id,
      }).select('*').single();
      if (saleErr) throw new IntelligenceError('DB_ERROR', `No se pudo registrar la venta: ${saleErr.message}`, 500);
      saleId = createdSale.id;
      saleRecord = mapSaleRow(createdSale);
    }

    const { error: redemptionErr } = await supabase.from('ci_coupon_redemptions').insert({
      organization_id: orgId,
      coupon_id: couponId,
      sale_operation_id: saleId,
      contact_id: saleRecord.contactId || coupon.contactId,
      plate: saleRecord.plate || coupon.plate,
      sede_id: body.sede_id || saleRecord.sedeId || coupon.sedeId,
      redeemed_by: actor.id,
      redeemed_at: body.performed_at || new Date().toISOString(),
      is_exception: isException,
      exception_authorized_by: isException ? (body.exception_authorized_by || actor.id) : null,
      exception_reason: isException ? body.exception_reason : null,
      original_amount: financials.originalAmount,
      discount_amount: financials.discountAmount,
      final_amount: financials.finalAmount,
      discount_cost: financials.discountCost,
      product_cost: financials.productCost,
      gross_margin: financials.grossMargin,
    });
    if (redemptionErr) throw new IntelligenceError('DB_ERROR', `No se pudo registrar el canje: ${redemptionErr.message}`, 500);

    await supabase.from('ci_coupon_events').insert({
      organization_id: orgId,
      coupon_id: couponId,
      event_type: isException ? 'exception' : 'redeemed',
      previous_status: coupon.status,
      new_status: 'redeemed',
      sede_id: body.sede_id || saleRecord.sedeId || coupon.sedeId,
      actor_id: actor.id,
      reason: isException ? `EXCEPCIÓN AUTORIZADA: ${body.exception_reason}` : (body.reason || 'Canje vinculado a venta verificable'),
      sale_operation_id: saleId,
      metadata: { is_exception: isException, exception_authorized_by: body.exception_authorized_by || actor.id, sale_id: saleId },
    });
    const { error: couponUpdateErr } = await supabase.from('crm_coupons').update({
      status: 'used',
      coupon_status: 'redeemed',
      used_at: body.performed_at || new Date().toISOString(),
      used_by: actor.id,
    }).eq('organization_id', orgId).eq('id', couponId);
    if (couponUpdateErr) throw new IntelligenceError('DB_ERROR', couponUpdateErr.message, 500);

    await audit(orgId, actor, {
      operation: isException ? 'coupon.redeem_exception' : 'coupon.redeem',
      entityType: 'crm_coupons',
      entityId: couponId,
      previousValue: { status: coupon.status, redemptionCount: coupon.redemptionCount },
      newValue: { status: 'redeemed', saleOperationId: saleId, ...financials },
      reason: isException ? `EXCEPCIÓN: ${body.exception_reason}` : (body.reason || 'Canje vinculado a venta verificable'),
      sedeId: body.sede_id || saleRecord.sedeId || coupon.sedeId,
      metadata: { is_exception: isException, exception_authorized_by: body.exception_authorized_by || actor.id },
    });
    return { couponId, saleOperationId: saleId, financials, isException };
  }

  async getCouponTrace(orgId: string, couponId: string) {
    const [couponRes, eventsRes, redemptionsRes, auditRes] = await Promise.all([
      supabase.from('crm_coupons').select('*').eq('organization_id', orgId).eq('id', couponId).single(),
      supabase.from('ci_coupon_events').select('*').eq('organization_id', orgId).eq('coupon_id', couponId).order('occurred_at'),
      supabase.from('ci_coupon_redemptions').select('*, sales_operations(*)').eq('organization_id', orgId).eq('coupon_id', couponId),
      supabase.from('ci_audit_entries').select('*').eq('organization_id', orgId).eq('entity_type', 'crm_coupons').eq('entity_id', couponId).order('occurred_at'),
    ]);
    if (couponRes.error || !couponRes.data) throw new IntelligenceError('NOT_FOUND', 'Cupón no encontrado', 404);
    const coupon = couponRes.data as any;
    let messageTrace: unknown = null;
    if (coupon.message_logical_id) {
      const [logical, attempts, events] = await Promise.all([
        supabase.from('ci_message_logicals').select('*').eq('organization_id', orgId).eq('id', coupon.message_logical_id).maybeSingle(),
        supabase.from('ci_message_attempts').select('*').eq('organization_id', orgId).eq('logical_id', coupon.message_logical_id),
        supabase.from('ci_message_events').select('*').eq('organization_id', orgId).eq('logical_id', coupon.message_logical_id).order('occurred_at'),
      ]);
      messageTrace = { logical: logical.data, attempts: attempts.data || [], events: events.data || [] };
    }
    return {
      coupon: couponRes.data,
      couponEvents: eventsRes.data || [],
      redemptions: redemptionsRes.data || [],
      audit: auditRes.data || [],
      messageTrace,
    };
  }

  // ── Importaciones explícitas con origen trazable ────────────────────────────
  async importProviderReport(params: { orgId: string; input: any; actor: ActorContext }) {
    await assertSchema();
    const parsed = parseTabularInput(params.input);
    const rows = normalizeHeaders(parsed.rows);
    if (!rows.length) throw new IntelligenceError('EMPTY_FILE', 'El archivo no contiene filas', 400);
    const sourceName = params.input.fileName || 'provider_report';
    const batchId = await createImportBatch({
      organizationId: params.orgId,
      kind: 'provider_report',
      sourceName,
      sourceFormat: parsed.format,
      sourceSystem: params.input.provider || null,
      rowCount: rows.length,
      rawContent: Buffer.from(parsed.checksum, 'utf8'),
      importedBy: params.actor.id,
      metadata: { checksum_sha256: parsed.checksum },
    });
    const mapped = rows.map((r) => ({
      organization_id: params.orgId,
      source_batch_id: batchId,
      provider: String(pick(r, ['provider', 'proveedor']) || params.input.provider || 'whatsapp_cloud'),
      provider_message_id: pick(r, ['provider_message_id', 'wamid', 'id_proveedor', 'message_id']),
      logical_key: pick(r, ['logical_key', 'id_mensaje', 'clave_logica']),
      phone: pick(r, ['phone', 'telefono', 'celular', 'numero']),
      campaign_id: pick(r, ['campaign_id', 'campana', 'id_campana']),
      sede_id: pick(r, ['sede_id', 'sede']),
      reported_status: mapMessageStatus(pick(r, ['reported_status', 'estado', 'status'])),
      reported_at: toIso(pick(r, ['reported_at', 'fecha', 'timestamp', 'fecha_evento'])) || new Date().toISOString(),
      delivered_at: toIso(pick(r, ['delivered_at', 'fecha_entrega'])),
      failure_reason: pick(r, ['failure_reason', 'motivo', 'error', 'error_code']),
      raw_row: r,
    }));
    for (let i = 0; i < mapped.length; i += 200) {
      const { error } = await supabase.from('ci_provider_message_reports').insert(mapped.slice(i, i + 200));
      if (error) throw new IntelligenceError('DB_ERROR', `No se pudo importar el informe del proveedor: ${error.message}`, 500);
    }
    await audit(params.orgId, params.actor, {
      operation: 'import.provider_report',
      entityType: 'ci_import_batches',
      entityId: batchId,
      newValue: { sourceName, rowCount: rows.length, checksumSha256: parsed.checksum },
      reason: 'Importación explícita de informe de proveedor',
    });
    return { batchId, rowCount: rows.length, checksumSha256: parsed.checksum, format: parsed.format };
  }

  async importSales(params: { orgId: string; input: any; actor: ActorContext }) {
    await assertSchema();
    const parsed = parseTabularInput(params.input);
    const rows = normalizeHeaders(parsed.rows);
    if (!rows.length) throw new IntelligenceError('EMPTY_FILE', 'El archivo no contiene filas', 400);
    const [sedes, coupons, contacts] = await Promise.all([
      supabase.from('sedes').select('id, name').eq('organization_id', params.orgId),
      supabase.from('crm_coupons').select('id, code, contact_id, sede_id, campaign_id, plate').eq('organization_id', params.orgId),
      supabase.from('contacts').select('id, phone_number').eq('organization_id', params.orgId).limit(20000),
    ]);
    const sedeByName = new Map<string, string>();
    (sedes.data || []).forEach((s: any) => sedeByName.set(String(s.name).trim().toLowerCase(), s.id));
    const couponByCode = new Map<string, any>();
    (coupons.data || []).forEach((c: any) => couponByCode.set(String(c.code).trim().toUpperCase(), c));
    const contactByPhone = new Map<string, string>();
    (contacts.data || []).forEach((c: any) => {
      const p = String(c.phone_number || '').replace(/\D/g, '');
      if (p) contactByPhone.set(p, c.id);
    });

    const sourceName = params.input.fileName || 'sales_import';
    const batchId = await createImportBatch({
      organizationId: params.orgId,
      kind: 'sales',
      sourceName,
      sourceFormat: parsed.format,
      sourceSystem: params.input.sourceSystem || 'csv_excel_import',
      rowCount: rows.length,
      rawContent: Buffer.from(parsed.checksum, 'utf8'),
      importedBy: params.actor.id,
      metadata: { checksum_sha256: parsed.checksum },
    });

    let imported = 0;
    let duplicates = 0;
    const errors: Array<{ row: number; reason: string }> = [];
    const payloads: any[] = [];

    rows.forEach((r, idx) => {
      try {
        const couponCode = pick(r, ['cupon', 'cupon_codigo', 'coupon', 'coupon_code']);
        const coupon = couponCode ? couponByCode.get(String(couponCode).trim().toUpperCase()) : null;
        if (couponCode && !coupon) throw new Error(`Cupón "${couponCode}" no existe en esta organización`);
        const phoneRaw = String(pick(r, ['telefono', 'phone', 'celular']) || '').replace(/\D/g, '');
        const contactId = coupon?.contact_id || contactByPhone.get(phoneRaw) || null;
        const sedeRaw = pick(r, ['sede_id', 'sede']);
        const sedeId = sedeByName.get(String(sedeRaw || '').trim().toLowerCase()) ||
          (params.orgId && String(sedeRaw || '').includes('-') ? sedeRaw : null) || coupon?.sede_id || null;
        const original = toNumber(pick(r, ['importe_original', 'monto_original', 'original_amount', 'monto', 'amount']));
        const discount = toNumber(pick(r, ['descuento', 'discount_amount', 'descuento_monto'])) ?? 0;
        const final = toNumber(pick(r, ['importe_final', 'monto_final', 'final_amount', 'total']));
        const discountCost = toNumber(pick(r, ['costo_descuento', 'discount_cost']));
        const productCost = toNumber(pick(r, ['costo_producto', 'product_cost', 'costo']));
        const margin = toNumber(pick(r, ['margen_bruto', 'gross_margin', 'margen']));
        const saleId = pick(r, ['id_venta', 'sale_id', 'venta_id', 'comprobante', 'id']);
        const dedupeKey = saleId ? `import:${String(saleId).trim()}` : null;
        const performedAt = toIso(pick(r, ['fecha', 'fecha_venta', 'performed_at'])) || new Date().toISOString();
        const financials = computeSaleFinancials({
          originalAmount: original ?? 0,
          discountAmount: discount,
          finalAmount: final ?? undefined,
          discountCost: discountCost ?? undefined,
          productCost: productCost ?? undefined,
        });
        payloads.push({
          organization_id: params.orgId,
          contact_id: contactId,
          sede_id: sedeId,
          coupon_id: coupon?.id || null,
          campaign_id: pick(r, ['campaign_id', 'campana']) || coupon?.campaign_id || null,
          plate: pick(r, ['placa', 'plate']) || coupon?.plate || null,
          amount: financials.finalAmount,
          original_amount: financials.originalAmount,
          discount_amount: financials.discountAmount,
          final_amount: financials.finalAmount,
          discount_cost: financials.discountCost,
          product_cost: financials.productCost,
          gross_margin: margin ?? financials.grossMargin,
          payment_status: String(pick(r, ['estado', 'payment_status']) || 'paid').toLowerCase(),
          source: coupon ? 'coupon' : 'import',
          source_ref: saleId ? String(saleId) : null,
          source_batch_id: batchId,
          performed_at: performedAt,
          dedupe_key: dedupeKey,
          notes: `Importado desde ${sourceName} (fila ${idx + 2})`,
          created_by: params.actor.id,
          _row: idx + 2,
        });
      } catch (err: any) {
        errors.push({ row: idx + 2, reason: err instanceof CouponRuleError ? err.message : err.message });
      }
    });

    for (const payload of payloads) {
      const clean = { ...payload };
      delete clean._row;
      const { error } = await supabase.from('sales_operations').upsert(clean, { onConflict: 'organization_id,dedupe_key', ignoreDuplicates: true });
      if (error) {
        if (String(error.message).includes('dedupe_key')) {
          duplicates++;
        } else {
          errors.push({ row: payload._row, reason: error.message });
        }
      } else {
        imported++;
      }
    }
    await audit(params.orgId, params.actor, {
      operation: 'import.sales',
      entityType: 'ci_import_batches',
      entityId: batchId,
      newValue: { sourceName, imported, duplicates, errorCount: errors.length, checksumSha256: parsed.checksum },
      reason: 'Importación explícita de ventas desde CSV/Excel con identificación de fuente',
    });
    return { batchId, sourceName, checksumSha256: parsed.checksum, totalRows: rows.length, imported, duplicates, errors };
  }

  async importControlGroup(params: { orgId: string; input: any; actor: ActorContext }) {
    await assertSchema();
    const parsed = parseTabularInput(params.input);
    const rows = normalizeHeaders(parsed.rows);
    const campaignId = params.input.campaignId;
    if (!campaignId) throw new IntelligenceError('CAMPAIGN_REQUIRED', 'Se requiere campaignId para el grupo de control', 400);
    if (!rows.length) throw new IntelligenceError('EMPTY_FILE', 'El archivo no contiene filas', 400);
    const sourceName = params.input.fileName || 'control_group';
    const batchId = await createImportBatch({
      organizationId: params.orgId,
      kind: 'control_group',
      sourceName,
      sourceFormat: parsed.format,
      rowCount: rows.length,
      rawContent: Buffer.from(parsed.checksum, 'utf8'),
      importedBy: params.actor.id,
      metadata: { campaignId, checksum_sha256: parsed.checksum },
    });
    const { data: contacts } = await supabase.from('contacts').select('id, phone_number, sede_id').eq('organization_id', params.orgId).limit(20000);
    const contactByPhone = new Map<string, any>();
    (contacts || []).forEach((c: any) => {
      const p = String(c.phone_number || '').replace(/\D/g, '');
      if (p) contactByPhone.set(p, c);
    });
    const payloads = rows.map((r) => {
      const rawPhone = String(pick(r, ['telefono', 'phone', 'celular']) || '').replace(/\D/g, '');
      const phone = rawPhone.length === 9 && !rawPhone.startsWith('51') ? `51${rawPhone}` : rawPhone;
      const group = String(pick(r, ['grupo', 'group', 'tipo']) || '').toLowerCase();
      if (!['treated', 'control'].includes(group)) throw new IntelligenceError('INVALID_GROUP', `Grupo inválido en archivo: ${group}`, 400);
      const contact = contactByPhone.get(phone);
      return {
        organization_id: params.orgId,
        campaign_id: campaignId,
        contact_id: contact?.id || null,
        phone,
        sede_id: pick(r, ['sede_id']) || contact?.sede_id || null,
        group_type: group,
        source_batch_id: batchId,
        matched_criteria: { matched_by: contact ? 'contacts.phone_number' : 'phone_unmatched' },
      };
    });
    for (let i = 0; i < payloads.length; i += 200) {
      const { error } = await supabase.from('ci_control_group_members').upsert(payloads.slice(i, i + 200), {
        onConflict: 'organization_id,campaign_id,phone,group_type',
        ignoreDuplicates: true,
      });
      if (error) throw new IntelligenceError('DB_ERROR', error.message, 500);
    }
    await audit(params.orgId, params.actor, {
      operation: 'import.control_group',
      entityType: 'ci_import_batches',
      entityId: batchId,
      newValue: { sourceName, campaignId, rowCount: rows.length, checksumSha256: parsed.checksum },
      reason: 'Importación explícita de grupos tratado y control',
    });
    return { batchId, rowCount: rows.length, unmatchedPhones: payloads.filter((p) => !p.contact_id).length };
  }

  async getIncrementality(params: {
    orgId: string;
    campaignId: string;
    preStart: string;
    preEnd: string;
    duringStart: string;
    duringEnd: string;
    actor: ActorContext;
    persist?: boolean;
  }) {
    await assertSchema();
    const [groupRes, salesRes] = await Promise.all([
      supabase.from('ci_control_group_members').select('*').eq('organization_id', params.orgId).eq('campaign_id', params.campaignId),
      supabase.from('sales_operations').select('*').eq('organization_id', params.orgId).gte('performed_at', params.preStart).lte('performed_at', params.duringEnd),
    ]);
    const members = groupRes.data || [];
    const treated = members.filter((m: any) => m.group_type === 'treated').map((m: any) => m.contact_id).filter(Boolean) as string[];
    const control = members.filter((m: any) => m.group_type === 'control').map((m: any) => m.contact_id).filter(Boolean) as string[];
    const result = computeIncrementality({
      treatedPhones: treated,
      controlPhones: control,
      sales: (salesRes.data || []).map(mapSaleRow),
      preStart: params.preStart,
      preEnd: params.preEnd,
      duringStart: params.duringStart,
      duringEnd: params.duringEnd,
    });
    if (params.persist !== false) {
      await supabase.from('ci_incrementality_runs').insert({
        organization_id: params.orgId,
        campaign_id: params.campaignId,
        pre_start: params.preStart,
        pre_end: params.preEnd,
        during_start: params.duringStart,
        during_end: params.duringEnd,
        available: result.available,
        unavailable_reason: result.unavailableMessage || null,
        methodology: result.methodology,
        sample_sizes: result.sampleSizes,
        result: result.metrics || {},
        limitations: result.limitations,
        computed_by: params.actor.id,
      });
      await audit(params.orgId, params.actor, {
        operation: 'incrementality.compute',
        entityType: 'campaigns',
        entityId: params.campaignId,
        newValue: { available: result.available, sampleSizes: result.sampleSizes, didEstimate: result.metrics?.didEstimate ?? null },
        reason: 'Cálculo de incrementalidad con grupo de control',
      });
    }
    return { campaignId: params.campaignId, ...result };
  }

  async listAudit(orgId: string, filters: { entityType?: string; entityId?: string; operation?: string; limit?: number } = {}) {
    let q = supabase.from('ci_audit_entries').select('*').eq('organization_id', orgId).order('occurred_at', { ascending: false }).limit(Math.min(filters.limit || 100, 500));
    if (filters.entityType) q = q.eq('entity_type', filters.entityType);
    if (filters.entityId) q = q.eq('entity_id', filters.entityId);
    if (filters.operation) q = q.eq('operation', filters.operation);
    const { data, error } = await q;
    if (error) throw new IntelligenceError('DB_ERROR', error.message, 500);
    return data || [];
  }

  async manualAdjustment(orgId: string, body: any, actor: ActorContext) {
    if (!hasPermission(actor.role, 'manual_adjustment')) {
      throw new IntelligenceError('FORBIDDEN', 'Sin permiso para ajustes manuales', 403);
    }
    if (!body.reason || String(body.reason).trim().length < 10) {
      throw new IntelligenceError('REASON_REQUIRED', 'Los ajustes manuales requieren una justificación de al menos 10 caracteres', 400);
    }
    if (!body.entity_type || !body.entity_id || !body.operation) {
      throw new IntelligenceError('VALIDATION', 'Se requieren operation, entity_type y entity_id', 400);
    }
    await audit(orgId, actor, {
      operation: `manual_adjustment.${body.operation}`,
      entityType: String(body.entity_type),
      entityId: String(body.entity_id),
      previousValue: body.previous_value ?? null,
      newValue: body.new_value ?? null,
      reason: String(body.reason),
      sedeId: body.sede_id || null,
      metadata: { manual: true },
    });
    return { recorded: true };
  }
}

const mapCoupon = (raw: unknown): CouponStatus => {
  const v = String(raw || 'generated').toLowerCase();
  if (['generated', 'sent', 'delivered', 'available', 'redeemed', 'expired', 'cancelled'].includes(v)) return v as CouponStatus;
  if (v === 'issued') return 'generated';
  if (v === 'used') return 'redeemed';
  return 'generated';
};

const mapSaleRow = (s: any): SaleRecord => ({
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
  sourceFile: s.source_ref || null,
  sourceBatchId: s.source_batch_id || null,
});

export const intelligenceService = new IntelligenceService();
