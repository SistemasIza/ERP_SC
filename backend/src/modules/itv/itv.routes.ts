import express from 'express';
import { itvService } from './itv.service';
import { authenticateToken } from '../../core/middleware/auth';
import { tenantMiddleware } from '../../shared/middleware/tenant.middleware';

const router = express.Router();

router.use(authenticateToken);
router.use(tenantMiddleware.use.bind(tenantMiddleware));

const orgId = (req: any): string | null => req.organizationId || req.tenantId || null;
const userId = (req: any): string | null => req.user?.id || req.userId || null;

/**
 * GET /api/itv/dashboard
 * Contadores reales de los 3 tableros.
 */
router.get('/dashboard', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await itvService.getMetrics(organizationId, (req.query.sedeId as string) || null));
  } catch (err: any) {
    console.error('[ITV] Error en /dashboard:', err);
    res.status(500).json({ error: 'No se pudieron obtener los tableros CITV' });
  }
});

/**
 * GET /api/itv/records?board=valid|interactions|itv&search=&limit=&offset=
 * Listado de los tableros.
 */
router.get('/records', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await itvService.getRecords(organizationId, req.query as any));
  } catch (err: any) {
    console.error('[ITV] Error en /records:', err);
    res.status(500).json({ error: 'No se pudo obtener el listado CITV' });
  }
});

/**
 * POST /api/itv/sync
 * Sincroniza los tableros con datos reales (contactos + mensajes entrantes).
 * Los números fake se descartan y NO se almacenan.
 */
router.post('/sync', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await itvService.syncFromDatabase(organizationId));
  } catch (err: any) {
    console.error('[ITV] Error en /sync:', err);
    res.status(500).json({ error: 'No se pudo sincronizar los tableros CITV' });
  }
});

/**
 * POST /api/itv/records
 * El counter registra un cliente (cómo se enteró / cupón del CRM / CITV).
 */
router.post('/records', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    if (!req.body?.phone_number) return res.status(400).json({ error: 'El teléfono es obligatorio' });
    res.status(201).json(await itvService.upsertRecord(organizationId, req.body, userId(req)));
  } catch (err: any) {
    console.error('[ITV] Error al crear registro:', err);
    res.status(500).json({ error: err.message || 'No se pudo guardar el registro' });
  }
});

/**
 * PUT /api/itv/records/:id
 * Actualiza un registro (marcar CITV aprobado, corregir número, etc.).
 */
router.put('/records/:id', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await itvService.updateRecord(organizationId, req.params.id, req.body, userId(req)));
  } catch (err: any) {
    console.error('[ITV] Error al actualizar registro:', err);
    res.status(500).json({ error: 'No se pudo actualizar el registro' });
  }
});

/**
 * DELETE /api/itv/records/:id
 */
router.delete('/records/:id', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await itvService.deleteRecord(organizationId, req.params.id));
  } catch (err: any) {
    console.error('[ITV] Error al eliminar registro:', err);
    res.status(500).json({ error: 'No se pudo eliminar el registro' });
  }
});

/** GET /api/itv/public-link — enlace público para usuarios externos. */
router.get('/public-link', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const link = await itvService.ensurePublicLink(organizationId);
    res.json({ token: link.token, name: link.name, is_active: link.is_active });
  } catch (err: any) {
    console.error('[ITV] Error al obtener enlace público:', err);
    res.status(500).json({ error: 'No se pudo obtener el enlace público' });
  }
});

/** PATCH /api/itv/public-link — activar/desactivar enlace público. */
router.patch('/public-link', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const link = await itvService.setPublicLinkActive(organizationId, Boolean(req.body?.is_active));
    res.json({ token: link?.token, name: link?.name, is_active: link?.is_active });
  } catch (err: any) {
    console.error('[ITV] Error al actualizar enlace público:', err);
    res.status(500).json({ error: 'No se pudo actualizar el enlace público' });
  }
});

export default router;

/**
 * Router PÚBLICO (sin autenticación) para usuarios externos.
 * Se monta en /api/public-itv antes del middleware de autenticación.
 */
export const publicItvRouter = express.Router();

/**
 * GET /api/public-itv/:token/records?phone=...
 * Listado que muestra a usuarios externos si pasaron o no su CITV.
 * El teléfono se devuelve enmascarado para proteger los datos.
 */
publicItvRouter.get('/:token/records', async (req: any, res: any) => {
  try {
    const result = await itvService.getPublicRecords(req.params.token, req.query.phone as string);
    if (!result) return res.status(404).json({ error: 'Enlace de validación no válido o desactivado' });
    res.json(result);
  } catch (err: any) {
    console.error('[ITV] Error en validación pública:', err);
    res.status(500).json({ error: 'No se pudo consultar el listado CITV' });
  }
});
