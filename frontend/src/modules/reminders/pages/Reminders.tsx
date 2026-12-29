import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Send, Play, Pause, Trash2, Eye, Plus, Bell, RefreshCw, AlertTriangle,
  Clock, RotateCcw, Calendar, Download, X, Users, LayoutGrid,
  MessageSquare, Search, MoreVertical, FileSpreadsheet, CheckCircle2,
  XCircle, AlertCircle, Reply, Filter, Banknote
} from 'lucide-react';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageBody } from '../../../components/layout/PageBody';
import { DataTable } from '../../../components/ui/DataTable';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Loader } from '../../../components/ui/Loader';
import { PopupHeaderAccent } from '../../../components/ui/Modal';
import { HeaderButton } from '../../../components/ui/HeaderButton';
import { CountBadge } from '../../../components/ui/CountBadge';
import { KebabMenu } from '../../../components/ui/KebabMenu';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { SearchBar } from '../../../components/ui/SearchBar';
import { Dropdown } from '../../../components/ui/Dropdown';
import { ViewToggle, ViewMode } from '../../../components/ui/ViewToggle';
import { useNotifications } from '../../../contexts/NotificationContext';
import { CreateReminderModal } from '../components/CreateReminderModal';
import {
  getReminders, getReminder, sendReminder, pauseReminder, resumeReminder,
  deleteReminder, cancelReminder, exportReminderExcel, exportGeneralRemindersExcel,
  getAllReminderContacts, getReminderReplies, ReminderReply,
  findConversationByPhone, getReminderStats, ReminderStats,
} from '../../../services/api';

interface Reminder {
  id: string;
  name: string;
  message_template: string;
  whatsapp_connection_id: string | null;
  status: string;
  schedule_type: string;
  scheduled_at: string | null;
  recurring_cron: string | null;
  delay_ms: number;
  total: number;
  sent: number;
  failed: number;
  last_sent_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

interface ReminderDetail extends Reminder {
  contacts: Array<{
    id: string;
    phone: string;
    variables: Record<string, string>;
    status: string;
    error_message: string | null;
    sent_at: string | null;
    delivered_at?: string | null;
    read_at?: string | null;
    delivery_status?: string | null;
  }>;
  count: number;
  logs: Array<{
    id: string;
    total_sent: number;
    total_failed: number;
    started_at: string;
    finished_at: string | null;
  }>;
}

const reminderStatusMeta: Record<string, { variant: string; label: string }> = {
  draft: { variant: 'default', label: 'Borrador' },
  scheduled: { variant: 'primary', label: 'Programado' },
  sending: { variant: 'info', label: 'Enviando' },
  paused: { variant: 'warning', label: 'Pausado' },
  completed: { variant: 'success', label: 'Completado' },
  cancelled: { variant: 'danger', label: 'Cancelado' },
  failed: { variant: 'danger', label: 'Fallido' },
};

const scheduleTypeMeta: Record<string, { label: string; icon: any }> = {
  now: { label: 'Inmediato', icon: Send },
  once: { label: 'Una vez', icon: Calendar },
  recurring: { label: 'Recurrente', icon: RotateCcw },
};

const statusTone: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-400',
  scheduled: 'bg-blue-500/10 text-blue-500',
  sending: 'bg-accent-500/10 text-accent-500',
  paused: 'bg-amber-500/10 text-amber-500',
  completed: 'bg-emerald-500/10 text-emerald-500',
  cancelled: 'bg-slate-100 text-slate-400 dark:bg-slate-700/50',
  failed: 'bg-red-500/10 text-red-500',
};

const LIMA_TIME_ZONE = 'America/Lima';

// Fecha/hora siempre en hora de Perú, sin importar la zona horaria del navegador.
const formatLimaDateTime = (iso?: string | null, opts?: { short?: boolean }): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA_TIME_ZONE,
    day: '2-digit',
    month: opts?.short ? 'short' : '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
};

const META_ERROR_HINTS: Record<string, { title: string; detail: string }> = {
  '131048': {
    title: 'Límite de envíos / Spam alcanzado',
    detail: 'Meta bloqueó temporalmente el envío por enviar demasiados mensajes rápido o por baja interacción. Aumenta la pausa entre mensajes o espera unas horas.',
  },
  '131049': {
    title: 'Bloqueado por protección de ecosistema Meta',
    detail: 'WhatsApp no entregó el mensaje porque este contacto ya recibió muchas plantillas de marketing sin responder o interactúa poco. No es un error del número.',
  },
  '131026': {
    title: 'Número sin WhatsApp o no válido',
    detail: 'El número no tiene WhatsApp activo, no aceptó los términos de Meta o está mal escrito.',
  },
  '131047': {
    title: 'Ventana de 24 horas cerrada',
    detail: 'Pasaron más de 24h desde el último mensaje del cliente. Para volver a escribirle debes usar una plantilla aprobada.',
  },
  '131050': {
    title: 'El usuario bloqueó mensajes de marketing',
    detail: 'El contacto eligió no recibir mensajes promocionales de empresas en WhatsApp.',
  },
  '131056': {
    title: 'Límite por contacto alcanzado',
    detail: 'Se enviaron demasiados mensajes seguidos a este mismo número en poco tiempo.',
  },
  '130429': {
    title: 'Límite de velocidad de la API',
    detail: 'Se enviaron demasiados mensajes por segundo desde tu cuenta de WhatsApp Business.',
  },
  '131031': {
    title: 'Cuenta restringida o bloqueada',
    detail: 'Tu cuenta de WhatsApp Business tiene una restricción activa en Meta Business Suite.',
  },
  '132000': {
    title: 'Faltan variables en la plantilla',
    detail: 'La cantidad de parámetros enviados no coincide con los campos {{1}}, {{2}}... de la plantilla.',
  },
  '132001': {
    title: 'Plantilla no encontrada o no aprobada',
    detail: 'La plantilla fue eliminada, pausada o el idioma seleccionado no coincide con el aprobado en Meta.',
  },
  '132015': {
    title: 'Plantilla pausada por baja calidad',
    detail: 'Meta pausó temporalmente esta plantilla por reportes o baja interacción de usuarios.',
  },
  '133010': {
    title: 'Teléfono de empresa no registrado',
    detail: 'El número emisor no está registrado o activo en WhatsApp Cloud API.',
  },
};

const formatMetaError = (rawError: string): { title: string; detail: string; raw: string } | null => {
  const codeMatch = rawError.match(/\b(13\d{4})\b/);
  if (codeMatch && META_ERROR_HINTS[codeMatch[1]]) {
    return { ...META_ERROR_HINTS[codeMatch[1]], raw: rawError };
  }
  const lower = rawError.toLowerCase();
  if (lower.includes('spam rate limit')) {
    return { ...META_ERROR_HINTS['131048'], raw: rawError };
  }
  if (lower.includes('healthy ecosystem')) {
    return { ...META_ERROR_HINTS['131049'], raw: rawError };
  }
  if (lower.includes('re-engagement') || lower.includes('24 hour')) {
    return { ...META_ERROR_HINTS['131047'], raw: rawError };
  }
  if (lower.includes('not a valid whatsapp') || lower.includes('incapable of receiving')) {
    return { ...META_ERROR_HINTS['131026'], raw: rawError };
  }
  return null;
};

type DeliveryState = 'failed' | 'sent' | 'pending';

const getDeliveryState = (c: {
  status?: string | null;
  delivery_status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
}): DeliveryState => {
  const deliveryStatus = String(c.delivery_status || '').toLowerCase();
  if (c.status === 'failed' || deliveryStatus === 'failed') return 'failed';
  if (
    c.status === 'sent' ||
    deliveryStatus === 'sent' ||
    deliveryStatus === 'delivered' ||
    deliveryStatus === 'read' ||
    !!c.delivered_at ||
    !!c.read_at
  ) {
    return 'sent';
  }
  return 'pending';
};

