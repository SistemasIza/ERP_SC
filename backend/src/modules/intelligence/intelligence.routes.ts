import express, { Response } from 'express';
import { supabase } from '../../core/config/supabase';
import { authenticateToken } from '../../core/middleware/auth';
import { tenantMiddleware } from '../../core/middleware/tenant';
import { CouponRuleError } from './domain/coupons';
import { assertSedeScope, requirePermission } from './domain/rbac';
import { ExportSection, buildReconciliationCsv, buildReconciliationWorkbook, getCsvBundle } from './domain/export';
import { IntelligenceError } from './services/repository';
import { ActorContext, intelligenceService } from './services/intelligence.service';

const router = express.Router();

router.use(authenticateToken);
router.use(tenantMiddleware);

const actorOf = (req: any): ActorContext => ({
  id: req.user?.id || null,
  email: req.user?.email || null,
  role: req.user?.role || null,
  organizationId: req.organizationId,
});

const orgOf = (req: any): string => req.organizationId as string;

const checkSedeScope = async (req: any, res: Response): Promise<boolean> => {
  if (req.user?.role !== 'supervisor_sede') return true;
  const sedeId = String(req.query.sedeId || req.body?.filters?.sedeId || req.body?.sede_id || '');
  if (!sedeId) {
    res.status(403).json({ error: 'Forbidden', message: 'Supervisor de sede debe indicar una sede asignada' });
    return false;
  }
  const { data } = await supabase
    .from('ci_user_sedes')
    .select('sede_id')
    .eq('organization_id', orgOf(req))
    .eq('user_id', req.user.id);
  const allowedSedeIds = (data || []).map((row: any) => row.sede_id);
  if (!assertSedeScope(req.user.role, allowedSedeIds, sedeId)) {
    res.status(403).json({ error: 'Forbidden', message: 'Supervisor de sede solo puede operar sobre sus sedes asignadas' });
    return false;
  }
  return true;
};

const handle = (fn: (req: any, res: Response) => Promise<any>) =>
  async (req: any, res: Response) => {
    try {
      await fn(req, res);
    } catch (err: any) {
      if (err instanceof IntelligenceError) {
        return res.status(err.httpStatus).json({ error: err.code, message: err.message });
      }
      if (err instanceof CouponRuleError) {
        const status = ['DUPLICATE_CODE', 'PLATE_ALREADY_HAS_COUPON', 'DUPLICATE_REDEMPTION', 'PLATE_ALREADY_REDEEMED'].includes(err.code)
          ? 409
          : err.code === 'EXCEPTION_FORBIDDEN' ? 403 : 400;
        return res.status(status).json({ error: err.code, message: err.message });
      }
      console.error('[Intelligence]', err);
      return res.status(500).json({ error: 'Internal Server Error', message: err?.message || 'Error inesperado' });
    }
  };

router.get('/bootstrap', requirePermission('dashboard:view'), handle(async (req, res) => {
  res.json(await intelligenceService.getBootstrap(orgOf(req), actorOf(req)));
}));

router.get('/filters', requirePermission('dashboard:view'), handle(async (req, res) => {
  res.json(await intelligenceService.getBootstrap(orgOf(req), actorOf(req)));
}));

// ── Motor de conciliación ─────────────────────────────────────────────────────
router.post('/reconciliation/run', requirePermission('reconciliation:run'), handle(async (req, res) => {
  if (!await checkSedeScope(req, res)) return;
  const filters = req.body?.filters || {};
  const reportedCounts = req.body?.reportedCounts || undefined;
  const result = await intelligenceService.runReconciliation({
    orgId: orgOf(req),
    filters,
    reportedCounts,
    actor: actorOf(req),
    persist: req.body?.persist !== false,
  });
  res.setHeader('X-Input-Checksum', result.inputChecksumSha256);
  res.json(result);
}));

router.get('/reconciliation/runs', requirePermission('reconciliation:view'), handle(async (req, res) => {
  res.json(await intelligenceService.listRuns(orgOf(req), Number(req.query.limit) || 30));
}));

router.get('/reconciliation/runs/:id', requirePermission('reconciliation:view'), handle(async (req, res) => {
  res.json(await intelligenceService.getRun(orgOf(req), req.params.id));
}));

router.get('/reconciliation/runs/:id/reproduce', requirePermission('reconciliation:view'), handle(async (req, res) => {
  const reproduced = await intelligenceService.reproduceRun(orgOf(req), req.params.id);
  res.setHeader('X-Input-Checksum', reproduced.actualChecksum);
  res.json(reproduced);
}));

