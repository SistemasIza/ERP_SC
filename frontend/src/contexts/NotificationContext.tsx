/* =============================================================================
   NOTIFICATION CONTEXT - Sistema de notificaciones en tiempo real
   =============================================================================
   
   Propósito:
   - Gestionar notificaciones del sistema en tiempo real
   - Detectar nuevos mensajes de clientes potenciales
   - Proporcionar interfaz unificada para alertas
   - Mantener estado de lectura/no lectura
   
   Características:
   - Verificación automática cada 15 segundos
   - Filtrado por clientes potenciales (leads)
   - Componente de campana con contador
   - Dropdown con lista de notificaciones
   - Acciones directas desde notificaciones
   - Persistencia de estado de lectura
   
   Dependencies:
   - API services: Para obtener conversaciones y leads
   - React hooks: Para gestión de estado y efectos
   - Lucide icons: Para iconografía
   ============================================================================= */

import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { Bell, AlertTriangle, CheckCircle, Info } from 'lucide-react';
import api, { getConversations, getLeads } from '../services/api';
import { useNotifications as useReapopNotifications } from 'reapop';
import { useAuth } from './AuthContext';
import {
  playAlertSound,
  showDesktopNotification,
  closeDesktopNotification,
  getDesktopPermission,
  requestDesktopPermission,
  DesktopPermission,
} from '../utils/alerts';
import { isPushSupported, subscribeToPush, unsubscribeFromPush } from '../utils/push';

// =============================================================================
// TIPOS E INTERFACES
// =============================================================================

/**
 * Interfaz para una notificación individual
 */
export interface Notification {
  id: string; // Identificador único
  type: 'info' | 'success' | 'warning' | 'error'; // Tipo de notificación
  title: string; // Título breve y descriptivo
  message: string; // Mensaje detallado
  timestamp: Date; // Fecha y hora de creación
  read: boolean; // Estado de lectura
  action?: { // Acción opcional al hacer click
    label: string;
    onClick: () => void;
  };
  urgent?: boolean; // Si es true, dispara sonido y notificación de escritorio
  conversationId?: string; // Conversación asociada (permite cerrar la alerta al atenderla)
}

/**
 * Interfaz para el contexto de notificaciones
 */
interface NotificationContextType {
  notifications: Notification[]; // Lista de todas las notificaciones
  addNotification: (notification: Omit<Notification, 'id' | 'timestamp' | 'read'>) => Notification; // Añadir notificación
  markAsRead: (id: string) => void; // Marcar como leída
  markAllAsRead: () => void; // Marcar todas como leídas
  removeNotification: (id: string) => void; // Eliminar una notificación
  clearNotifications: () => void; // Limpiar todas
  dismissHandoffAlert: (conversationId: string) => void; // Eliminar alerta de asistente humano por conversación
  markConversationAttended: (conversationId: string) => void; // Marcar conversación como atendida y limpiar alertas
  unreadCount: number; // Contador de no leídas
  soundEnabled: boolean; // Sonido de alerta para el agente
  desktopEnabled: boolean; // Notificación de escritorio para el agente
  desktopPermission: DesktopPermission; // Estado del permiso del navegador
  setSoundEnabled: (enabled: boolean) => void;
  setDesktopEnabled: (enabled: boolean) => void;
  enableDesktopNotifications: () => Promise<DesktopPermission>;
}

// =============================================================================
// CONTEXT Y PROVIDER
// =============================================================================

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

/**
 * Hook personalizado para acceder al contexto de notificaciones
 * @throws Error si no se encuentra el provider
 */
export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within NotificationProvider');
  }
  return context;
};

interface NotificationProviderProps {
  children: ReactNode;
}

/**
 * Provider principal del sistema de notificaciones
 * - Configura verificación automática de mensajes
 * - Gestiona estado de notificaciones
 * - Filtra por clientes potenciales
 */