const scheduleDetail = (r: Reminder): string | null => {
  const fmt = (iso: string) => formatLimaDateTime(iso, { short: true });
  if (r.schedule_type === 'once' && r.scheduled_at) return `Programado: ${fmt(r.scheduled_at)}`;
  if (r.schedule_type === 'recurring') {
    return r.next_run_at ? `Próx. envío: ${fmt(r.next_run_at)}` : 'Se repite periódicamente';
  }
  if (r.schedule_type === 'now') return 'Envío inmediato';
  return null;
};

export const Reminders = () => {
  const { addNotification } = useNotifications();
  const navigate = useNavigate();
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [detail, setDetail] = useState<ReminderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [openingChatPhone, setOpeningChatPhone] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [detailTab, setDetailTab] = useState<'resumen' | 'contactos'>('resumen');
  const [contactFilter, setContactFilter] = useState('');
  const [contactStatusFilter, setContactStatusFilter] = useState<'all' | 'sent' | 'failed' | 'pending' | 'replied' | 'no_reply'>('all');
  const [replies, setReplies] = useState<Record<string, ReminderReply>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterSchedule, setFilterSchedule] = useState('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportingGeneral, setExportingGeneral] = useState(false);
  const [globalStats, setGlobalStats] = useState<ReminderStats | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const detailRef = useRef<ReminderDetail | null>(null);
  const repliesAtRef = useRef(0);
  // Identifica la peticion de detalle vigente: evita que una carga lenta
  // vuelva a abrir el popup despues de cerrarlo.
  const detailRequestRef = useRef(0);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  const closeDetail = useCallback(() => {
    detailRequestRef.current += 1;
    detailRef.current = null;
    setDetail(null);
    setDetailLoading(false);
    setShowMenu(false);
  }, []);

  const openContactChat = async (phone: string, conversationId?: string | null) => {
    if (conversationId) {
      navigate(`/conversations/${conversationId}`);
      return;
    }
    setOpeningChatPhone(phone);
    try {
      const found = await findConversationByPhone(phone);
      navigate(found ? `/conversations/${found}` : '/conversations');
    } finally {
      setOpeningChatPhone(null);
    }
  };

  const replyStats = useMemo(() => {
    if (!detail) return { replied: 0, noReply: 0 };
    let replied = 0;
    let noReply = 0;
    detail.contacts.forEach((c) => {
      if (getDeliveryState(c) !== 'sent') return;
      if (replies[c.phone]?.replied) replied++;
      else noReply++;
    });
    return { replied, noReply };
  }, [detail, replies]);

  const contactStats = useMemo(() => {
    if (!detail) return { complete: false, total: 0, sent: 0, failed: 0, pending: 0, replied: 0, noReply: 0 };
    let sent = 0;
    let failed = 0;
    let pending = 0;
    let replied = 0;
    let noReply = 0;
    detail.contacts.forEach((c) => {
      const state = getDeliveryState(c);
      if (state === 'failed') failed++;
      else if (state === 'sent') {
        sent++;
        if (replies[c.phone]?.replied) replied++;
        else noReply++;
      } else {
        pending++;
      }
    });
    return {
      complete: detail.contacts.length >= detail.total,
      total: detail.contacts.length,
      sent,
      failed,
      pending,
      replied,
      noReply,
    };
  }, [detail, replies]);

  // Si el detalle cargó todos los contactos usamos sus estados reales; si no,
  // caemos a los contadores del recordatorio.
  const stats = contactStats.complete
    ? contactStats
    : {
        complete: false,
        total: detail?.total ?? 0,
        sent: detail?.sent ?? 0,
        failed: detail?.failed ?? 0,
        pending: Math.max((detail?.total ?? 0) - (detail?.sent ?? 0) - (detail?.failed ?? 0), 0),
        replied: replyStats.replied,
        noReply: replyStats.noReply,
      };

  const filteredContacts = useMemo(() => {
    if (!detail) return [];
    return detail.contacts.filter((c) => {
      const search = contactFilter.trim().toLowerCase();
      const matchesSearch =
        !search ||
        c.phone.toLowerCase().includes(search) ||
        (c.variables && JSON.stringify(c.variables).toLowerCase().includes(search));
      const state = getDeliveryState(c);
      const matchesStatus =
        contactStatusFilter === 'all' ||
        state === contactStatusFilter ||
        (contactStatusFilter === 'replied' && state === 'sent' && !!replies[c.phone]?.replied) ||
        (contactStatusFilter === 'no_reply' && state === 'sent' && !replies[c.phone]?.replied);
      return matchesSearch && matchesStatus;
    });
  }, [detail, contactFilter, contactStatusFilter, replies]);

  const reminderStats = useMemo(() => {
    const totalContacts = reminders.reduce((acc, r) => acc + (r.total || 0), 0);
    const sent = reminders.reduce((acc, r) => acc + (r.sent || 0), 0);
    const failed = reminders.reduce((acc, r) => acc + (r.failed || 0), 0);
    const active = reminders.filter((r) => r.status === 'sending' || r.status === 'scheduled' || r.status === 'paused').length;
    return {
      totalContacts,
      sent,
      failed,
      pending: Math.max(totalContacts - sent - failed, 0),
      active,
      deliveryRate: totalContacts > 0 ? Math.round((sent / totalContacts) * 100) : 0,
    };
  }, [reminders]);

  const hasActiveSend = useCallback((list: Reminder[]) => {
    return list.some((r) => r.status === 'sending' || r.status === 'paused');
  }, []);

  const statsFetchedAtRef = useRef(0);

  const loadStats = useCallback(async (force = false) => {
    // El endpoint recorre todos los contactos; se refresca como máximo cada 15s.
    if (!force && Date.now() - statsFetchedAtRef.current < 15000) return;
    statsFetchedAtRef.current = Date.now();
    try {
      setGlobalStats(await getReminderStats());
    } catch {
      // Las cards son complementarias; si fallan no bloquean la vista.
    }
  }, []);

  const loadReminders = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    loadStats(!silent);
    try {
      const rows = await getReminders();
      const list = Array.isArray(rows) ? rows : [];
      setReminders(list);

      // Si el modal de detalle está abierto, refrescamos en tiempo real sus datos y contactos
      if (detailRef.current) {
        const openId = detailRef.current.id;
        const requestId = detailRequestRef.current;
        try {
          const staleReplies = Date.now() - repliesAtRef.current > 15000;
          const [freshDetail, replyMap] = await Promise.all([
            getReminder(openId),
            staleReplies ? getReminderReplies(openId) : Promise.resolve(null),
          ]);
          // Si se cerró el popup o se abrió otro mientras respondía, no lo reabrimos.
          const stillOpen = detailRequestRef.current === requestId && detailRef.current?.id === openId;
          if (replyMap && stillOpen) {
            repliesAtRef.current = Date.now();
            setReplies(replyMap);
          }
          if (freshDetail && stillOpen) {
            setDetail(freshDetail);
            detailRef.current = freshDetail;
          }
        } catch {
          // ignore silent poll error
        }
      }

      const active = hasActiveSend(list);
      if (active && !pollRef.current) {
        pollRef.current = setInterval(() => loadReminders(true), 1200);
      } else if (!active && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    } catch (err) {
      console.error('Failed to load reminders:', err);
    } finally {
      setLoading(false);
    }
  }, [hasActiveSend, loadStats]);

  useEffect(() => {
    loadReminders();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadReminders]);

  const openDetail = async (reminder: Reminder) => {
    const requestId = ++detailRequestRef.current;
    const placeholder = { ...reminder, contacts: [], count: 0, logs: [] };
    setDetail(placeholder);
    detailRef.current = placeholder;
    setDetailLoading(true);
    setContactStatusFilter('all');
    setContactFilter('');
    setReplies({});
    try {
      const [row, replyMap] = await Promise.all([
        getReminder(reminder.id),
        getReminderReplies(reminder.id),
      ]);
      // Si el usuario cerro el popup (o abrio otro) mientras cargaba, ignoramos la respuesta.
      if (detailRequestRef.current !== requestId) return;
      repliesAtRef.current = Date.now();
      setReplies(replyMap);
      setDetail(row);
      detailRef.current = row;
      if (Array.isArray(row.contacts) && row.contacts.length > 0 && row.status !== 'sending' && row.status !== 'paused') {
        const syncedSent = row.contacts.filter((c: any) => c.status === 'sent' || !!c.read_at || !!c.delivered_at).length;
        const syncedFailed = row.contacts.filter((c: any) => c.status === 'failed').length;
        setReminders((prev) =>
          prev.map((r) => (r.id === row.id ? { ...r, sent: syncedSent, failed: syncedFailed } : r))
        );
      }
    } catch (err: any) {
      if (detailRequestRef.current === requestId) {
        // Solo cerrar si el recordatorio ya no existe; en errores transitorios
        // (timeout, red, Supabase lento) mantener el popup: el polling de
        // loadReminders vuelve a pedir el detalle y lo completa solo.
        if (err?.response?.status === 404) {
          setDetail(null);
          detailRef.current = null;
        } else {
          setDetailLoading(false);
        }
      }
    } finally {
      if (detailRequestRef.current === requestId) setDetailLoading(false);
    }
  };

  const handleSend = async (reminder: Reminder) => {
    try {
      await sendReminder(reminder.id);
      addNotification({ type: 'success', title: 'Enviando', message: `Recordatorio "${reminder.name}" iniciado.` });
      await loadReminders(true);
      if (detail?.id === reminder.id) openDetail(reminder);
    } catch (err: any) {
      addNotification({ type: 'error', title: 'Error', message: err?.response?.data?.error || 'No se pudo iniciar el envío.' });
    }
  };

  const handlePause = async (reminder: Reminder) => {
    try {
      await pauseReminder(reminder.id);
      addNotification({ type: 'warning', title: 'Envío pausado', message: `El recordatorio "${reminder.name}" fue pausado.` });
      await loadReminders(true);
      if (detail?.id === reminder.id) openDetail(reminder);
    } catch (err: any) {
      addNotification({ type: 'error', title: 'Error', message: err?.response?.data?.error || 'No se pudo pausar el envío.' });
    }
  };

  const handleResume = async (reminder: Reminder) => {
    try {
      await resumeReminder(reminder.id);
      addNotification({ type: 'success', title: 'Enviando', message: `El recordatorio "${reminder.name}" se reanudó.` });
      await loadReminders(true);
      if (detail?.id === reminder.id) openDetail(reminder);
    } catch (err: any) {
      addNotification({ type: 'error', title: 'Error', message: err?.response?.data?.error || 'No se pudo reanudar el envío.' });
    }
  };

  const handleCancel = async (reminder: Reminder) => {
    try {
      await cancelReminder(reminder.id);
      addNotification({ type: 'success', title: 'Cancelado', message: `Se canceló "${reminder.name}".` });
      await loadReminders(true);
      if (detail?.id === reminder.id) openDetail(reminder);
    } catch (err) {
      addNotification({ type: 'error', title: 'Error', message: 'No se pudo cancelar el recordatorio.' });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteReminder(deleteTarget.id);
      setReminders((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      if (detail?.id === deleteTarget.id) closeDetail();
      addNotification({ type: 'success', title: 'Recordatorio eliminado', message: `Se eliminó "${deleteTarget.name}".` });
    } catch (err) {
      addNotification({ type: 'error', title: 'Error', message: 'No se pudo eliminar el recordatorio.' });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  // Descarga de Excel individual
  const handleExportExcel = async (reminder: Reminder | ReminderDetail) => {
    setExportingId(reminder.id);
    try {
      await exportReminderExcel(reminder.id, reminder.name);
      addNotification({
        type: 'success',
        title: 'Reporte Excel generado',
        message: `Reporte de "${reminder.name}" descargado con éxito.`,
      });
    } catch (err) {
      addNotification({
        type: 'error',
        title: 'Error de exportación',
        message: 'No se pudo generar el reporte en Excel.',
      });
    } finally {
      setExportingId(null);
    }
  };

  // Descarga de Excel consolidado general
  const handleExportGeneral = async () => {
    setExportingGeneral(true);
    try {
      await exportGeneralRemindersExcel();
      addNotification({
        type: 'success',
        title: 'Reporte General generado',
        message: 'Reporte consolidado de todos los recordatorios descargado en Excel.',
      });
    } catch (err) {
      addNotification({
        type: 'error',
        title: 'Error de exportación',
        message: 'No se pudo generar el reporte general.',
      });
    } finally {
      setExportingGeneral(false);
    }
  };

  // Exportar PDF completo
  const handleExportPdf = async (reminder: ReminderDetail) => {
    const statusInfo = reminderStatusMeta[reminder.status] || { label: reminder.status };
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      addNotification({ type: 'error', title: 'Error', message: 'No se pudo abrir la ventana de impresión. Revisa los permisos del navegador.' });
      return;
    }

    let contactsToExport = reminder.contacts;
    if (reminder.total > reminder.contacts.length) {
      try {
        const all = await getAllReminderContacts(reminder.id);
        if (Array.isArray(all) && all.length > 0) {
          contactsToExport = all;
        }
      } catch (e) {
        console.warn('Could not fetch full contacts for PDF export:', e);
      }
    }

    const repliesMap = await getReminderReplies(reminder.id);

    const rows = contactsToExport.map((c, i) => {
      const isSent = c.status === 'sent';
      const isFailed = c.status === 'failed';
      const statusText = isSent ? 'ENTREGADO' : isFailed ? 'FALLIDO' : (c.status || 'PENDIENTE').toUpperCase();
      const statusColor = isSent ? '#16a34a' : isFailed ? '#dc2626' : '#d97706';
      const reply = repliesMap[c.phone];
      const replyText = !isSent ? '—' : (reply?.replied ? 'SÍ' : 'NO');
      const replyColor = !isSent ? '#94a3b8' : (reply?.replied ? '#0284c7' : '#94a3b8');
      const vars = (c.variables && typeof c.variables === 'object') ? c.variables : {};
      const dni = Object.entries(vars).find(([k]) => /dni/i.test(k))?.[1] ?? '';
      const placa = Object.entries(vars).find(([k]) => /placa/i.test(k))?.[1] ?? '';
      const keyVarsStr = dni || placa ? `DNI: ${dni || '—'} | Placa: ${placa || '—'}` : '—';

      return `
        <tr>
          <td style="width: 25px; text-align: center; color: #64748b;">${i + 1}</td>
          <td style="font-family: monospace; font-weight: bold;">${c.phone}</td>
          <td><span style="color: ${statusColor}; font-weight: bold; font-size: 11px;">${statusText}</span></td>
          <td><span style="color: ${replyColor}; font-weight: bold; font-size: 11px;">${replyText}</span></td>
          <td>${formatLimaDateTime(c.sent_at)}</td>
          <td style="font-size: 11px; color: #475569;">${keyVarsStr}</td>
          <td style="font-size: 11px; color: ${isFailed ? '#dc2626' : '#64748b'};">${c.error_message || (isSent ? 'Entregado con éxito' : '—')}</td>
        </tr>`;
    }).join('');

    const successPct = reminder.total > 0 ? Math.round((reminder.sent / reminder.total) * 100) : 0;

    printWindow.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Reporte de Recordatorio – ${reminder.name}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 30px; color: #1e293b; font-size: 12px; }
    h1 { font-size: 20px; margin: 0 0 4px; color: #0f172a; }
    .sub { color: #64748b; font-size: 12px; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; }
    .card label { font-size: 10px; text-transform: uppercase; color: #94a3b8; font-weight: 700; display: block; }
    .card p { margin: 4px 0 0; font-size: 14px; font-weight: 700; color: #0f172a; }
    .msg { background: #f1f5f9; border-left: 4px solid #6366f1; padding: 12px 16px; border-radius: 0 8px 8px 0; margin-bottom: 20px; font-size: 12px; white-space: pre-wrap; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 10px; }
    th { text-align: left; background: #f1f5f9; padding: 8px 10px; font-size: 10px; color: #475569; text-transform: uppercase; border-bottom: 2px solid #cbd5e1; }
    td { padding: 7px 10px; border-bottom: 1px solid #e2e8f0; }
    tr:nth-child(even) { background-color: #fafbfc; }
    .footer { margin-top: 28px; font-size: 10px; color: #94a3b8; text-align: right; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  </style>
</head>
<body>
  <h1>${reminder.name}</h1>
  <p class="sub">Reporte generado el ${formatLimaDateTime(new Date().toISOString())}</p>
  <div class="grid">
    <div class="card"><label>Estado</label><p>${statusInfo.label}</p></div>
    <div class="card"><label>Total Contactos</label><p>${reminder.total}</p></div>
    <div class="card"><label>Entregados / Éxito</label><p style="color: #16a34a;">${reminder.sent} (${successPct}%)</p></div>
    <div class="card"><label>Fallidos / Errores</label><p style="color: #dc2626;">${reminder.failed}</p></div>
  </div>
  <p style="font-size:11px;font-weight:700;color:#475569;margin-bottom:6px;text-transform:uppercase;">Plantilla / Mensaje Enviado</p>
  <div class="msg">${reminder.message_template}</div>
  <p style="font-size:11px;font-weight:700;color:#475569;margin-bottom:6px;text-transform:uppercase;">Detalle de Contactos y Estado de Entrega (${contactsToExport.length})</p>
  <table>
    <thead>
      <tr>
        <th style="width: 25px;">#</th>
        <th>Teléfono</th>
        <th>Estado de Entrega</th>
        <th>¿Respondió?</th>
        <th>Fecha y Hora</th>
        <th>DNI / Placa</th>
        <th>Motivo / Detalle</th>
      </tr>
    </thead>
    <tbody>${rows || '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:20px;">Sin contactos</td></tr>'}</tbody>
  </table>
  <div class="footer">Generado por Sparktree SaaS &bull; ID: ${reminder.id}</div>
  <script>window.onload = () => { window.print(); window.onafterprint = () => window.close(); };<\/script>
</body>
</html>`);
    printWindow.document.close();
  };

  const statusVariant = (status: string) => (reminderStatusMeta[status]?.variant as any) || 'default';
  const canSend = (r: Reminder) => r.status !== 'sending' && r.total > 0;

  const columns = [
    {
      key: 'name',
      header: 'Recordatorio',
      render: (v: string, row: Reminder) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${statusTone[row.status] || statusTone.draft}`}>
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white truncate leading-tight">{v}</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] text-slate-400">
                  {new Date(row.created_at).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <StatusBadge status={row.status} variant={statusVariant(row.status)} />
                {row.schedule_type && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-accent-500/10 text-accent-600 dark:text-accent-400">
                    {scheduleTypeMeta[row.schedule_type]?.label || row.schedule_type}
                  </span>
                )}
              </div>
              {scheduleDetail(row) && (
                <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 truncate max-w-[280px]" title={scheduleDetail(row) || ''}>
                  {scheduleDetail(row)}
                </p>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'progress',
      header: 'Progreso y Entrega',
      render: (_v: unknown, row: Reminder) => {
        const pct = row.total > 0 ? Math.min(100, Math.round(((row.sent + row.failed) / row.total) * 100)) : 0;
        const isSending = row.status === 'sending';
        const allFailed = row.failed > 0 && row.sent === 0;
        return (
          <div className="w-40">
            <div className="flex justify-between text-[10px] font-bold mb-1">
              <span className="text-slate-500 dark:text-slate-400">
                {row.sent}/{row.total} enviados
                {row.failed > 0 && <span className="text-red-500 font-bold"> · {row.failed} fallidos</span>}
              </span>
              <span className={`${isSending ? 'text-accent-400' : allFailed ? 'text-red-400' : 'text-emerald-500'} transition-colors duration-300`}>
                {pct}%
              </span>
            </div>
            <div className={`h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden ${isSending ? 'progress-bar-glow' : ''}`}>
              <div
                className={`h-full rounded-full transition-all duration-700 ease-out ${isSending ? 'progress-bar-active' : ''
                  } ${allFailed
                    ? 'bg-gradient-to-r from-red-500 to-red-400'
                    : pct === 100
                      ? 'bg-gradient-to-r from-emerald-500 to-emerald-400'
                      : 'bg-gradient-to-r from-accent-500 via-accent-400 to-accent-600'
                  }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            {(row.sent > 0 || row.failed > 0) && (
              <div className="flex items-center gap-1.5 mt-1.5">
                {row.sent > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                    <CheckCircle2 className="w-3 h-3" />{row.sent} enviados
                  </span>
                )}
                {row.failed > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-red-500/15 text-red-600 dark:text-red-400 text-[10px] font-bold border border-red-500/25">
                    <XCircle className="w-3 h-3" />{row.failed} fallidos
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      className: 'w-12',
      render: (_v: unknown, row: Reminder) => {
        const actions: Array<{
          label: string;
          icon: React.ReactNode;
          onClick: (e: React.MouseEvent) => void;
          variant?: 'default' | 'danger';
          disabled?: boolean;
        }> = [
            { label: 'Ver detalle', icon: <Eye className="w-3.5 h-3.5" />, onClick: () => openDetail(row) },
            {
              label: exportingId === row.id ? 'Descargando...' : 'Descargar Reporte (Excel)',
              icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />,
              onClick: () => handleExportExcel(row),
              disabled: exportingId === row.id,
            },
          ];
        if (row.status === 'sending') {
          actions.push({ label: 'Pausar', icon: <Pause className="w-3.5 h-3.5" />, onClick: () => handlePause(row) });
        } else if (row.status === 'paused') {
          actions.push({ label: 'Reanudar', icon: <Play className="w-3.5 h-3.5" />, onClick: () => handleResume(row) });
        } else {
          actions.push({ label: 'Enviar', icon: <Send className="w-3.5 h-3.5" />, onClick: () => handleSend(row), disabled: !canSend(row) });
        }
        if (row.status !== 'cancelled' && row.status !== 'completed') {
          actions.push({ label: 'Cancelar', icon: <Clock className="w-3.5 h-3.5" />, onClick: () => handleCancel(row) });
        }
        if (row.status !== 'sending' && row.status !== 'paused') {
          actions.push({ label: 'Eliminar', icon: <Trash2 className="w-3.5 h-3.5" />, onClick: () => setDeleteTarget(row), variant: 'danger' });
        }
        return <KebabMenu actions={actions} />;
      },
    },
  ];

  const detailProgress =
    detail && detail.total > 0
      ? Math.min(100, Math.round(((detail.sent + detail.failed) / detail.total) * 100))
      : 0;

  return (
    <PageContainer>
      <PageHeader
        title="Recordatorios"
        description="Envía mensajes automatizados programados a tus contactos y genera reportes de entrega"
        icon={Bell}
        action={
          <div className="flex items-center gap-3">
            <CountBadge count={reminders.length} />
            <button
              onClick={handleExportGeneral}
              disabled={exportingGeneral || reminders.length === 0}
              className="flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-all shadow-sm disabled:opacity-50"
              title="Descargar reporte general de todos los recordatorios en Excel"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
              <span>{exportingGeneral ? 'Exportando...' : 'Reporte General (Excel)'}</span>
            </button>
            <HeaderButton onClick={() => setShowCreate(true)} icon={<Plus className="w-4 h-4" />}>
              Nuevo Recordatorio
            </HeaderButton>
          </div>
        }
      />
      <PageBody>
        <div className="bg-white dark:bg-dark-card rounded-xl border border-slate-100 dark:border-slate-800/50 shadow-sm overflow-hidden p-6">
          {/* ── Resumen global ── */}
          {(() => {
            const fmtNum = (n: number) => (n ?? 0).toLocaleString('es-PE');
            const fmtSoles = (n: number) =>
              `S/ ${(n ?? 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            return (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-6">
                {/* Filtro automático */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    <Filter className="w-3 h-3" /> Filtro automático
                  </div>
                  <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                    {globalStats ? fmtNum(globalStats.validNumbers) : '—'}
                    <span className="text-[10px] font-bold text-slate-400 ml-1.5">válidos</span>
                  </p>
                  <p className="text-[10px] text-red-500/90 mt-0.5">
                    {globalStats ? `${fmtNum(globalStats.invalidNumbers)} inválidos` : 'cargando…'}
                  </p>
                </div>

                {/* Recordatorios */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    <Bell className="w-3 h-3" /> Recordatorios
                  </div>
                  <p className="text-xl font-black text-slate-900 dark:text-white mt-1">
                    {globalStats ? fmtNum(globalStats.totalReminders) : reminders.length}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {globalStats ? `${globalStats.scheduledReminders} programados` : `${reminderStats.active} activos o programados`}
                  </p>
                </div>

                {/* Clientes */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    <Users className="w-3 h-3" /> Clientes
                  </div>
                  <p className="text-xl font-black text-slate-900 dark:text-white mt-1">
                    {globalStats ? fmtNum(globalStats.uniqueClients) : fmtNum(reminderStats.totalContacts)}
                  </p>
                  <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                    {globalStats ? `${fmtNum(globalStats.pending)} pendiente${globalStats.pending === 1 ? '' : 's'} de envío` : `${reminderStats.pending} pendientes de envío`}
                  </p>
                </div>

                {/* Entregados */}
                <div className="p-4 bg-emerald-500/5 border border-emerald-500/20 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                    <CheckCircle2 className="w-3 h-3" /> Entregados
                  </div>
                  <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                    {globalStats ? fmtNum(globalStats.delivered) : fmtNum(reminderStats.sent)}
                  </p>
                  <p className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">
                    {globalStats ? `${globalStats.deliveryRate}% tasa de entrega` : `${reminderStats.deliveryRate}% tasa de entrega`}
                    {globalStats && globalStats.failed > 0 ? ` · ${fmtNum(globalStats.failed)} fallidos` : ''}
                  </p>
                </div>

                {/* Ventas */}
                <div className="p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                    <Banknote className="w-3 h-3" /> Ventas
                  </div>
                  <p className="text-xl font-black text-blue-600 dark:text-blue-400 mt-1">
                    {globalStats ? fmtSoles(globalStats.salesTotal) : '—'}
                  </p>
                  <p className="text-[10px] text-blue-600/80 dark:text-blue-400/80 mt-0.5">
                    {globalStats ? `${fmtNum(globalStats.vehicles)} vehículos` : 'según columnas del Excel'}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* ── Barra de filtros unificada ── */}
          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <SearchBar
              placeholder="Buscar recordatorio por nombre..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <div className="flex items-center gap-2 shrink-0">
              <Dropdown
                value={filterStatus}
                onChange={setFilterStatus}
                options={[
                  { value: 'all', label: 'Todos los Estados' },
                  { value: 'draft', label: 'Borrador' },
                  { value: 'scheduled', label: 'Programado' },
                  { value: 'sending', label: 'Enviando' },
                  { value: 'paused', label: 'Pausado' },
                  { value: 'completed', label: 'Completado' },
                  { value: 'cancelled', label: 'Cancelado' },
                ]}
              />
              <Dropdown
                value={filterSchedule}
                onChange={setFilterSchedule}
                options={[
                  { value: 'all', label: 'Todos los Tipos' },
                  { value: 'now', label: 'Inmediato' },
                  { value: 'once', label: 'Una vez' },
                  { value: 'recurring', label: 'Recurrente' },
                ]}
              />
              <ViewToggle value={viewMode} onChange={setViewMode} />
            </div>
          </div>

          {(() => {
            const filtered = reminders.filter((r) => {
              const matchesSearch = !searchTerm || r.name.toLowerCase().includes(searchTerm.toLowerCase());
              const matchesStatus = filterStatus === 'all' || r.status === filterStatus;
              const matchesSchedule = filterSchedule === 'all' || r.schedule_type === filterSchedule;
              return matchesSearch && matchesStatus && matchesSchedule;
            });

            if (filtered.length === 0 && !loading) {
              return (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="p-4 bg-accent-500/10 rounded-2xl mb-4">
                    <Bell className="w-10 h-10 text-accent-500" />
                  </div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white mb-1">
                    {searchTerm || filterStatus !== 'all' || filterSchedule !== 'all'
                      ? 'Sin resultados'
                      : 'Aún no tienes recordatorios'}
                  </h3>
                  <p className="text-xs text-slate-400 max-w-sm mb-5">
                    {searchTerm || filterStatus !== 'all' || filterSchedule !== 'all'
                      ? 'Ajusta los filtros para ver resultados.'
                      : 'Crea recordatorios para enviar mensajes automatizados a tus contactos programadamente o de forma inmediata y exporta sus reportes.'}
                  </p>
                  {!searchTerm && filterStatus === 'all' && filterSchedule === 'all' && (
                    <button
                      onClick={() => setShowCreate(true)}
                      className="flex items-center gap-2 px-5 h-10 bg-gradient-to-r from-accent-500 to-accent-600 text-black text-sm font-black rounded-xl hover:opacity-90 transition-all"
                    >
                      <Plus className="w-4 h-4" /> Crear mi primer recordatorio
                    </button>
                  )}
                </div>
              );
            }

            if (viewMode === 'table') {
              return (
                <DataTable
                  data={filtered}
                  columns={columns}
                  loading={loading}
                  onRowClick={openDetail}
                  emptyMessage="No hay recordatorios disponibles"
                />
              );
            }

            // Grid view
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                {filtered.map((reminder) => {
                  const pct =
                    reminder.total > 0
                      ? Math.min(100, Math.round(((reminder.sent + reminder.failed) / reminder.total) * 100))
                      : 0;
                  const sentPct = reminder.total > 0 ? (reminder.sent / reminder.total) * 100 : 0;
                  const failedPct = reminder.total > 0 ? (reminder.failed / reminder.total) * 100 : 0;
                  const pendingCount = Math.max(0, reminder.total - reminder.sent - reminder.failed);
                  const pendingPct = Math.max(0, 100 - sentPct - failedPct);
                  const ScheduleIcon = scheduleTypeMeta[reminder.schedule_type]?.icon || Bell;
                  return (
                    <div
                      key={reminder.id}
                      onClick={() => openDetail(reminder)}
                      className={`group flex flex-col h-full bg-white dark:bg-slate-800/60 border rounded-2xl p-4 hover:shadow-lg transition-all cursor-pointer ${reminder.failed > 0
                        ? 'border-red-300/70 dark:border-red-500/30 hover:border-red-400/60 hover:shadow-red-500/10'
                        : 'border-slate-200/80 dark:border-slate-700/60 hover:border-accent-500/40 hover:shadow-accent-500/5'
                        }`}
                    >
                      {/* Header */}
                      <div className="flex items-start justify-between gap-2 mb-3 min-h-[48px]">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${statusTone[reminder.status] || statusTone.draft}`}>
                            <Bell className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white text-sm leading-tight truncate max-w-[165px]" title={reminder.name}>
                              {reminder.name}
                            </p>
                            <div className="flex items-center gap-1 mt-0.5">
                              <ScheduleIcon className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="text-[10px] text-slate-400 truncate">
                                {scheduleTypeMeta[reminder.schedule_type]?.label || reminder.schedule_type}
                              </span>
                            </div>
                            <p className="text-[9px] text-slate-400 dark:text-slate-500 mt-0.5 truncate max-w-[170px] min-h-[14px]" title={scheduleDetail(reminder) || ''}>
                              {scheduleDetail(reminder) || '\u00A0'}
                            </p>
                          </div>
                        </div>
                        <StatusBadge status={reminder.status} variant={statusVariant(reminder.status)} />
                      </div>

                      {/* Progress */}
                      <div className="mb-3">
                        <div className="flex justify-between text-[10px] font-bold mb-1">
                          <span className="text-slate-500 dark:text-slate-400">
                            {reminder.sent}/{reminder.total} enviados
                            {reminder.failed > 0 && <span className="text-red-500 font-bold"> · {reminder.failed} fallidos</span>}
                          </span>
                          <span className={reminder.status === 'sending' ? 'text-blue-500' : reminder.failed > 0 && reminder.sent === 0 ? 'text-red-500' : pct === 100 ? 'text-emerald-500' : 'text-accent-500'}>{pct}%</span>
                        </div>
                        <div className={`h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden flex ${reminder.status === 'sending' ? 'progress-bar-glow' : ''}`}>
                          {sentPct > 0 && (
                            <div className="h-full bg-emerald-500 transition-all duration-700 ease-out" style={{ width: `${sentPct}%` }} />
                          )}
                          {failedPct > 0 && (
                            <div className="h-full bg-red-500 transition-all duration-700 ease-out" style={{ width: `${failedPct}%` }} />
                          )}
                          {pendingPct > 0 && (
                            <div
                              className={`h-full transition-all duration-700 ease-out ${reminder.status === 'sending' ? 'bg-blue-400/60 animate-pulse' : 'bg-slate-300 dark:bg-slate-600'}`}
                              style={{ width: `${pendingPct}%` }}
                            />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-2 min-h-[24px]">
                          {reminder.sent > 0 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />{reminder.sent} enviados
                            </span>
                          )}
                          {reminder.failed > 0 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-red-500/15 text-red-600 dark:text-red-400 text-[10px] font-bold border border-red-500/25">
                              <XCircle className="w-3 h-3" />{reminder.failed} fallidos
                            </span>
                          )}
                          {pendingCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/60 text-slate-500 dark:text-slate-300 text-[10px] font-bold">
                              <Clock className="w-3 h-3" />{pendingCount} pendientes
                            </span>
                          )}
                          {reminder.total === 0 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/60 text-slate-400 text-[10px] font-bold">
                              Sin contactos
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions row */}
                      <div className="mt-auto flex items-center justify-between pt-2.5 border-t border-slate-100 dark:border-slate-700/50">
                        <div className="flex items-center gap-1">
                          {reminder.status === 'sending' ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePause(reminder);
                              }}
                              className="flex items-center gap-1 px-2 h-7 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-lg text-[10px] font-bold hover:bg-amber-500/20 transition-colors"
                            >
                              <Pause className="w-3 h-3" /> Pausar
                            </button>
                          ) : reminder.status === 'paused' ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResume(reminder);
                              }}
                              className="flex items-center gap-1 px-2 h-7 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-lg text-[10px] font-bold hover:bg-emerald-500/20 transition-colors"
                            >
                              <Play className="w-3 h-3" /> Reanudar
                            </button>
                          ) : (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSend(reminder);
                              }}
                              disabled={!canSend(reminder)}
                              className="flex items-center gap-1 px-2 h-7 bg-accent-500/10 text-accent-600 dark:text-accent-400 rounded-lg text-[10px] font-bold hover:bg-accent-500/20 transition-colors disabled:opacity-40"
                            >
                              <Send className="w-3 h-3" /> Enviar
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400">
                          {new Date(reminder.created_at).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>

        <div className="mt-4 px-4 py-3 bg-amber-500/5 border border-amber-500/20 rounded-xl text-xs text-amber-600 dark:text-amber-400 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Los reportes exportados en Excel contienen el detalle exacto de cada contacto: teléfono, DNI, placa, estado de entrega (Entregado / Fallido), si el cliente respondió (sí/no) después del envío y el mensaje de error en caso de que no haya podido ser entregado. Ideal para hacer seguimiento.
          </span>
        </div>
      </PageBody>

      <CreateReminderModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={() => loadReminders()}
      />

      {/* ===== DETAIL POPUP ===== */}
      {!!detail && (
        <div
          className="ci-modal-overlay fixed inset-0 z-[80] flex items-center justify-center animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-popup-title"
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={closeDetail} />
          <div className="ci-modal-panel ci-modal--detail relative bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col overflow-hidden">
            <PopupHeaderAccent />

            {/* ── HEADER ── */}
            <div className="ci-modal-header relative shrink-0 border-b border-slate-100 dark:border-slate-800">
              {/* gradiente lateral decorativo */}
              <div className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-accent-500 via-accent-400 to-accent-600 rounded-l-2xl" />
              <div className="pl-3">
                <div className="flex items-start gap-3 flex-wrap">
                  <div className="w-10 h-10 rounded-xl bg-accent-500/10 flex items-center justify-center shrink-0 border border-accent-500/20">
                    <Send className="w-4.5 h-4.5 text-accent-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 id="detail-popup-title" className="ci-modal-title font-black text-slate-900 dark:text-white truncate">
                        {detail.name}
                      </h2>
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${detail.status === 'completed' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' :
                          detail.status === 'sending' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20' :
                            detail.status === 'paused' ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20' :
                              detail.status === 'failed' ? 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20' :
                                'bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                        }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${detail.status === 'completed' ? 'bg-emerald-500' :
                            detail.status === 'sending' ? 'bg-blue-500 animate-pulse' :
                              detail.status === 'paused' ? 'bg-amber-500' :
                                detail.status === 'failed' ? 'bg-red-500' : 'bg-slate-400'
                          }`} />
                        {reminderStatusMeta[detail.status]?.label || detail.status}
                      </span>
                    </div>
                    {detail.status === 'sending' ? (
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
                        </span>
                        <p className="text-xs font-bold text-blue-600 dark:text-blue-400">
                          Enviando en tiempo real: {detail.sent + detail.failed} de {detail.total} contactos ({detailProgress}%)
                        </p>
                      </div>
                    ) : detailLoading ? (
                      <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">Cargando detalle…</p>
                    ) : (
                      <p className="text-xs mt-0.5">
                        <span className="text-emerald-600 dark:text-emerald-400 font-bold">{stats.sent} entregados</span>
                        {stats.failed > 0 && <> · <span className="text-red-500 font-bold">{stats.failed} fallidos</span></>}
                        {stats.pending > 0 && <> · <span className="text-amber-500 font-bold">{stats.pending} pendientes</span></>}
                        <span className="text-slate-400 dark:text-slate-500"> · {stats.total} contactos · {detailProgress}% procesado</span>
                      </p>
                    )}
                  </div>

                  {/* Botones de acción rápida de exportación en cabecera */}
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleExportExcel(detail)}
                      disabled={exportingId === detail.id}
                      className="flex items-center gap-1 px-3 h-8 rounded-lg text-xs font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/20 transition-colors"
                      title="Descargar reporte Excel (.xlsx) con todos los contactos y estados de entrega"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{exportingId === detail.id ? 'Descargando...' : 'Excel'}</span>
                    </button>
                    <button
                      onClick={() => handleExportPdf(detail)}
                      className="flex items-center gap-1 px-3 h-8 rounded-lg text-xs font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 border border-blue-500/20 transition-colors"
                      title="Descargar reporte en formato PDF imprimible"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">PDF</span>
                    </button>
                    <button
                      onClick={closeDetail}
                      aria-label="Cerrar"
                      className="shrink-0 w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center transition-colors text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* barra de progreso compacta */}
                <div className="mt-3">
                  <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ease-out ${
                        detail.status === 'sending'
                          ? 'bg-gradient-to-r from-blue-500 via-indigo-400 to-accent-500'
                          : detailProgress === 100 && detail.failed === 0
                          ? 'bg-emerald-400'
                          : detail.failed > 0 && detail.sent === 0
                          ? 'bg-red-400'
                          : 'bg-accent-400'
                      }`}
                      style={{ width: `${detailProgress}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ── TABS ── */}
            <div className="shrink-0 flex items-center gap-1 px-[var(--modal-pad-x)] pt-2 border-b border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-x-auto">
              {[
                { id: 'resumen', label: 'Resumen y Métricas', icon: LayoutGrid },
                { id: 'contactos', label: `Detalle de Contactos (${detail.total})`, icon: Users },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = detailTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setDetailTab(tab.id as any)}
                    className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-bold border-b-2 -mb-px transition-colors ${active
                        ? 'border-accent-500 text-accent-600 dark:text-accent-400'
                        : 'border-transparent text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                      }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" /> <span className="whitespace-nowrap">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* ── BODY ── */}
            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {detailLoading ? (
                <div className="flex items-center justify-center h-48">
                  <Loader size="md" />
                </div>
              ) : detailTab === 'resumen' ? (
                <div className="p-[var(--modal-pad-x)] space-y-4 sm:space-y-5">
                  {/* STATS CARDS */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 rounded-xl">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Contactos</p>
                      <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{stats.total}</p>
                      <p className="text-[10px] text-slate-400">100% de la base</p>
                    </div>

                    <div className="p-3.5 bg-emerald-500/5 border border-emerald-500/20 rounded-xl">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                        <CheckCircle2 className="w-3 h-3" /> Entregados
                      </div>
                      <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{stats.sent}</p>
                      <p className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80">
                        {stats.total > 0 ? `${Math.round((stats.sent / stats.total) * 100)}% tasa de entrega` : '0%'}
                      </p>
                    </div>

                    <div className="p-3.5 bg-red-500/5 border border-red-500/20 rounded-xl">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-red-600 dark:text-red-400 uppercase tracking-wider">
                        <XCircle className="w-3 h-3" /> Fallidos
                      </div>
                      <p className="text-lg font-black text-red-600 dark:text-red-400 mt-0.5">{stats.failed}</p>
                      <p className="text-[10px] text-red-600/80 dark:text-red-400/80">
                        {stats.total > 0 ? `${Math.round((stats.failed / stats.total) * 100)}% tasa de error` : '0%'}
                      </p>
                    </div>

                    <div className="p-3.5 bg-amber-500/5 border border-amber-500/20 rounded-xl">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                        <Clock className="w-3 h-3" /> Pendientes
                      </div>
                      <p className="text-lg font-black text-amber-600 dark:text-amber-400 mt-0.5">
                        {stats.pending}
                      </p>
                      <p className="text-[10px] text-amber-600/80 dark:text-amber-400/80">Por procesar</p>
                    </div>

                    <div className="p-3.5 bg-sky-500/5 border border-sky-500/20 rounded-xl">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-sky-600 dark:text-sky-400 uppercase tracking-wider">
                        <Reply className="w-3 h-3" /> Respondieron
                      </div>
                      <p className="text-lg font-black text-sky-600 dark:text-sky-400 mt-0.5">{stats.replied}</p>
                      <p className="text-[10px] text-sky-600/80 dark:text-sky-400/80">
                        {stats.sent > 0 ? `${Math.round((stats.replied / stats.sent) * 100)}% de los entregados contestaron` : 'Aún sin envíos'}
                      </p>
                    </div>
                  </div>

                  {/* MENSAJE */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <MessageSquare className="w-3.5 h-3.5 text-accent-500" />
                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Mensaje / Plantilla Utilizada</span>
                    </div>
                    <div className="bg-slate-50 dark:bg-white/[0.02] border border-slate-100 dark:border-slate-800 rounded-xl p-3.5 sm:p-4">
                      <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {detail.message_template.replace(/\{\{\s*[\w-]+\s*\}\}/g, '').replace(/\u200B/g, '').trim() || detail.message_template}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col h-full">
                  {/* BARRA DE FILTROS DE CONTACTOS */}
                  <div className="shrink-0 p-3 sm:p-4 border-b border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2.5 sm:space-y-3">
                    <div className="flex flex-col sm:flex-row items-center gap-2.5 justify-between">
                      {/* Tabs de estado */}
                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl w-full sm:w-auto overflow-x-auto">
                        {[
                          { id: 'all', label: `Todos (${stats.total})` },
                          { id: 'sent', label: `Entregados (${stats.sent})`, color: 'text-emerald-600 dark:text-emerald-400' },
                          { id: 'failed', label: `Fallidos (${stats.failed})`, color: 'text-red-500' },
                          { id: 'pending', label: `Pendientes (${stats.pending})`, color: 'text-amber-500' },
                          { id: 'replied', label: `Respondieron (${stats.replied})`, color: 'text-sky-500' },
                          { id: 'no_reply', label: `Sin respuesta (${stats.noReply})`, color: 'text-slate-500' },
                        ].map((filter) => (
                          <button
                            key={filter.id}
                            onClick={() => setContactStatusFilter(filter.id as any)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${contactStatusFilter === filter.id
                                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                                : `text-slate-500 dark:text-slate-400 hover:text-slate-700 ${filter.color || ''}`
                              }`}
                          >
                            {filter.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Buscador */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={contactFilter}
                        onChange={(e) => setContactFilter(e.target.value)}
                        placeholder="Buscar por teléfono o datos del contacto..."
                        className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-accent-500/30"
                      />
                    </div>
                  </div>

                  {/* LISTA DE CONTACTOS CON ESTADO DE ENTREGA */}
                  <div className="flex-1 overflow-auto">
                    <div className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-[var(--modal-pad-x)] py-2 sticky top-0 bg-slate-50 dark:bg-slate-800/80 backdrop-blur border-b border-slate-100 dark:border-slate-700 z-10 min-w-[560px]">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Contacto & Datos</span>
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Estado de Entrega</span>
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">¿Siguió la Conversación?</span>
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider text-right">Fecha / Hora</span>
                    </div>

                    {filteredContacts.length === 0 ? (
                      <div className="py-12 text-center text-sm text-slate-400">
                        {detail.contacts.length === 0 ? 'Sin contactos registrados' : 'Ningún contacto coincide con los filtros'}
                      </div>
                    ) : (
                      filteredContacts.map((c) => {
                        const deliveryStatus = String(c.delivery_status || '').toLowerCase();
                        const isFailed = c.status === 'failed' || deliveryStatus === 'failed';
                        const isRead = !!c.read_at || deliveryStatus === 'read';
                        const isDelivered = !!c.delivered_at || deliveryStatus === 'delivered' || isRead;
                        const isSent = c.status === 'sent' || isRead || isDelivered;
                        const deliveryLabel = isFailed ? 'FALLIDO' : isRead ? 'LEÍDO' : isDelivered ? 'ENTREGADO' : isSent ? 'ENTREGADO' : 'PENDIENTE';
                        const deliveryTone = isFailed ? 'red' : isRead ? 'sky' : isSent ? 'emerald' : 'amber';
                        const reply = replies[c.phone];
                        const vars = c.variables && typeof c.variables === 'object' ? c.variables : {};
                        const contactName = String(
                          vars.nombre_completo || vars.nombre || vars.cliente || vars.name || vars.razon_social || ''
                        ).trim();
                        const varsList = Object.entries(vars).filter(
                          ([k]) => !/^(telefono|nombre_completo|nombre|cliente|name|razon_social)$/i.test(k)
                        );

                        return (
                          <div
                            key={c.id}
                            className="grid grid-cols-[1fr_auto_auto_auto] items-start gap-3 px-[var(--modal-pad-x)] py-3 border-b border-slate-50 dark:border-slate-700/50 last:border-0 hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors min-w-[560px]"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${isSent ? 'bg-emerald-500/10 text-emerald-500' :
                                  isFailed ? 'bg-red-500/10 text-red-500' :
                                    'bg-amber-500/10 text-amber-500'
                                }`}>
                                {isSent ? <CheckCircle2 className="w-4 h-4" /> :
                                  isFailed ? <XCircle className="w-4 h-4" /> :
                                    <Clock className="w-4 h-4" />}
                              </div>
                              <div className="min-w-0">
                                {contactName && (
                                  <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate leading-tight">
                                    {contactName}
                                  </p>
                                )}
                                <span className={`font-mono text-slate-800 dark:text-slate-200 ${contactName ? 'text-xs text-slate-500 dark:text-slate-400' : 'text-sm font-bold'}`}>
                                  {c.phone}
                                </span>
                                {varsList.length > 0 && (
                                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                    {varsList.slice(0, 3).map(([k, v]) => (
                                      <span
                                        key={k}
                                        className="text-[10px] px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-md truncate max-w-[150px]"
                                      >
                                        <strong className="font-semibold">{k}:</strong> {String(v)}
                                      </span>
                                    ))}
                                    {varsList.length > 3 && (
                                      <span className="text-[9px] text-slate-400">+{varsList.length - 3} más</span>
                                    )}
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void openContactChat(c.phone, reply?.conversationId)}
                                  disabled={openingChatPhone === c.phone}
                                  className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-accent-600 dark:text-accent-400 hover:underline disabled:opacity-50"
                                  title="Abrir la conversación de este contacto"
                                >
                                  <MessageSquare className="w-3 h-3" />
                                  {openingChatPhone === c.phone ? 'Abriendo chat...' : 'Ir al chat'}
                                </button>
                                {isFailed && c.error_message && (() => {
                                  const friendly = formatMetaError(c.error_message);
                                  return (
                                    <div className="mt-1.5 flex items-start gap-1.5 p-2 bg-red-500/10 border border-red-500/20 rounded-lg text-[10px] text-red-700 dark:text-red-300">
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
                                      <div className="min-w-0 space-y-0.5">
                                        {friendly ? (
                                          <>
                                            <p className="font-bold leading-snug">{friendly.title}</p>
                                            <p className="text-[10px] text-red-600/90 dark:text-red-300/90 leading-snug">{friendly.detail}</p>
                                            <p className="text-[9px] font-mono text-red-500/75 dark:text-red-400/70 break-all">{friendly.raw}</p>
                                          </>
                                        ) : (
                                          <span className="font-mono break-all">{c.error_message}</span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Badge estado */}
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold justify-self-start ${deliveryTone === 'red' ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400' :
                                deliveryTone === 'sky' ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400' :
                                  deliveryTone === 'emerald' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' :
                                    'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400'
                              }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${deliveryTone === 'red' ? 'bg-red-500' : deliveryTone === 'sky' ? 'bg-sky-500' : deliveryTone === 'emerald' ? 'bg-emerald-500' : 'bg-amber-500'
                                }`} />
                              {deliveryLabel}
                            </span>

                            {/* ¿Siguió la conversación? */}
                            {!isSent ? (
                              <span className="text-xs text-slate-300 dark:text-slate-600 text-center pt-1">—</span>
                            ) : reply?.replied ? (
                              <span className="inline-flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400 justify-self-start">
                                <span className="flex items-center gap-1">
                                  <Reply className="w-3 h-3" /> RESPONDIÓ
                                </span>
                                {reply.repliedAt && (
                                  <span className="text-[9px] font-semibold opacity-80">
                                    {formatLimaDateTime(reply.repliedAt)}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-400 justify-self-start">
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                                SIN RESPUESTA
                              </span>
                            )}

                            {/* Hora */}
                            <p className="text-xs text-slate-400 text-right tabular-nums whitespace-nowrap pt-1">
                              {formatLimaDateTime(c.sent_at)}
                            </p>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ── FOOTER ── */}
            {detail && !detailLoading && (
              <div className="shrink-0 px-[var(--modal-pad-x)] py-3 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {detail.status === 'sending' ? (
                    <button
                      onClick={() => handlePause(detail)}
                      className="flex items-center gap-1.5 px-4 h-9 rounded-xl text-xs font-bold bg-amber-500 text-white hover:bg-amber-600 transition-all shadow-sm"
                    >
                      <Pause className="w-3.5 h-3.5" /> Pausar
                    </button>
                  ) : detail.status === 'paused' ? (
                    <button
                      onClick={() => handleResume(detail)}
                      className="flex items-center gap-1.5 px-4 h-9 rounded-xl text-xs font-bold bg-emerald-500 text-white hover:bg-emerald-600 transition-all shadow-sm"
                    >
                      <Play className="w-3.5 h-3.5" /> Reanudar
                    </button>
                  ) : (
                    <button
                      onClick={() => handleSend(detail)}
                      disabled={!canSend(detail)}
                      className="flex items-center gap-1.5 px-4 h-9 rounded-xl text-xs font-bold bg-accent-500 text-black hover:bg-accent-600 transition-all shadow-sm disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" /> Enviar
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (detail) openDetail(detail);
                    }}
                    className="flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 transition-all"
                    title="Actualizar estado"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Acciones secundarias */}
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <button
                      onClick={() => setShowMenu(!showMenu)}
                      className="flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-bold text-slate-500 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 transition-all"
                    >
                      <MoreVertical className="w-3.5 h-3.5" /> Más
                    </button>
                    {showMenu && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setShowMenu(false)} />
                        <div className="absolute right-0 bottom-full mb-1 z-20 w-48 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden">
                          <button
                            onClick={() => {
                              handleExportPdf(detail);
                              setShowMenu(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" /> Exportar PDF
                          </button>
                          <div className="h-px bg-slate-100 dark:bg-slate-700" />
                          <button
                            onClick={() => {
                              setDeleteTarget(detail);
                              setShowMenu(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Eliminar recordatorio
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Eliminar recordatorio"
        message={`¿Eliminar "${deleteTarget?.name || ''}"? Esta acción no se puede deshacer.`}
        confirmText="Eliminar"
        variant="danger"
        isLoading={deleting}
      />
    </PageContainer>
  );
};
