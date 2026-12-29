import { useSyncExternalStore } from 'react';
import { Timer } from 'lucide-react';

/** Ventana de atención de 24 h desde el último mensaje entrante del cliente (WhatsApp). */
export const RESPONSE_WINDOW_MS = 24 * 60 * 60 * 1000;
const SOON_MS = 6 * 60 * 60 * 1000;
const URGENT_MS = 60 * 60 * 1000;

export type ResponseWindowStatus = 'no_inbound' | 'open' | 'soon' | 'urgent' | 'closed';

export interface ResponseWindowState {
  status: ResponseWindowStatus;
  remainingMs: number;
  deadlineAt: Date | null;
  /** Porcentaje de la ventana que aún queda disponible (0–100). */
  remainingPercent: number;
}

const parseTimestamp = (value: string | number | Date | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};

export const getResponseWindow = (
  lastInboundAt: string | number | Date | null | undefined,
  nowMs: number = Date.now()
): ResponseWindowState => {
  const inboundMs = parseTimestamp(lastInboundAt);
  if (inboundMs === null) {
    return { status: 'no_inbound', remainingMs: 0, deadlineAt: null, remainingPercent: 0 };
  }
  const deadlineMs = inboundMs + RESPONSE_WINDOW_MS;
  const remainingMs = Math.max(0, deadlineMs - nowMs);
  const remainingPercent = Math.max(0, Math.min(100, (remainingMs / RESPONSE_WINDOW_MS) * 100));
  const status: ResponseWindowStatus = remainingMs <= 0
    ? 'closed'
    : remainingMs <= URGENT_MS
      ? 'urgent'
      : remainingMs <= SOON_MS
        ? 'soon'
        : 'open';
  return { status, remainingMs, deadlineAt: new Date(deadlineMs), remainingPercent };
};

/** HH:MM:SS de tiempo restante (redondeado hacia arriba para no mostrar 00:00:00 antes de cerrar). */
export const formatCountdown = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
};

export const formatShortRemaining = (ms: number): string => {
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
};

