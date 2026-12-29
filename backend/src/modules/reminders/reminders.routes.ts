import express from 'express';
import { remindersService } from './reminders.service';
import { buildStandardReminderTemplate, buildDynamicReminderTemplate } from './excelTemplate';
import { authenticateToken } from '../../core/middleware/auth';
import { tenantMiddleware } from '../../shared/middleware/tenant.middleware';

const router = express.Router();

// Apply auth + tenant middleware to all routes
router.use(authenticateToken);
router.use(tenantMiddleware.use.bind(tenantMiddleware));

// GET /api/reminders/template-excel - Descargar plantilla Excel limpia, con colores e instrucciones
router.get('/template-excel', async (req: any, res: any) => {
  try {
    const buffer = await buildStandardReminderTemplate();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=plantilla_recordatorios.xlsx');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(buffer);
  } catch (err: any) {
    console.error('[Reminders] Error generating template:', err);
    res.status(500).json({ error: 'No se pudo generar la plantilla' });
  }
});

// POST /api/reminders/template-excel-dynamic - Generar Excel dinámico desde variables del template
router.post('/template-excel-dynamic', async (req: any, res: any) => {
  try {
    const { variables, templateName } = req.body;
    if (!Array.isArray(variables) || variables.length === 0) {
      return res.status(400).json({ error: 'Se requiere un array de variables' });
    }

    const buffer = await buildDynamicReminderTemplate(variables, templateName);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=plantilla_${templateName || 'template'}.xlsx`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(buffer);
  } catch (err: any) {
    console.error('[Reminders] Error generating dynamic template:', err);
    res.status(500).json({ error: 'No se pudo generar la plantilla' });
  }
});

// POST /api/reminders/parse-excel - Parsear Excel y devolver contactos
router.post('/parse-excel', async (req: any, res: any) => {
  try {
    const { fileName, base64Data } = req.body;
    if (!base64Data) {
      return res.status(400).json({ error: 'Se requiere el contenido del archivo (base64Data)' });
    }

    const result = await remindersService.parseExcel(fileName, base64Data);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error parsing Excel:', err);
    res.status(500).json({ error: 'No se pudo leer el archivo Excel. Verifica que sea un archivo .xlsx o .xls válido.' });
  }
});

// GET /api/reminders/export/general - Exportar reporte consolidado de todos los recordatorios en Excel
router.get('/export/general', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { buffer, fileName } = await remindersService.exportGeneralRemindersExcel(orgId);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(Buffer.from(buffer));
  } catch (err: any) {
    console.error('[Reminders] Error exporting general report:', err);
    res.status(500).json({ error: 'No se pudo generar el reporte general en Excel' });
  }
});

// GET /api/reminders - Listar recordatorios
router.get('/', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const reminders = await remindersService.listReminders(orgId);
    res.json(reminders);
  } catch (err: any) {
    console.error('[Reminders] Error listing reminders:', err);
    res.status(500).json({ error: 'No se pudieron cargar los recordatorios' });
  }
});

// GET /api/reminders/stats - Estadísticas globales para las cards del dashboard
// (debe ir antes de /:id para que "stats" no se interprete como id)
router.get('/stats', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const stats = await remindersService.getStats(orgId);
    res.json(stats);
  } catch (err: any) {
    console.error('[Reminders] Error getting stats:', err);
    res.status(500).json({ error: 'No se pudieron cargar las estadísticas' });
  }
});

// GET /api/reminders/:id/export-excel - Exportar reporte detallado de contactos y estados en Excel
router.get('/:id/export-excel', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { buffer, fileName } = await remindersService.exportReminderReportExcel(req.params.id, orgId);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(Buffer.from(buffer));
  } catch (err: any) {
    console.error('[Reminders] Error exporting reminder report:', err);
    res.status(500).json({ error: err.message || 'No se pudo generar el reporte del recordatorio en Excel' });
  }
});

// GET /api/reminders/:id/contacts-all - Obtener todos los contactos de un recordatorio sin paginar
router.get('/:id/contacts-all', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const contacts = await remindersService.getAllReminderContacts(req.params.id, orgId);
    res.json(contacts);
  } catch (err: any) {
    console.error('[Reminders] Error getting all contacts:', err);
    res.status(500).json({ error: 'No se pudieron cargar todos los contactos' });
  }
});

// GET /api/reminders/:id/replies - ¿Respondieron los contactos después del envío?
router.get('/:id/replies', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const replies = await remindersService.getContactReplies(req.params.id, orgId);
    res.json(replies);
  } catch (err: any) {
    if (err?.message === 'Recordatorio no encontrado') {
      return res.status(404).json({ error: 'Recordatorio no encontrado' });
    }
    console.error('[Reminders] Error getting replies:', err);
    res.status(500).json({ error: 'No se pudo obtener el estado de respuestas' });
  }
});

// GET /api/reminders/:id - Detalle de recordatorio
router.get('/:id', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const reminder = await remindersService.getReminder(req.params.id, orgId);
    if (!reminder) return res.status(404).json({ error: 'Recordatorio no encontrado' });

    const contacts = await remindersService.getReminderContacts(
      req.params.id,
      orgId,
      Math.min(parseInt(req.query.limit as string) || 500, 500),
      parseInt(req.query.offset as string) || 0
    );
    const logs = await remindersService.getReminderLogs(req.params.id, orgId);

    res.json({ ...reminder, ...contacts, logs });
  } catch (err: any) {
    res.status(404).json({ error: 'Recordatorio no encontrado' });
  }
});

// POST /api/reminders - Crear recordatorio
router.post('/', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { name, messageTemplate, whatsappConnectionId, scheduleType, scheduledAt, recurringCron, recurringTimezone, delayMs, contacts, imageBase64, metaTemplateName, metaTemplateLanguage } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'El nombre del recordatorio es obligatorio' });
    }
    if (!messageTemplate || !messageTemplate.trim()) {
      return res.status(400).json({ error: 'El mensaje del recordatorio es obligatorio' });
    }
    if (!Array.isArray(contacts) || contacts.length === 0) {
      return res.status(400).json({ error: 'Debes cargar al menos un contacto' });
    }

    const reminder = await remindersService.createReminder({
      organizationId: orgId,
      name: name.trim(),
      messageTemplate: messageTemplate.trim(),
      whatsappConnectionId: whatsappConnectionId || null,
      scheduleType: scheduleType || 'now',
      scheduledAt: scheduledAt || null,
      recurringCron: recurringCron || null,
      recurringTimezone: recurringTimezone || null,
      delayMs,
      contacts,
      createdBy: (req as any).userId || null,
      imageBase64: imageBase64 || null,
      metaTemplateName: metaTemplateName || null,
      metaTemplateLanguage: metaTemplateLanguage || 'es',
    });

    res.status(201).json(reminder);
  } catch (err: any) {
    console.error('[Reminders] Error creating reminder:', err);
    res.status(500).json({ error: 'No se pudo crear el recordatorio' });
  }
});

// PUT /api/reminders/:id - Actualizar recordatorio
router.put('/:id', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const updates: any = {};
    if (req.body.name !== undefined) updates.name = req.body.name;
    if (req.body.messageTemplate !== undefined) updates.message_template = req.body.messageTemplate;
    if (req.body.whatsappConnectionId !== undefined) updates.whatsapp_connection_id = req.body.whatsappConnectionId;
    if (req.body.scheduleType !== undefined) updates.schedule_type = req.body.scheduleType;
    if (req.body.scheduledAt !== undefined) updates.scheduled_at = req.body.scheduledAt;
    if (req.body.recurringCron !== undefined) updates.recurring_cron = req.body.recurringCron;
    if (req.body.delayMs !== undefined) updates.delay_ms = Math.max(Number(req.body.delayMs) || 3000, 500);

    const reminder = await remindersService.updateReminder(req.params.id, orgId, updates);
    res.json(reminder);
  } catch (err: any) {
    console.error('[Reminders] Error updating reminder:', err);
    res.status(404).json({ error: 'Recordatorio no encontrado' });
  }
});

// POST /api/reminders/:id/send - Iniciar envío
router.post('/:id/send', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const result = await remindersService.startSending(req.params.id, orgId);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error starting send:', err);
    res.status(400).json({ error: err.message || 'No se pudo iniciar el envío' });
  }
});

// POST /api/reminders/:id/pause - Pausar envío
router.post('/:id/pause', async (req: any, res: any) => {
  try {
    const result = await remindersService.pauseSending(req.params.id);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error pausing send:', err);
    res.status(400).json({ error: err.message || 'No se pudo pausar el envío' });
  }
});

// POST /api/reminders/:id/resume - Reanudar envío
router.post('/:id/resume', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const result = await remindersService.resumeSending(req.params.id, orgId);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error resuming send:', err);
    res.status(400).json({ error: err.message || 'No se pudo reanudar el envío' });
  }
});

// POST /api/reminders/:id/cancel - Cancelar recordatorio
router.post('/:id/cancel', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const result = await remindersService.cancelReminder(req.params.id, orgId);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error cancelling reminder:', err);
    res.status(400).json({ error: err.message || 'No se pudo cancelar el recordatorio' });
  }
});

// DELETE /api/reminders/:id - Eliminar recordatorio
router.delete('/:id', async (req: any, res: any) => {
  try {
    const orgId = req.organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const result = await remindersService.deleteReminder(req.params.id, orgId);
    res.json(result);
  } catch (err: any) {
    console.error('[Reminders] Error deleting reminder:', err);
    res.status(500).json({ error: 'No se pudo eliminar el recordatorio' });
  }
});

export default router;