const exportReconciliation = async (req: any, res: Response, format: 'xlsx' | 'csv') => {
  if (!await checkSedeScope(req, res)) return;
  const orgId = orgOf(req);
  let report: any;
  if (req.query.runId) {
    const reproduced = await intelligenceService.reproduceRun(orgId, String(req.query.runId));
    if (!reproduced.checksumMatches) {
      return res.status(409).json({
        error: 'CHECKSUM_MISMATCH',
        message: 'Los datos actuales difieren de la corrida original; no se exporta una versión distinta sin ejecutar una nueva conciliación',
        expectedChecksum: reproduced.expectedChecksum,
        actualChecksum: reproduced.actualChecksum,
      });
    }
    report = reproduced.report;
  } else {
    const result = await intelligenceService.runReconciliation({
      orgId,
      filters: {
        from: req.query.from || undefined,
        to: req.query.to || undefined,
        sedeId: req.query.sedeId || undefined,
        campaignId: req.query.campaignId || undefined,
        status: req.query.status || undefined,
        provider: req.query.provider || undefined,
        phone: req.query.phone || undefined,
        plate: req.query.plate || undefined,
        messageId: req.query.messageId || undefined,
      },
      actor: actorOf(req),
      persist: false,
    });
    report = result;
  }
  res.setHeader('X-Input-Checksum', report.inputChecksumSha256);
  res.setHeader('X-Engine-Version', report.engineVersion);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="conciliacion_${stamp}.xlsx"`);
    return res.send(buildReconciliationWorkbook(report));
  }
  const sections = Object.keys(getCsvBundle(report)) as ExportSection[];
  const section = String(req.query.section || 'detalle') as ExportSection;
  if (!sections.includes(section)) {
    return res.status(400).json({ error: 'INVALID_SECTION', sections });
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="conciliacion_${section}_${stamp}.csv"`);
  return res.send(buildReconciliationCsv(report, section));
};

router.get('/reconciliation/export/xlsx', requirePermission('reconciliation:export'), handle(async (req, res) => {
  await exportReconciliation(req, res, 'xlsx');
}));

router.get('/reconciliation/export/csv', requirePermission('reconciliation:export'), handle(async (req, res) => {
  await exportReconciliation(req, res, 'csv');
}));

// ── Dashboards ────────────────────────────────────────────────────────────────
router.get('/dashboard', requirePermission('dashboard:view'), handle(async (req, res) => {
  if (!await checkSedeScope(req, res)) return;
  const filters = {
    from: req.query.from || undefined,
    to: req.query.to || undefined,
    sedeId: req.query.sedeId || undefined,
    campaignId: req.query.campaignId || undefined,
  };
  res.json(await intelligenceService.getDashboard(orgOf(req), filters));
}));

router.get('/dashboard/executive', requirePermission('dashboard:view'), handle(async (req, res) => {
  if (!await checkSedeScope(req, res)) return;
  const filters = {
    from: req.query.from || undefined,
    to: req.query.to || undefined,
    sedeId: req.query.sedeId || undefined,
  };
  const data = await intelligenceService.getDashboard(orgOf(req), filters);
  res.json({
    ...data,
    executiveCards: {
      totalMessages: data.commercial.metrics.find((m) => m.key === 'messages_sent')?.value ?? 0,
      deliveryRate: data.commercial.metrics.find((m) => m.key === 'delivery_rate'),
      failureRate: data.commercial.metrics.find((m) => m.key === 'failure_rate'),
      pendingInconsistencies: data.reconciliation.findingsCount,
      couponsRedeemed: data.commercial.metrics.find((m) => m.key === 'coupons_redeemed')?.value ?? 0,
      reconciledSales: data.commercial.metrics.find((m) => m.key === 'sales_associated')?.value ?? 0,
      campaignCost: data.commercial.metrics.find((m) => m.key === 'campaign_total_cost'),
      grossMargin: data.commercial.metrics.find((m) => m.key === 'gross_margin'),
    },
    tableBySede: data.commercial.bySede,
    drilldownBase: '/api/intelligence/dashboard/metric',
  });
}));

router.get('/dashboard/metric/:key/details', requirePermission('dashboard:view'), handle(async (req, res) => {
  res.json(await intelligenceService.getMetricDetails(orgOf(req), {
    from: req.query.from || undefined,
    to: req.query.to || undefined,
    sedeId: req.query.sedeId || undefined,
    campaignId: req.query.campaignId || undefined,
  }, req.params.key));
}));

