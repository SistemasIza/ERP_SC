import express from 'express';
import { authenticateToken } from '../../core/middleware/auth';
import { tenantMiddleware } from '../../shared/middleware/tenant.middleware';
import { salesService } from './sales.service';
import { parseExcelBase64 } from '../reminders/reminders.service';

const router = express.Router();

router.use(authenticateToken);
router.use(tenantMiddleware.use.bind(tenantMiddleware));

const orgId = (req: any): string | null => req.organizationId || req.tenantId || null;

// GET /api/commercial/summary - Dashboard comercial (3 indicadores)
router.get('/summary', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await salesService.getCommercialSummary(organizationId, {
      sedeId: req.query.sedeId || undefined,
      from: req.query.from || undefined,
      to: req.query.to || undefined,
    }));
  } catch (err: any) {
    console.error('[Commercial] summary error:', err);
    res.status(500).json({ error: 'No se pudo obtener el resumen comercial' });
  }
});

// ─── Operaciones / ventas ────────────────────────────────────────────────────

// GET /api/commercial/operations
router.get('/operations', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await salesService.listOperations(organizationId, {
      sedeId: req.query.sedeId || undefined,
      from: req.query.from || undefined,
      to: req.query.to || undefined,
      contactId: req.query.contactId || undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
    }));
  } catch (err: any) {
    console.error('[Commercial] list operations error:', err);
    res.status(500).json({ error: 'No se pudieron cargar las operaciones' });
  }
});

// POST /api/commercial/operations - Registrar operación manual (counter)
router.post('/operations', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const result = await salesService.registerOperation(organizationId, req.body || {}, (req as any).userId || null);
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err: any) {
    console.error('[Commercial] create operation error:', err);
    res.status(500).json({ error: err?.message || 'No se pudo registrar la operación' });
  }
});

// DELETE /api/commercial/operations/:id
router.delete('/operations/:id', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await salesService.deleteOperation(organizationId, req.params.id));
  } catch (err: any) {
    console.error('[Commercial] delete operation error:', err);
    res.status(500).json({ error: 'No se pudo eliminar la operación' });
  }
});

// POST /api/commercial/operations/import-excel - Importar operaciones desde Excel
router.post('/operations/import-excel', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });

    const { base64Data } = req.body || {};
    if (!base64Data) return res.status(400).json({ error: 'Se requiere base64Data' });

    const parsed = parseExcelBase64(base64Data);
    const result = await salesService.importOperations(organizationId, parsed.rows, (req as any).userId || null);
    res.json({ ...result, parsedRows: parsed.total });
  } catch (err: any) {
    console.error('[Commercial] import error:', err);
    res.status(500).json({ error: 'No se pudo importar las operaciones' });
  }
});

// ─── Cupones ─────────────────────────────────────────────────────────────────

// GET /api/commercial/coupons
router.get('/coupons', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await salesService.listCoupons(organizationId, {
      status: req.query.status || undefined,
      sedeId: req.query.sedeId || undefined,
      search: req.query.search || undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
    }));
  } catch (err: any) {
    console.error('[Commercial] list coupons error:', err);
    res.status(500).json({ error: 'No se pudieron cargar los cupones' });
  }
});

// POST /api/commercial/coupons - Crear cupón individual
router.post('/coupons', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const coupon = await salesService.createCoupon(organizationId, req.body || {}, (req as any).userId || null);
    res.status(201).json(coupon);
  } catch (err: any) {
    console.error('[Commercial] create coupon error:', err);
    res.status(500).json({ error: err?.message || 'No se pudo crear el cupón' });
  }
});

// POST /api/commercial/coupons/generate - Generar cupones en lote
router.post('/coupons/generate', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const { count, sede_id, campaign_id, prefix } = req.body || {};
    res.json(await salesService.generateCoupons(organizationId, { count, sede_id, campaign_id, prefix }));
  } catch (err: any) {
    console.error('[Commercial] generate coupons error:', err);
    res.status(500).json({ error: 'No se pudieron generar los cupones' });
  }
});

// PUT /api/commercial/coupons/:id
router.put('/coupons/:id', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await salesService.updateCoupon(organizationId, req.params.id, req.body || {}));
  } catch (err: any) {
    console.error('[Commercial] update coupon error:', err);
    res.status(500).json({ error: 'No se pudo actualizar el cupón' });
  }
});

export default router;