const formatDeadline = (date: Date, nowMs: number): string => {
  const time = date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const now = new Date(nowMs);
  if (date.toDateString() === now.toDateString()) return `hoy ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return `mañana ${time}`;
  return `${date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' })} ${time}`;
};

// Relojes compartidos: 1s para la cuenta regresiva del chat abierto y 30s para los chips del listado.
interface Clock {
  now: number;
  listeners: Set<() => void>;
  interval: ReturnType<typeof setInterval> | null;
}
const clocks = new Map<number, Clock>();
const getClock = (intervalMs: number): Clock => {
  let clock = clocks.get(intervalMs);
  if (!clock) {
    clock = { now: Date.now(), listeners: new Set(), interval: null };
    clocks.set(intervalMs, clock);
  }
  return clock;
};
const subscribeClock = (intervalMs: number) => (onStoreChange: () => void) => {
  const clock = getClock(intervalMs);
  clock.listeners.add(onStoreChange);
  if (!clock.interval) {
    clock.interval = setInterval(() => {
      clock.now = Date.now();
      clock.listeners.forEach((listener) => listener());
    }, intervalMs);
  }
  return () => {
    clock.listeners.delete(onStoreChange);
    if (clock.listeners.size === 0 && clock.interval) {
      clearInterval(clock.interval);
      clock.interval = null;
    }
  };
};
const useNow = (intervalMs: number) =>
  useSyncExternalStore(subscribeClock(intervalMs), () => getClock(intervalMs).now);

const TONES: Record<ResponseWindowStatus, {
  banner: string;
  bar: string;
  chip: string;
  label: string;
}> = {
  no_inbound: {
    banner: 'bg-slate-50/95 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400',
    bar: 'bg-slate-400',
    chip: '',
    label: 'Sin ventana activa',
  },
  open: {
    banner: 'bg-emerald-50/95 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300',
    bar: 'bg-emerald-500',
    chip: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    label: 'Ventana activa',
  },
  soon: {
    banner: 'bg-amber-50/95 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300',
    bar: 'bg-amber-500',
    chip: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    label: 'Por cerrar',
  },
  urgent: {
    banner: 'bg-red-50/95 dark:bg-red-950/50 border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300',
    bar: 'bg-red-500',
    chip: 'bg-red-500/15 text-red-700 dark:text-red-300',
    label: 'Últimos minutos',
  },
  closed: {
    banner: 'bg-red-50/95 dark:bg-red-950/40 border-red-200 dark:border-red-800/50 text-red-600 dark:text-red-400',
    bar: 'bg-red-400',
    chip: 'bg-red-500/10 text-red-600 dark:text-red-400',
    label: 'Ventana cerrada',
  },
};

const helpText = (window: ResponseWindowState): string => {
  if (window.status === 'no_inbound') {
    return 'La ventana de 24 horas se abre cuando el cliente envía su primer mensaje y se reinicia con cada mensaje nuevo suyo.';
  }
  const deadline = window.deadlineAt
    ? ` Cierra: ${window.deadlineAt.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
    : '';
  return `Ventana de 24 h desde el último mensaje del cliente.${deadline} Cada mensaje nuevo del cliente la reinicia; tus respuestas no la extienden. Al cerrarse, para escribir debes usar una plantilla aprobada.`;
};

/** Apartado visible dentro del chat con el tiempo restante de la ventana de 24 h. */
export const ResponseWindowBanner = ({ lastInboundAt }: { lastInboundAt?: string | null }) => {
  const now = useNow(1000);
  const window = getResponseWindow(lastInboundAt, now);
  const tone = TONES[window.status];

  return (
    <div className="shrink-0 relative z-10 px-3 md:px-6 pt-1.5">
      <div className={`rounded-xl border px-3 py-2 shadow-sm ${tone.banner}`} title={helpText(window)}>
        <div className="flex items-center gap-2 flex-wrap text-[10px]">
          <Timer className="w-3.5 h-3.5 shrink-0" />
          <span className="font-black uppercase tracking-widest">Ventana de 24 h para responder</span>
          {window.status === 'no_inbound' ? (
            <span className="font-semibold">· Se activa cuando el cliente escriba</span>
          ) : (
            <>
              <span className="ml-auto tabular-nums text-xs font-black">
                {window.status === 'closed' ? '00:00:00' : formatCountdown(window.remainingMs)}
              </span>
              <span className="font-bold">
                {window.status === 'closed'
                  ? '· Ventana cerrada, usa una plantilla aprobada'
                  : `· restantes · cierra ${formatDeadline(window.deadlineAt!, now)}`}
              </span>
            </>
          )}
        </div>
        {window.status !== 'no_inbound' && (
          <div className="mt-1.5 h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden" aria-hidden="true">
            <div
              className={`h-full rounded-full transition-[width] duration-1000 ease-linear ${tone.bar}`}
              style={{ width: `${window.remainingPercent}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
};

/** Indicador compacto por conversación en el listado lateral. */
export const ResponseWindowChip = ({ lastInboundAt }: { lastInboundAt?: string | null }) => {
  const now = useNow(30000);
  const window = getResponseWindow(lastInboundAt, now);
  if (window.status === 'no_inbound') return null;
  
  const iconColor = window.status === 'closed' ? 'text-red-500' : 'text-emerald-500';
  const tooltipText = window.status === 'closed' 
    ? 'Ventana cerrada - usa plantilla aprobada'
    : `${formatShortRemaining(window.remainingMs)} restantes`;
  
  return (
    <div className="relative group">
      <Timer className={`w-3 h-3 shrink-0 ${iconColor}`} />
      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 bg-gray-900 text-white text-[9px] rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-50">
        {tooltipText}
      </div>
    </div>
  );
};
