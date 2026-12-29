import express from 'express';
import { authenticateToken } from '../../core/middleware/auth';
import { tenantMiddleware } from '../../shared/middleware/tenant.middleware';
import { contactValidationService, PhoneStatus } from './contactValidation.service';

const router = express.Router();

router.use(authenticateToken);
router.use(tenantMiddleware.use.bind(tenantMiddleware));

const orgId = (req: any): string | null => req.organizationId || req.tenantId || null;

const VALID_STATUSES: PhoneStatus[] = [
  'pending', 'valid_format', 'valid_confirmed', 'invalid_confirmed',
  'wrong_number', 'duplicate', 'excluded_optout',
];

// GET /api/contacts/validation/summary - Resumen de estados de validación
router.get('/validation/summary', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    res.json(await contactValidationService.getValidationSummary(organizationId));
  } catch (err: any) {
    console.error('[ContactValidation] summary error:', err);
    res.status(500).json({ error: 'No se pudo obtener el resumen de validación' });
  }
});

// POST /api/contacts/validation/run - Ejecutar validación masiva (background)
router.post('/validation/run', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });

    // Responde de inmediato y procesa en background para no bloquear la UI
    res.status(202).json({ started: true });
    contactValidationService.validateOrganizationContacts(organizationId)
      .then((r) => console.log(`[ContactValidation] Org ${organizationId}: ${r.changed}/${r.evaluated} actualizados, ${r.duplicates} duplicados`))
      .catch((e) => console.error('[ContactValidation] run error:', e));
  } catch (err: any) {
    console.error('[ContactValidation] run error:', err);
    res.status(500).json({ error: 'No se pudo iniciar la validación' });
  }
});

// GET /api/contacts/validation/events?contactId= - Historial de clasificación
router.get('/validation/events', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });

    let query = (await import('../../core/config/supabase')).supabase
      .from('contact_phone_events')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(500);

    if (req.query.contactId) query = query.eq('contact_id', String(req.query.contactId));

    const { data, error } = await query;
    if (error) throw error;
    res.json(data || []);
  } catch (err: any) {
    console.error('[ContactValidation] events error:', err);
    res.status(500).json({ error: 'No se pudo obtener el historial' });
  }
});

// POST /api/contacts/:id/phone-status - Override manual del estado
router.post('/:id/phone-status', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });

    const { status, reason } = req.body || {};
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Estado de validación inválido' });
    }

    const result = await contactValidationService.setPhoneStatus(
      organizationId, req.params.id, status as PhoneStatus, reason || null, 'manual'
    );
    if (!result) return res.status(404).json({ error: 'Contacto no encontrado' });
    res.json(result);
  } catch (err: any) {
    console.error('[ContactValidation] set status error:', err);
    res.status(500).json({ error: 'No se pudo actualizar el estado' });
  }
});

// POST /api/contacts/:id/interactions - Registrar interacción entrante (intención)
// Uso interno/técnico: el webhook de mensajes puede llamarlo directo vía servicio.
router.post('/:id/interactions', async (req: any, res: any) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });

    const { text } = req.body || {};
    const result = await contactValidationService.recordInboundInteraction(
      organizationId, req.params.id, String(text || ''), 'api_manual'
    );
    res.json(result);
  } catch (err: any) {
    console.error('[ContactValidation] interaction error:', err);
    res.status(500).json({ error: 'No se pudo registrar la interacción' });
  }
});

export default router;
