import express from 'express';
import { supabase } from '../../core/config/supabase';
import { tenantMiddleware } from '../../shared/middleware/tenant.middleware';
import { getVapidPublicKey, sendPushToOrganization } from './pushService';

const router = express.Router();

// GET /api/push/vapid-key - clave pública VAPID para suscribir el navegador
router.get('/vapid-key', (req, res) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) return res.status(503).json({ error: 'Web Push no configurado en el servidor' });
  res.json({ publicKey });
});

// POST /api/push/subscribe - registra la suscripción push del dispositivo
router.post('/subscribe', tenantMiddleware.use.bind(tenantMiddleware), async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { endpoint, keys, expirationTime } = req.body || {};
    const p256dh = keys?.p256dh;
    const auth = keys?.auth;
    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({ error: 'Suscripción push inválida' });
    }

    const { error } = await supabase
      .from('push_subscriptions')
      .upsert({
        organization_id: orgId,
        user_id: (req as any).user?.id || null,
        endpoint,
        p256dh,
        auth,
        user_agent: req.headers['user-agent'] || null,
        expiration_time: expirationTime || null,
        last_seen_at: new Date().toISOString(),
      }, { onConflict: 'endpoint' });

    if (error) throw error;
    res.json({ success: true });
  } catch (error: any) {
    console.error('[Push API] Error subscribing:', error);
    res.status(500).json({ error: 'Failed to subscribe' });
  }
});

// POST /api/push/unsubscribe - elimina la suscripción del dispositivo
router.post('/unsubscribe', tenantMiddleware.use.bind(tenantMiddleware), async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const { endpoint } = req.body || {};
    if (!endpoint) return res.status(400).json({ error: 'Endpoint requerido' });

    await supabase
      .from('push_subscriptions')
      .delete()
      .eq('organization_id', orgId)
      .eq('endpoint', endpoint);

    res.json({ success: true });
  } catch (error: any) {
    console.error('[Push API] Error unsubscribing:', error);
    res.status(500).json({ error: 'Failed to unsubscribe' });
  }
});

// POST /api/push/test - envía una notificación push de prueba a los
// dispositivos suscritos de la organización (para verificar la configuración).
router.post('/test', tenantMiddleware.use.bind(tenantMiddleware), async (req, res) => {
  try {
    const orgId = (req as any).organizationId;
    if (!orgId) return res.status(404).json({ error: 'Organization not found' });

    const sent = await sendPushToOrganization(orgId, {
      title: 'Notificación de prueba',
      body: 'Si ves esto, las notificaciones push de la app funcionan correctamente.',
      url: '/',
      tag: 'push-test',
    });

    res.json({ success: true, sent });
  } catch (error: any) {
    console.error('[Push API] Error sending test push:', error);
    res.status(500).json({ error: 'Failed to send test push' });
  }
});

export default router;