export const NotificationProvider: React.FC<NotificationProviderProps> = ({ children }) => {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const { user } = useAuth();
  const { notify } = useReapopNotifications();
  // Rastrea qué alertas de asistente humano se han disparado por conversación
  // (conversationId -> id de la notificación) para poder eliminarlas al resolverse.
  const handoffAlertIds = useRef<Map<string, string>>(new Map());
  // Alertas de "cambio de ruta" (agentAlert): alertId -> { conversationId, notificationId }
  const agentAlertNotifs = useRef<Map<string, { convId: string; notifId: string }>>(new Map());
  // Notificaciones de nuevo mensaje de lead: conversationId -> notificationId
  const leadAlertIds = useRef<Map<string, string>>(new Map());
  const seenAgentAlertIds = useRef<Set<string>>(new Set());
  // Evita mostrar repetidamente el aviso para activar notificaciones de escritorio
  const desktopPermissionPromptShown = useRef(false);

  const [soundEnabled, setSoundEnabledState] = useState(() => localStorage.getItem('agent-alert-sound') !== 'false');
  const [desktopEnabled, setDesktopEnabledState] = useState(() => localStorage.getItem('agent-alert-desktop') !== 'false');
  const [desktopPermission, setDesktopPermission] = useState<DesktopPermission>(() => getDesktopPermission());
  // Aviso para activar notificaciones push (PWA/celular). Se muestra cuando el
  // permiso aún no fue respondido ('default') y no fue pospuesto recientemente.
  const [showPushBanner, setShowPushBanner] = useState(false);

  const setSoundEnabled = (enabled: boolean) => {
    setSoundEnabledState(enabled);
    localStorage.setItem('agent-alert-sound', String(enabled));
  };

  const setDesktopEnabled = (enabled: boolean) => {
    setDesktopEnabledState(enabled);
    localStorage.setItem('agent-alert-desktop', String(enabled));
  };

  const enableDesktopNotifications = async (): Promise<DesktopPermission> => {
    const permission = await requestDesktopPermission();
    setDesktopPermission(permission);
    if (permission === 'granted') {
      setDesktopEnabled(true);
      // Aprovecha el mismo permiso para registrar la suscripción Web Push
      // (notificaciones en el celular/PWA aunque la app esté cerrada).
      void subscribeToPush();
    }
    return permission;
  };

  /**
   * Añade una nueva notificación al sistema
   * @param notification Datos de la notificación (sin id, timestamp ni read)
   * @returns La notificación creada (para poder rastrearla)
   */
  const addNotification = (notification: Omit<Notification, 'id' | 'timestamp' | 'read'>): Notification => {
    const newNotification: Notification = {
      ...notification,
      id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date(),
      read: false,
    };

    setNotifications(prev => [newNotification, ...prev]);

    // Disparar toast global usando Reapop
    notify({
      title: notification.title,
      message: notification.message,
      status: notification.type as 'success' | 'error' | 'warning' | 'info',
      dismissible: true,
      dismissAfter: 6000,
      buttons: notification.action ? [
        {
          name: notification.action.label,
          primary: true,
          onClick: notification.action.onClick
        }
      ] : []
    });

    // ── Alertas urgentes: sonido + notificación de escritorio ──────────────
    // Se usan para que el agente humano atienda (handoff, cambio de ruta, leads).
    if (notification.urgent) {
      // Se lee localStorage (y no el estado) porque addNotification puede quedar
      // capturado en closures antiguas del intervalo de polling.
      const soundOn = localStorage.getItem('agent-alert-sound') !== 'false';
      const desktopOn = localStorage.getItem('agent-alert-desktop') !== 'false';

      if (soundOn) {
        playAlertSound();
      }

      const permission = getDesktopPermission();
      setDesktopPermission(permission);

      if (desktopOn && permission === 'granted') {
        showDesktopNotification(
          notification.title,
          notification.message,
          () => {
            window.focus();
            notification.action?.onClick();
          },
          notification.conversationId ? `attention-${notification.conversationId}` : undefined
        );
      } else if (
        desktopOn &&
        permission === 'default' &&
        !desktopPermissionPromptShown.current
      ) {
        // El permiso solo puede pedirse tras un gesto del usuario: mostramos un
        // aviso único con botón para activarlo desde la campana de notificaciones.
        desktopPermissionPromptShown.current = true;
        addNotification({
          type: 'info',
          title: 'Activa las notificaciones de escritorio',
          message: 'Para recibir alertas del sistema aunque estés en otra pestaña, activa las notificaciones del navegador.',
          action: {
            label: 'Activar',
            onClick: () => {
              void enableDesktopNotifications();
            }
          }
        });
      }
    }

    return newNotification;
  };

  /**
   * Marca una notificación específica como leída
   * @param id ID de la notificación a marcar
   */
  const markAsRead = (id: string) => {
    setNotifications(prev =>
      prev.map(n => n.id === id ? { ...n, read: true } : n)
    );
  };

  /**
   * Marca todas las notificaciones como leídas
   */
  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  /**
   * Elimina una notificación del sistema
   * @param id ID de la notificación a eliminar
   */
  const removeNotification = (id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  };

  /**
   * Elimina todas las notificaciones del sistema
   */
  const clearNotifications = () => {
    setNotifications([]);
  };

  /**
   * Etiqueta de la notificación de escritorio asociada a una conversación.
   */
  const attentionDesktopTag = (conversationId: string) => `attention-${conversationId}`;

  /**
   * Indica si la conversación tiene alguna alerta de atención activa
   * (handoff, cambio de ruta o nuevo mensaje de lead).
   */
  const hasAttentionFor = (conversationId: string): boolean =>
    handoffAlertIds.current.has(conversationId) ||
    leadAlertIds.current.has(conversationId) ||
    [...agentAlertNotifs.current.values()].some((a) => a.convId === conversationId);

  /**
   * Elimina todas las notificaciones de atención de una conversación
   * (campana + notificación de escritorio) cuando ya no quedan pendientes.
   */
  const releaseAttention = (conversationId: string) => {
    const handoffId = handoffAlertIds.current.get(conversationId);
    if (handoffId) {
      removeNotification(handoffId);
      handoffAlertIds.current.delete(conversationId);
    }

    const leadId = leadAlertIds.current.get(conversationId);
    if (leadId) {
      removeNotification(leadId);
      leadAlertIds.current.delete(conversationId);
    }

    for (const [alertId, info] of [...agentAlertNotifs.current.entries()]) {
      if (info.convId === conversationId) {
        removeNotification(info.notifId);
        agentAlertNotifs.current.delete(alertId);
      }
    }

    if (!hasAttentionFor(conversationId)) {
      closeDesktopNotification(attentionDesktopTag(conversationId));
    }
  };

  /**
   * Elimina la alerta de "asistente humano" de una conversación concreta.
   * Se usa cuando la conversación se atiende, reactiva el bot o se elimina.
   */
  const dismissHandoffAlert = (conversationId: string) => {
    releaseAttention(conversationId);
  };

  /**
   * Marca una conversación como atendida: limpia las alertas locales y
   * notifica al backend para que el resto de agentes también limpien
   * la alerta de cambio de ruta (agent_alert.dismissed).
   */
  const markConversationAttended = (conversationId: string) => {
    releaseAttention(conversationId);
    void api.post(`/conversations/${conversationId}/dismiss-alert`).catch(() => { });
  };

  /**
   * Contador de notificaciones no leídas
   */
  const unreadCount = notifications.filter(n => !n.read).length;

  // =============================================================================
  // AVISO DE ACTIVACIÓN DE NOTIFICACIONES PUSH
  // =============================================================================

  useEffect(() => {
    if (!user || !isPushSupported()) return;
    // Solo cuando el usuario aún no ha respondido al permiso del navegador.
    if (Notification.permission !== 'default') return;
    // Si pospuso el aviso hace menos de 3 días, no insistir.
    const dismissedAt = Number(localStorage.getItem('push-banner-dismissed-at') || 0);
    if (Date.now() - dismissedAt < 3 * 24 * 60 * 60 * 1000) return;
    setShowPushBanner(true);
  }, [user]);

  const dismissPushBanner = () => {
    localStorage.setItem('push-banner-dismissed-at', String(Date.now()));
    setShowPushBanner(false);
  };

  const handleEnablePush = async () => {
    const permission = await enableDesktopNotifications();
    setDesktopPermission(permission);
    if (permission === 'granted') {
      setShowPushBanner(false);
    }
  };

  // =============================================================================
  // SUSCRIPCIÓN WEB PUSH (PWA / celular)
  // =============================================================================

  /**
   * Mantiene la suscripción push del dispositivo sincronizada con el toggle de
   * "Notificación de escritorio": si el permiso está otorgado y las alertas
   * están activadas, registra la suscripción; si se desactivan, la elimina.
   */
  useEffect(() => {
    if (!user || !isPushSupported()) return;
    if (desktopEnabled && desktopPermission === 'granted') {
      void subscribeToPush();
    } else if (!desktopEnabled && desktopPermission === 'granted') {
      void unsubscribeFromPush();
    }
  }, [user, desktopEnabled, desktopPermission]);

  // =============================================================================
  // VERIFICACIÓN AUTOMÁTICA DE MENSAJES
  // =============================================================================

  /**
   * Efecto para verificar nuevos mensajes periódicamente
   * - Se ejecuta cada 30 segundos
   * - Filtra por clientes potenciales
   * - Genera notificaciones automáticamente
   */
  useEffect(() => {
    // Solo verificamos mientras haya sesión iniciada: con el usuario deslogueado
    // (pantalla de login) se evita bombardear la API con 401 y contribuir al rate-limit.
    if (!user) return;

    let lastLatestMessageTime: string | null = null;
    let interval: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    let checking = false;

    const stopPolling = () => {
      stopped = true;
      if (interval) clearInterval(interval);
      interval = undefined;
    };

    const startPolling = (ms = 30000) => setInterval(checkNewMessages, ms);

    /**
     * Verifica si hay nuevos mensajes de leads
     * - Obtiene lista de leads actuales
     * - Compara con última verificación
     * - Crea notificaciones para nuevos mensajes
     */
    const checkNewMessages = async () => {
      // Nota: el polling continúa aunque la pestaña esté oculta para que las
      // alertas urgentes (sonido + notificación de escritorio) lleguen al agente.
      if (stopped || checking || !user) return;
      checking = true;
      try {
        const [responseLeads, convs] = await Promise.all([
          getLeads().catch(() => []),
          getConversations({ limit: 50 }),
        ]);
        const leads = Array.isArray(responseLeads) ? responseLeads : [];
        const leadPhones = new Set(leads.map((l: any) => l.phone_number || l.phone));

        if (convs && convs.length > 0) {
          const latestConv = convs[0];
          const latestTime = latestConv.lastMessageAt;

          // Verificar si hay mensaje más reciente que la última verificación
          if (lastLatestMessageTime && latestTime && new Date(latestTime) > new Date(lastLatestMessageTime)) {
            const phoneNumber = latestConv.contactId?.phoneNumber;
            
            // Solo notificar si es de un cliente potencial
            if (phoneNumber && leadPhones.has(phoneNumber)) {
              const hasName = latestConv.contactId?.name && latestConv.contactId.name !== 'Sin nombre';
              const contactInfo = hasName
                ? latestConv.contactId.name
                : phoneNumber;

              // Crear notificación
              const leadAlert = addNotification({
                type: 'info',
                title: 'Interacción de Cliente Potencial',
                message: `${contactInfo} ha enviado un nuevo mensaje.`,
                urgent: true,
                conversationId: latestConv._id,
                action: {
                  label: 'Ver Chat',
                  onClick: () => {
                    window.location.href = `/conversations/${latestConv._id}`;
                  }
                }
              });
              leadAlertIds.current.set(latestConv._id, leadAlert.id);
            }
          }

          // Actualizar timestamp de última verificación
          if (latestTime) {
            lastLatestMessageTime = latestTime;
          }
        }

        // ── Alerta de asistente humano ──────────────────────────────────────────
        // Cuando un cliente solicita un humano, el bot fija contacts.bot_state='handoff'
        // (devuelto como conv.botState). Se dispara una alerta en la campana (una sola vez
        // por conversación) para que un agente atienda el chat.
        const convList = Array.isArray(convs) ? convs : [];
        const handoffConvs = convList.filter(
          (c: any) => c.botState === 'handoff' && !c.handoffDismissed && c._id && !handoffAlertIds.current.has(c._id)
        );
        for (const hc of handoffConvs) {
          const phoneNumber = hc.contactId?.phoneNumber;
          const hasName = hc.contactId?.name && hc.contactId.name !== 'Sin nombre';
          const contactInfo = hasName ? hc.contactId.name : (phoneNumber || 'Un cliente');
          const alert = addNotification({
            type: 'warning',
            title: 'Solicitud de asistente humano',
            message: `${contactInfo} pide hablar con un agente.`,
            urgent: true,
            conversationId: hc._id,
            action: {
              label: 'Atender',
              onClick: () => {
                window.location.href = `/conversations/${hc._id}`;
              }
            }
          });
          handoffAlertIds.current.set(hc._id, alert.id);
        }

        // ── Alerta de cambio de ruta (Notificar Agente) ─────────────────────────
        for (const conv of convList) {
          const alertData = conv.agentAlert;
          if (alertData && !alertData.dismissed && alertData.id && !seenAgentAlertIds.current.has(alertData.id)) {
            seenAgentAlertIds.current.add(alertData.id);
            // Si ya había una alerta de ruta para esta conversación, la reemplazamos
            for (const [oldAlertId, oldInfo] of [...agentAlertNotifs.current.entries()]) {
              if (oldInfo.convId === conv._id) {
                removeNotification(oldInfo.notifId);
                agentAlertNotifs.current.delete(oldAlertId);
              }
            }
            const phoneNumber = conv.contactId?.phoneNumber;
            const hasName = conv.contactId?.name && conv.contactId.name !== 'Sin nombre';
            const contactInfo = hasName ? conv.contactId.name : (phoneNumber || 'Un cliente');
            const routeAlert = addNotification({
              type: 'info',
              title: `Ruta: ${alertData.routeName || 'Cambio de ruta'}`,
              message: `${contactInfo} — ${alertData.message || 'Ingresó a una ruta con notificación.'}`,
              urgent: true,
              conversationId: conv._id,
              action: {
                label: 'Ver chat',
                onClick: () => {
                  window.location.href = `/conversations/${conv._id}`;
                }
              }
            });
            agentAlertNotifs.current.set(alertData.id, { convId: conv._id, notifId: routeAlert.id });
          }
        }

        // ── Limpieza automática de alertas ya atendidas ─────────────────────────
        // Handoff: la conversación salió de handoff (se atendió, se reactivó el
        // bot, expiró la espera o se eliminó la conversación).
        for (const [convId, notificationId] of [...handoffAlertIds.current.entries()]) {
          const conv = convList.find((c: any) => c._id === convId);
          if (!conv || conv.botState !== 'handoff' || conv.handoffDismissed) {
            removeNotification(notificationId);
            handoffAlertIds.current.delete(convId);
            if (!hasAttentionFor(convId)) {
              closeDesktopNotification(attentionDesktopTag(convId));
            }
          }
        }

        // Cambio de ruta: otro agente atendió la conversación (dismissed), la
        // alerta fue reemplazada por una nueva o la conversación ya no existe.
        for (const [alertId, info] of [...agentAlertNotifs.current.entries()]) {
          const conv = convList.find((c: any) => c._id === info.convId);
          const alert = conv?.agentAlert;
          if (!conv || alert?.id !== alertId || alert?.dismissed) {
            removeNotification(info.notifId);
            agentAlertNotifs.current.delete(alertId);
            if (!hasAttentionFor(info.convId)) {
              closeDesktopNotification(attentionDesktopTag(info.convId));
            }
          }
        }

        // Lead: la conversación salió del listado (eliminada).
        for (const [convId, notificationId] of [...leadAlertIds.current.entries()]) {
          if (!convList.some((c: any) => c._id === convId)) {
            removeNotification(notificationId);
            leadAlertIds.current.delete(convId);
            if (!hasAttentionFor(convId)) {
              closeDesktopNotification(attentionDesktopTag(convId));
            }
          }
        }
      } catch (error: any) {
        const status = error?.response?.status;
        // Sesión no válida/expirada: dejamos de consultar para no bombardear la API con 401.
        if (status === 401 || status === 403) {
          stopPolling();
        } else if (status === 429) {
          // Rate limit: espaciamos el siguiente intento a 60 segundos.
          if (interval) clearInterval(interval);
          interval = startPolling(60000);
        } else {
          console.error('Error checking new messages:', error);
        }
      } finally {
        checking = false;
      }
    };

    interval = startPolling();
    checkNewMessages();

    const onVisibility = () => {
      if (!document.hidden) {
        checkNewMessages();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Cleanup al desmontar o al cambiar el usuario (login/logout)
    return () => {
      stopped = true;
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user]);

  return (
    <NotificationContext.Provider value={{
      notifications,
      addNotification,
      markAsRead,
      markAllAsRead,
      removeNotification,
      clearNotifications,
      dismissHandoffAlert,
      markConversationAttended,
      unreadCount,
      soundEnabled,
      desktopEnabled,
      desktopPermission,
      setSoundEnabled,
      setDesktopEnabled,
      enableDesktopNotifications
    }}>
      {children}

      {/* Aviso para activar notificaciones push en este dispositivo (PWA/celular).
          Sin esto, los mensajes nuevos no llegan si la app está cerrada. */}
      {showPushBanner && (
        <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-6 sm:w-[26rem] z-[100] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-4 flex items-start gap-3 animate-in slide-in-from-bottom-4 duration-300">
          <div className="w-10 h-10 rounded-xl bg-accent-500/10 text-accent-600 dark:text-accent-400 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-black text-slate-900 dark:text-white">Activa las notificaciones</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              Para recibir alertas de mensajes nuevos en este dispositivo aunque la app esté cerrada, permite las notificaciones.
            </p>
            <div className="flex items-center gap-2 mt-3">
              <button
                onClick={() => { void handleEnablePush(); }}
                className="px-4 py-2 rounded-lg bg-accent-500 hover:bg-accent-600 text-white text-xs font-black transition-colors"
              >
                Activar
              </button>
              <button
                onClick={dismissPushBanner}
                className="px-4 py-2 rounded-lg text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
              >
                Ahora no
              </button>
            </div>
          </div>
          <button
            onClick={dismissPushBanner}
            className="text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-slate-400 transition-colors shrink-0"
            aria-label="Cerrar aviso"
          >
            ✕
          </button>
        </div>
      )}
    </NotificationContext.Provider>
  );
};

// =============================================================================
// COMPONENTE DE CAMPANA DE NOTIFICACIONES
// =============================================================================

/**
 * Componente de campana de notificaciones para el header
 * - Muestra contador de notificaciones no leídas
 * - Despliega dropdown con lista de notificaciones
 * - Permite interactuar con notificaciones individuales
 */
export const NotificationBell: React.FC = () => {
  const { notifications, markAsRead, markAllAsRead, clearNotifications, unreadCount } = useNotifications();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  /**
   * Maneja el click en una notificación
   * - Marca como leída
   * - Ejecuta acción si existe
   * - Cierra el dropdown
   */
  const handleNotificationClick = (notification: any) => {
    markAsRead(notification.id);
    if (notification.action) {
      notification.action.onClick();
    }
    setIsOpen(false);
  };

  return (
    <div className="relative" ref={ref}>
      {/* Botón de la campana */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="p-2 rounded-lg text-slate-500 hover:bg-white dark:hover:bg-[#242424] hover:text-slate-700 dark:hover:text-slate-300 transition-all relative"
        aria-label={`Notificaciones${unreadCount > 0 ? ` (${unreadCount} no leídas)` : ''}`}
      >
        <Bell className="w-4 h-4" />
        
        {/* Badge de contador */}
        {unreadCount > 0 && (
          <span 
            className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-xs rounded-full flex items-center justify-center font-bold animate-pulse"
            aria-label={`${unreadCount} notificaciones no leídas`}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown de notificaciones */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-gray-900 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200">
          {/* Cabecera del dropdown */}
          <div className="p-4 border-b border-gray-200 dark:border-gray-800">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-gray-900 dark:text-white text-sm">
                Notificaciones
              </h3>
              <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                {unreadCount} no leídas
              </span>
            </div>
          </div>
          
          {/* Lista de notificaciones */}
          {notifications.length > 0 ? (
            <div className="max-h-96 overflow-y-auto">
              {notifications.slice(0, 10).map((notification) => (
                <div
                  key={notification.id}
                  onClick={() => handleNotificationClick(notification)}
                  className={`p-4 border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors cursor-pointer ${
                    !notification.read ? 'bg-blue-50/50 dark:bg-blue-900/10' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Icono según tipo */}
                    <div className="mt-0.5">
                      {notification.type === 'success' && <CheckCircle className="w-4 h-4 text-accent-500" />}
                      {notification.type === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-500" />}
                      {notification.type === 'error' && <AlertTriangle className="w-4 h-4 text-red-500" />}
                      {notification.type === 'info' && <Info className="w-4 h-4 text-blue-500" />}
                    </div>
                    
                    {/* Contenido de la notificación */}
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-gray-900 dark:text-white text-sm">
                        {notification.title}
                      </p>
                      <p className="text-gray-600 dark:text-gray-300 text-xs mt-1">
                        {notification.message}
                      </p>
                      <p className="text-gray-400 dark:text-gray-500 text-xs mt-2">
                        {notification.timestamp.toLocaleTimeString('es-ES', {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </p>
                      
                      {/* Botón de acción solo mientras la alerta esté sin leer */}
                      {notification.action && !notification.read && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            notification.action!.onClick();
                          }}
                          className="mt-2 text-xs font-black text-accent-500 hover:text-accent-600 transition-colors"
                        >
                          {notification.action.label}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-8 text-center">
              <div className="w-12 h-12 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-3">
                <Bell className="w-6 h-6 text-gray-400" />
              </div>
              <p className="text-gray-500 dark:text-gray-400 text-sm font-medium">
                No tienes notificaciones
              </p>
              <p className="text-gray-400 dark:text-gray-500 text-xs mt-1">
                Las notificaciones aparecerán aquí
              </p>
            </div>
          )}
          
          {/* Acción global */}
          {notifications.length > 0 && (
            <div className="p-3 border-t border-gray-200 dark:border-gray-800 flex items-center gap-2">
              <button
                onClick={() => {
                  markAllAsRead();
                }}
                className="flex-1 py-2 text-xs font-black text-accent-500 hover:text-accent-600 transition-colors"
              >
                Marcar todas como leídas
              </button>
              <button
                onClick={() => {
                  clearNotifications();
                  setIsOpen(false);
                }}
                className="flex-1 py-2 text-xs font-black text-red-500 hover:text-red-600 transition-colors"
              >
                Limpiar
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* =============================================================================
   FIN DEL NOTIFICATION CONTEXT
   ============================================================================= */
