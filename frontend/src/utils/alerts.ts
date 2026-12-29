/* =============================================================================
   ALERTAS DE AGENTE - Sonido y notificaciones de escritorio
   =============================================================================

   Propósito:
   - Reproducir un sonido de alerta cuando un cliente pide un agente humano
     o un flujo marca "Notificar Agente" (cambio de ruta).
   - Mostrar una notificación nativa del navegador para que el agente sepa
     que debe atender, incluso con la pestaña en segundo plano.

   Notas:
   - El sonido usa Web Audio API (no requiere archivos de audio).
   - Las notificaciones de escritorio requieren permiso del navegador
     (Notification.requestPermission), que solo puede pedirse tras un gesto
     del usuario (botón en Configuración).
   ============================================================================= */

export type DesktopPermission = 'granted' | 'denied' | 'default' | 'unsupported';

let audioContext: AudioContext | null = null;
let lastSoundAt = 0;
const SOUND_THROTTLE_MS = 2500;

const getAudioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioContext) audioContext = new Ctx();
  if (audioContext.state === 'suspended') {
    void audioContext.resume();
  }
  return audioContext;
};

const playTone = (
  ctx: AudioContext,
  frequency: number,
  start: number,
  duration: number,
  volume = 0.35
) => {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.05);
};

/**
 * Reproduce el sonido de alerta (campana "ding-dong" repetida 4 veces).
 * Se limita a un sonido cada SOUND_THROTTLE_MS para no saturar al agente
 * cuando llegan varias alertas seguidas.
 */
export const playAlertSound = () => {
  const now = Date.now();
  if (now - lastSoundAt < SOUND_THROTTLE_MS) return;
  lastSoundAt = now;

  const ctx = getAudioContext();
  if (ctx) {
    try {
      const t = ctx.currentTime;
      [0, 0.38, 0.76, 1.14].forEach((offset) => {
        playTone(ctx, 880, t + offset, 0.18, 0.4);
        playTone(ctx, 1174.66, t + offset + 0.12, 0.2, 0.32);
        // Armónico agudo para que la campana se perciba más "brillante"
        playTone(ctx, 1760, t + offset, 0.1, 0.12);
      });
    } catch {
      // Audio no disponible: ignorar silenciosamente
    }
  }

  try {
    // Chrome exige un gesto del usuario previo para vibrar; sin él solo ensucia la consola.
    if (navigator.userActivation?.hasBeenActive) {
      navigator.vibrate?.([200, 80, 200]);
    }
  } catch {
    // vibrate no soportado
  }
};

export const getDesktopPermission = (): DesktopPermission => {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission as DesktopPermission;
};

/**
 * Solicita permiso para notificaciones de escritorio.
 * Debe invocarse desde un gesto del usuario (click) en la mayoría de navegadores.
 */
export const requestDesktopPermission = async (): Promise<DesktopPermission> => {
  const current = getDesktopPermission();
  if (current === 'unsupported' || current === 'granted' || current === 'denied') {
    return current;
  }
  try {
    const result = await Notification.requestPermission();
    return result as DesktopPermission;
  } catch {
    return getDesktopPermission();
  }
};

// Registro de notificaciones de escritorio activas por etiqueta, para poder
// cerrarlas automáticamente cuando la alerta ya fue atendida.
const activeDesktopNotifications = new Map<string, Notification>();

/**
 * Muestra una notificación nativa del sistema operativo.
 * Al hacer click, enfoca la ventana y ejecuta la acción opcional.
 * Si ya existe una notificación con el mismo tag, la reemplaza.
 */
export const showDesktopNotification = (
  title: string,
  body: string,
  onClick?: () => void,
  tag = 'agent-attention-alert'
) => {
  if (getDesktopPermission() !== 'granted') return;
  try {
    // Cierra la notificación previa con el mismo tag (evita acumulación)
    activeDesktopNotifications.get(tag)?.close();

    const notification = new Notification(title, {
      body,
      icon: '/favicon.png',
      tag,
      requireInteraction: true,
    });
    activeDesktopNotifications.set(tag, notification);
    notification.onclose = () => {
      if (activeDesktopNotifications.get(tag) === notification) {
        activeDesktopNotifications.delete(tag);
      }
    };
    notification.onclick = () => {
      window.focus();
      onClick?.();
      notification.close();
    };
  } catch {
    // Notificaciones no disponibles: ignorar silenciosamente
  }
};

/**
 * Cierra la notificación de escritorio asociada a una etiqueta, si existe.
 * Se usa para limpiar la alerta cuando el agente ya atendió la conversación.
 */
export const closeDesktopNotification = (tag: string) => {
  const notification = activeDesktopNotifications.get(tag);
  if (notification) {
    activeDesktopNotifications.delete(tag);
    try {
      notification.close();
    } catch {
      // ignorar
    }
  }
};
