/* =============================================================================
   WEB PUSH - Suscripción push del navegador/PWA
   =============================================================================
   Registra el service worker, obtiene la suscripción PushManager y la envía
   al backend (/api/push/subscribe) para que el servidor pueda enviar
   notificaciones aunque la app esté cerrada.
   ============================================================================= */

import api from '../services/api';

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

const ensureServiceWorker = async (): Promise<ServiceWorkerRegistration> => {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;
  return navigator.serviceWorker.register('/sw.js');
};

/**
 * Suscribe este dispositivo a Web Push y lo registra en el backend.
 * Requiere que el permiso de notificaciones ya esté otorgado.
 * Retorna true si la suscripción quedó activa.
 */
export const subscribeToPush = async (): Promise<boolean> => {
  if (!isPushSupported()) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const registration = await ensureServiceWorker();

    const { data } = await api.get('/push/vapid-key');
    const publicKey: string | undefined = data?.publicKey;
    if (!publicKey) return false;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }

    await api.post('/push/subscribe', subscription.toJSON());
    return true;
  } catch (error) {
    console.warn('[Push] No se pudo suscribir el dispositivo:', error);
    return false;
  }
};

/** Elimina la suscripción push de este dispositivo (local y backend). */
export const unsubscribeFromPush = async (): Promise<void> => {
  if (!isPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    await api.post('/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => { });
    await subscription.unsubscribe();
  } catch (error) {
    console.warn('[Push] No se pudo eliminar la suscripción:', error);
  }
};
