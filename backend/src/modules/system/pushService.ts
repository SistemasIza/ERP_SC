import webpush from 'web-push';
import { supabase } from '../../core/config/supabase';

// Web Push (VAPID): permite notificar al celular/PWA aunque la app esté cerrada.
// Las claves se configuran en .env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT).
// Generar un par nuevo: npx web-push generate-vapid-keys

const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@localhost';

let configured = false;
const ensureConfigured = (): boolean => {
  if (configured) return true;
  if (!PUBLIC_KEY || !PRIVATE_KEY) {
    console.warn('[Push] VAPID keys no configuradas (VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY)');
    return false;
  }
  webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
  configured = true;
  return true;
};

export const getVapidPublicKey = (): string | null => (PUBLIC_KEY || null);

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
};

/**
 * Envía una notificación push a todas las suscripciones de una organización.
 * Las suscripciones expiradas (404/410) se eliminan automáticamente.
 */
export async function sendPushToOrganization(organizationId: string | undefined, payload: PushPayload): Promise<number> {
  if (!organizationId || !ensureConfigured()) return 0;

  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('organization_id', organizationId);

  if (error) {
    console.error('[Push] Error fetching subscriptions:', error.message);
    return 0;
  }
  if (!subs || subs.length === 0) return 0;

  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(subs.map(async (sub: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        { TTL: 60 * 60 }
      );
      return true;
    } catch (err: any) {
      const status = err?.statusCode;
      if (status === 404 || status === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', sub.id);
      } else {
        console.warn(`[Push] Fallo enviando a ${sub.endpoint.slice(0, 60)}...:`, err?.message || err);
      }
      return false;
    }
  }));
  return results.filter((r) => r.status === 'fulfilled' && r.value === true).length;
}

/**
 * Notifica a la organización que llegó un mensaje nuevo de un contacto.
 * Pensado para llamarse fire-and-forget tras guardar un mensaje inbound.
 */
export function notifyNewInboundMessage(
  organizationId: string | undefined,
  contactName: string | undefined,
  senderPhone: string | undefined,
  preview: string
): void {
  const who = contactName || senderPhone || 'Un contacto';
  void sendPushToOrganization(organizationId, {
    title: 'Nuevo mensaje',
    body: `${who}: ${preview}`.slice(0, 200),
    url: '/inbox',
    tag: `msg-${organizationId}`,
  }).catch((err) => console.warn('[Push] notifyNewInboundMessage failed:', err));
}