// ── Campañas ───────────────────────────────────────────────────────────────────
router.get('/campaigns', requirePermission('campaign:view'), handle(async (req, res) => {
  res.json(await intelligenceService.listCampaigns(orgOf(req)));
}));

router.post('/campaigns', requirePermission('campaign:manage'), handle(async (req, res) => {
  const created = await intelligenceService.upsertPromotionalCampaign(orgOf(req), req.body || {}, actorOf(req));
  res.status(201).json(created);
}));

router.put('/campaigns/:id', requirePermission('campaign:manage'), handle(async (req, res) => {
  res.json(await intelligenceService.upsertPromotionalCampaign(orgOf(req), req.body || {}, actorOf(req), req.params.id));
}));

// ── Cupones ────────────────────────────────────────────────────────────────────
router.get('/coupons', requirePermission('coupon:view'), handle(async (req, res) => {
  if (!await checkSedeScope(req, res)) return;
  res.json(await intelligenceService.listCoupons(orgOf(req), {
    status: req.query.status || undefined,
    sedeId: req.query.sedeId || undefined,
    campaignId: req.query.campaignId || undefined,
    plate: req.query.plate || undefined,
    code: req.query.code || undefined,
  }));
}));

router.post('/coupons', requirePermission('coupon:create'), handle(async (req, res) => {
  const created = await intelligenceService.createCoupon(orgOf(req), req.body || {}, actorOf(req));
  res.status(201).json(created);
}));

router.post('/coupons/:id/transition', requirePermission('coupon:create'), handle(async (req, res) => {
  res.json(await intelligenceService.transitionCoupon(orgOf(req), req.params.id, req.body || {}, actorOf(req)));
}));

router.post('/coupons/:id/redeem', requirePermission('coupon:redeem'), handle(async (req, res) => {
  if (!await checkSedeScope(req, res)) return;
  res.json(await intelligenceService.redeemCoupon(orgOf(req), req.params.id, req.body || {}, actorOf(req)));
}));

router.get('/coupons/:id/trace', requirePermission('coupon:view'), handle(async (req, res) => {
  res.json(await intelligenceService.getCouponTrace(orgOf(req), req.params.id));
}));

// ── Importaciones trazables ────────────────────────────────────────────────────
router.post('/imports/provider-report', requirePermission('sales:import'), handle(async (req, res) => {
  const result = await intelligenceService.importProviderReport({ orgId: orgOf(req), input: req.body || {}, actor: actorOf(req) });
  res.status(201).json(result);
}));

router.post('/imports/sales', requirePermission('sales:import'), handle(async (req, res) => {
  const result = await intelligenceService.importSales({ orgId: orgOf(req), input: req.body || {}, actor: actorOf(req) });
  res.status(201).json(result);
}));

router.post('/imports/control-group', requirePermission('sales:import'), handle(async (req, res) => {
  const result = await intelligenceService.importControlGroup({ orgId: orgOf(req), input: req.body || {}, actor: actorOf(req) });
  res.status(201).json(result);
}));

// ── Incrementalidad ────────────────────────────────────────────────────────────
router.get('/incrementality', requirePermission('incrementality:view'), handle(async (req, res) => {
  const { campaignId, preStart, preEnd, duringStart, duringEnd } = req.query as Record<string, string>;
  if (!campaignId || !preStart || !preEnd || !duringStart || !duringEnd) {
    return res.status(400).json({ error: 'VALIDATION', message: 'Se requieren campaignId, preStart, preEnd, duringStart y duringEnd' });
  }
  res.json(await intelligenceService.getIncrementality({
    orgId: orgOf(req), campaignId, preStart, preEnd, duringStart, duringEnd, actor: actorOf(req),
    persist: false,
  }));
}));

// ── Auditoría ──────────────────────────────────────────────────────────────────
router.get('/audit', requirePermission('audit:view'), handle(async (req, res) => {
  res.json(await intelligenceService.listAudit(orgOf(req), {
    entityType: req.query.entityType || undefined,
    entityId: req.query.entityId || undefined,
    operation: req.query.operation || undefined,
    limit: Number(req.query.limit) || 100,
  }));
}));

router.post('/audit/manual-adjustment', requirePermission('manual_adjustment'), handle(async (req, res) => {
  const result = await intelligenceService.manualAdjustment(orgOf(req), req.body || {}, actorOf(req));
  res.status(201).json(result);
}));

export default router;
