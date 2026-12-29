import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TbReportSearch } from 'react-icons/tb';
import {
  BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download,
  FileSearch, FileSpreadsheet, Filter, MessageSquare, RefreshCw, Search,
  BellRing, Users, AlertCircle, FileText, Eye, Loader2, ShieldAlert,
} from 'lucide-react';
import { ReconciliationPanel } from '../components/ReconciliationPanel';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageBody } from '../../../components/layout/PageBody';
import { Dropdown } from '../../../components/ui/Dropdown';
import { Modal } from '../../../components/ui/Modal';
import { Badge } from '../../../components/ui/Badge';
import { useNotifications } from '../../../contexts/NotificationContext';
import {
  exportGeneralReportExcel, exportSpecificReportExcel, getGeneralReport, getReportDetail,
  type DetailReport, type GeneralReport, type ReportColumn, type ReportMode,
  type ReportSection, type ReportSource,
} from '../../../services/api';

const sourceMeta = {
  conversations: { label: 'Conversaciones', icon: MessageSquare, description: 'Atención, canales, asignación y actividad de cada conversación.' },
  campaigns: { label: 'Campañas', icon: BarChart3, description: 'Resultados, contactos, variables y errores de cada campaña.' },
  reminders: { label: 'Recordatorios', icon: BellRing, description: 'Programación, entregas, lecturas e historial de ejecuciones.' },
  leads: { label: 'Leads', icon: Users, description: 'Datos del lead, etiquetas, conversaciones y mensajes asociados.' },
} satisfies Record<ReportSource, { label: string; icon: typeof MessageSquare; description: string }>;

const statusOptions: Record<ReportSource, Array<{ value: string; label: string }>> = {
  conversations: [
    { value: '', label: 'Todos los estados' },
    { value: 'open', label: 'Abiertas' },
    { value: 'pending', label: 'Pendientes' },
    { value: 'closed', label: 'Cerradas' },
    { value: 'archived', label: 'Archivadas' },
  ],
  campaigns: [
    { value: '', label: 'Todos los estados' },
    { value: 'draft', label: 'Borradores' },
    { value: 'scheduled', label: 'Programadas' },
    { value: 'sending', label: 'Enviando' },
    { value: 'completed', label: 'Completadas' },
    { value: 'paused', label: 'Pausadas' },
    { value: 'failed', label: 'Fallidas' },
    { value: 'cancelled', label: 'Canceladas' },
  ],
  reminders: [
    { value: '', label: 'Todos los estados' },
    { value: 'draft', label: 'Borradores' },
    { value: 'scheduled', label: 'Programados' },
    { value: 'sending', label: 'Enviando' },
    { value: 'completed', label: 'Completados' },
    { value: 'paused', label: 'Pausados' },
    { value: 'failed', label: 'Fallidos' },
    { value: 'cancelled', label: 'Cancelados' },
  ],
  leads: [{ value: '', label: 'Todos los leads' }],
};

const channelOptions = [
  { value: '', label: 'Todos los canales' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'messenger', label: 'Messenger' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'tiktok', label: 'TikTok' },
];

interface DraftFilters {
  startDate: string;
  endDate: string;
  status: string;
  channel: string;
  search: string;
}

const localDate = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

const initialFilters = (): DraftFilters => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { startDate: localDate(start), endDate: localDate(end), status: '', channel: '', search: '' };
};

const errorMessage = (error: any) =>
  error?.response?.data?.error || error?.response?.data?.message || error?.message || 'No se pudo cargar el reporte.';

const formatDate = (value: unknown) => {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
};

const statusVariant = (value: string) => {
  const normalized = value.toLowerCase();
  if (/complet|enviad|entregad|leíd|leido|activo|conectado|éxito|exito/.test(normalized)) return 'success' as const;
  if (/fall|error|cancel|rechaz/.test(normalized)) return 'danger' as const;
  if (/pendiente|programad|pausad|advertencia/.test(normalized)) return 'warning' as const;
  if (/abierta|enviando|proceso|info/.test(normalized)) return 'info' as const;
  return 'default' as const;
};

const displayValue = (value: unknown, type?: ReportColumn['type']) => {
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>;
  if (type === 'date' || type === 'datetime') return formatDate(value);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDate(value);
  if (type === 'number' && typeof value === 'number') return value.toLocaleString('es-PE');
  if (type === 'tags' && Array.isArray(value)) {
    return value.length ? (
      <div className="flex flex-wrap gap-1">
        {value.map((tag, index) => <Badge key={`${tag}-${index}`} size="xs">{String(tag)}</Badge>)}
      </div>
    ) : <span className="text-slate-400">—</span>;
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

function MetricCards({ metrics, compact = false }: { metrics: GeneralReport['summary']; compact?: boolean }) {
  return (
    <div className={`grid gap-3 ${compact ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 md:grid-cols-3 xl:grid-cols-5'}`}>
      {metrics.map((metric) => (
        <div key={metric.label} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{metric.label}</p>
          <p className="mt-2 break-words text-xl text-slate-900 dark:text-white">{metric.value}</p>
          {metric.hint && <p className="mt-1 text-xs leading-relaxed text-slate-400">{metric.hint}</p>}
        </div>
      ))}
    </div>
  );
}

interface ReportTableProps {
  columns: ReportColumn[];
  rows: Record<string, any>[];
  pageSize?: number;
  detailed?: boolean;
  onSelect?: (row: Record<string, any>) => void;
  selectedId?: string;
  emptyMessage?: string;
}

function ReportTable({ columns, rows, pageSize = 20, detailed = false, onSelect, selectedId, emptyMessage }: ReportTableProps) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [rows]);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const visibleRows = rows.slice((page - 1) * pageSize, page * pageSize);

  if (!rows.length) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
        <FileSearch className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
        <p className="text-sm text-slate-500 dark:text-slate-400">{emptyMessage || 'No hay registros para los filtros seleccionados.'}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-800/30">
              {columns.map((column) => (
                <th key={column.key} className="whitespace-nowrap px-4 py-3 text-[10px] uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  {column.label}
                </th>
              ))}
              {onSelect && <th className="px-4 py-3 text-right text-[10px] uppercase tracking-[0.12em] text-slate-500">Detalle</th>}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, index) => (
              <tr
                key={String(row.id || `${page}-${index}`)}
                onClick={() => onSelect?.(row)}
                className={`border-b border-slate-100 transition-colors dark:border-slate-800/60 ${selectedId && row.id === selectedId ? 'bg-accent-500/5' : ''} ${onSelect ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/30' : ''}`}
              >
                {columns.map((column) => {
                  const raw = row[column.key];
                  const isLong = ['content', 'message', 'error', 'template', 'plantilla'].includes(column.key);
                  return (
                    <td key={column.key} className={`px-4 py-3 align-top text-sm text-slate-700 dark:text-slate-300 ${detailed ? 'max-w-md min-w-48' : 'max-w-xs'} ${isLong ? 'min-w-72 whitespace-pre-wrap break-words' : 'whitespace-nowrap'}`}>
                      {column.type === 'status' ? (
                        <Badge variant={statusVariant(String(raw || ''))} size="xs" dot>{String(raw || '—')}</Badge>
                      ) : displayValue(raw, column.type)}
                    </td>
                  );
                })}
                {onSelect && (
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); onSelect(row); }}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-accent-600 transition-colors hover:bg-accent-500/10 dark:text-accent-400"
                    >
                      <Eye className="h-3.5 w-3.5" /> Ver detalle
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400 sm:flex-row sm:items-center sm:justify-between">
        <span>{rows.length.toLocaleString('es-PE')} registros · Página {page} de {totalPages}</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Página anterior" disabled={page === 1} onClick={() => setPage(value => value - 1)} className="rounded-lg border border-slate-200 p-1.5 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" aria-label="Página siguiente" disabled={page === totalPages} onClick={() => setPage(value => value + 1)} className="rounded-lg border border-slate-200 p-1.5 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function DetailSection({ section }: { section: ReportSection }) {
  const [open, setOpen] = useState(['attributes', 'conversations', 'contacts', 'messages'].includes(section.key) || section.rows.length <= 25);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800">
      <button type="button" onClick={() => setOpen(value => !value)} className="flex w-full items-center justify-between gap-4 bg-slate-50/70 px-4 py-4 text-left dark:bg-slate-800/30">
        <span>
          <span className="block text-sm text-slate-900 dark:text-white">{section.title}</span>
          <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
            {section.rows.length.toLocaleString('es-PE')} registros{section.description ? ` · ${section.description}` : ''}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <ReportTable columns={section.columns} rows={section.rows} pageSize={10} detailed emptyMessage="Esta sección no contiene registros." />}
    </section>
  );
}

export const Reports = () => {
  const { addNotification } = useNotifications();
  const [mode, setMode] = useState<ReportMode | 'reconciliation'>('general');
  const [source, setSource] = useState<ReportSource>('conversations');
  const [draftFilters, setDraftFilters] = useState<DraftFilters>(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState<DraftFilters>(initialFilters);
  const [report, setReport] = useState<GeneralReport | null>(null);
  const [detail, setDetail] = useState<DetailReport | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingDetail, setExportingDetail] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const requestRef = useRef(0);
  const detailRequestRef = useRef(0);

  const loadReport = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError('');
    setSelectedId('');
    setDetail(null);
    try {
      const result = await getGeneralReport(source, appliedFilters);
      if (request === requestRef.current) setReport(result);
    } catch (loadError) {
      if (request === requestRef.current) {
        setReport(null);
        setError(errorMessage(loadError));
      }
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [source, appliedFilters]);

  useEffect(() => { void loadReport(); }, [loadReport, refreshKey]);

  const selectSource = (value: string) => {
    const next = value as ReportSource;
    setSource(next);
    setDraftFilters(current => ({ ...current, status: '', channel: '' }));
    setAppliedFilters(current => ({ ...current, status: '', channel: '' }));
  };

  const changeMode = (next: ReportMode | 'reconciliation') => {
    setMode(next);
    setDetailError('');
  };

  const openDetail = async (row: Record<string, any>) => {
    if (!row?.id) return;
    const request = ++detailRequestRef.current;
    setSelectedId(row.id);
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const result = await getReportDetail(source, row.id);
      if (request === detailRequestRef.current) setDetail(result);
    } catch (loadError) {
      if (request === detailRequestRef.current) {
        const message = errorMessage(loadError);
        setDetailError(message);
        addNotification({ type: 'error', title: 'No se pudo abrir el detalle', message });
      }
    } finally {
      if (request === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const exportCurrent = async () => {
    setExporting(true);
    try {
      await exportGeneralReportExcel(source, appliedFilters);
      addNotification({ type: 'success', title: 'Reporte exportado', message: 'El archivo Excel incluye todos los registros y los filtros aplicados.' });
    } catch (exportError) {
      addNotification({ type: 'error', title: 'Error al exportar', message: errorMessage(exportError) });
    } finally {
      setExporting(false);
    }
  };

  const exportDetail = async () => {
    if (!detail) return;
    setExportingDetail(true);
    try {
      await exportSpecificReportExcel(source, detail.entity.id);
      addNotification({ type: 'success', title: 'Detalle exportado', message: 'El Excel incluye todas las secciones y registros del detalle.' });
    } catch (exportError) {
      addNotification({ type: 'error', title: 'Error al exportar', message: errorMessage(exportError) });
    } finally {
      setExportingDetail(false);
    }
  };

  const selectedOptions = useMemo(() => (report?.rows || []).map((row) => ({
    value: String(row.id),
    label: String(row.contact || row.name || row.phone || row.id),
  })), [report]);

  const activeFilterCount = [draftFilters.status, draftFilters.channel, draftFilters.search].filter(Boolean).length;
  const hasReportChanges = JSON.stringify(draftFilters) !== JSON.stringify(appliedFilters);
  const SourceIcon = sourceMeta[source].icon;

  return (
    <PageContainer>
      <PageHeader
        title="Centro de"
        highlight="Reportes"
        description="Consulta información consolidada o revisa el detalle completo de cada registro."
        icon={TbReportSearch}
      />

      <PageBody>
        <div className="grid gap-4 xl:grid-cols-[1fr_auto]">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="grid flex-1 grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/60 sm:grid-cols-4 lg:grid-cols-7">
                <button type="button" onClick={() => changeMode('general')} className={`rounded-lg px-3 py-2.5 text-sm transition-colors ${mode === 'general' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}>
                  General
                </button>
                <button type="button" onClick={() => changeMode('specific')} className={`rounded-lg px-3 py-2.5 text-sm transition-colors ${mode === 'specific' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}>
                  Específico
                </button>
                <button type="button" onClick={() => changeMode('reconciliation')} className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm transition-colors ${mode === 'reconciliation' ? 'bg-white text-rose-600 shadow-sm dark:bg-slate-900 dark:text-rose-400' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}>
                  <ShieldAlert className="h-4 w-4" /> Conciliación
                </button>
                {(['conversations', 'campaigns', 'reminders', 'leads'] as ReportSource[]).map((item) => {
                  const Icon = sourceMeta[item].icon;
                  return (
                    <button key={item} type="button" onClick={() => { if (mode === 'reconciliation') setMode('general'); selectSource(item); }} className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm transition-colors ${mode !== 'reconciliation' && source === item ? 'bg-white text-accent-600 shadow-sm dark:bg-slate-900 dark:text-accent-400' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'}`}>
                      <Icon className="h-4 w-4" /> {sourceMeta[item].label}
                    </button>
                  );
                })}
              </div>
              {mode !== 'reconciliation' && (
                <button type="button" disabled={loading || exporting} onClick={() => void exportCurrent()} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-white dark:text-slate-900">
                  {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
                  {mode === 'general' ? 'Exportar Excel' : 'Exportar listado'}
                </button>
              )}
            </div>
          </div>
        </div>

        {mode === 'reconciliation' ? (
          <ReconciliationPanel />
        ) : (
          <>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:p-5">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[150px_150px_170px_170px_minmax(200px,1fr)_auto]">
              <label className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-slate-500"><CalendarDays className="h-3.5 w-3.5" /> Desde</span>
                <input type="date" value={draftFilters.startDate} max={draftFilters.endDate} onChange={(event) => setDraftFilters(current => ({ ...current, startDate: event.target.value }))} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-accent-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200" />
              </label>
              <label className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-slate-500"><CalendarDays className="h-3.5 w-3.5" /> Hasta</span>
                <input type="date" value={draftFilters.endDate} min={draftFilters.startDate} onChange={(event) => setDraftFilters(current => ({ ...current, endDate: event.target.value }))} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-accent-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200" />
              </label>
              <label className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-slate-500"><Filter className="h-3.5 w-3.5" /> Estado {activeFilterCount > 0 && <span className="text-accent-500">({activeFilterCount})</span>}</span>
                <Dropdown value={draftFilters.status} onChange={(value) => setDraftFilters(current => ({ ...current, status: value }))} options={statusOptions[source]} />
              </label>
              <label className="space-y-1.5">
                <span className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Canal</span>
                {source === 'conversations' ? (
                  <Dropdown value={draftFilters.channel} onChange={(value) => setDraftFilters(current => ({ ...current, channel: value }))} options={channelOptions} />
                ) : (
                  <div className="flex h-10 items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-400 dark:border-slate-700 dark:bg-slate-800/30">No aplica</div>
                )}
              </label>
              <label className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-slate-500"><Search className="h-3.5 w-3.5" /> Buscar</span>
                <input type="search" value={draftFilters.search} onChange={(event) => setDraftFilters(current => ({ ...current, search: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') setAppliedFilters(draftFilters); }} placeholder={source === 'conversations' || source === 'leads' ? 'Contacto o teléfono' : 'Nombre del envío'} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-accent-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200" />
              </label>
              <div className="flex items-end gap-2">
                <button type="button" disabled={loading} onClick={() => setAppliedFilters({ ...draftFilters })} className="h-10 flex-1 rounded-xl bg-accent-500 px-4 text-sm text-slate-950 transition-opacity hover:opacity-90 disabled:opacity-40">Generar</button>
                <button type="button" aria-label="Actualizar reporte" title="Actualizar reporte" disabled={loading} onClick={() => setRefreshKey(value => value + 1)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800">
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>{hasReportChanges ? 'Hay filtros sin aplicar.' : `${appliedFilters.startDate} a ${appliedFilters.endDate}`}</span>
              {(activeFilterCount > 0 || hasReportChanges) && <button type="button" onClick={() => { const empty = initialFilters(); setDraftFilters(empty); setAppliedFilters(empty); }} className="text-accent-600 hover:underline dark:text-accent-400">Limpiar filtros</button>}
            </div>
          </div>

        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/20 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
          </div>
        )}

        {mode === 'specific' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
              <div className="lg:w-96">
                <label className="mb-1.5 block text-[10px] uppercase tracking-[0.12em] text-slate-500">Registro para el reporte específico</label>
                <Dropdown
                  value={selectedId}
                  onChange={(value) => {
                    const row = report?.rows.find(item => String(item.id) === value);
                    if (row) void openDetail(row);
                  }}
                  options={selectedOptions}
                  placeholder={loading ? 'Cargando registros…' : 'Selecciona un registro'}
                  className={loading ? 'pointer-events-none opacity-50' : ''}
                />
              </div>
              <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400 lg:pb-2.5">
                {sourceMeta[source].description} También puedes seleccionar cualquier fila del listado.
              </p>
            </div>
          </div>
        )}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-500/10 text-accent-600 dark:text-accent-400"><SourceIcon className="h-5 w-5" /></div>
              <div>
                <h2 className="text-base text-slate-900 dark:text-white">{report?.title || `Reporte de ${sourceMeta[source].label.toLowerCase()}`}</h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {mode === 'general' ? 'Resumen consolidado · todos los registros incluidos en el Excel' : 'Listado para seleccionar el registro que deseas consultar'}
                </p>
              </div>
            </div>
            {report && <span className="text-[11px] text-slate-400">Generado: {formatDate(report.generatedAt)}</span>}
          </div>

          {loading ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="h-7 w-7 animate-spin text-accent-500" />
              <span className="text-sm">Consultando todos los registros…</span>
            </div>
          ) : report ? (
            <>
              <div className="p-4 sm:p-5"><MetricCards metrics={report.summary} /></div>
              <div className="border-t border-slate-200 dark:border-slate-800">
                <ReportTable columns={report.columns} rows={report.rows} onSelect={mode === 'specific' ? openDetail : undefined} selectedId={selectedId} emptyMessage="No se encontraron registros con los filtros aplicados." />
              </div>
            </>
          ) : !error ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 px-6 text-center text-slate-400">
              <FileText className="h-8 w-8" /><p className="text-sm">Genera el reporte para consultar los datos.</p>
            </div>
          ) : null}
        </section>
            </>
          )}
      </PageBody>

      <Modal
        open={mode === 'specific' && (detailLoading || Boolean(detail || detailError))}
        onClose={() => { detailRequestRef.current += 1; setDetailLoading(false); setDetail(null); setDetailError(''); }}
        title={detail?.title || (detailLoading ? 'Cargando detalle completo' : 'Detalle no disponible')}
        subtitle={detail ? `${sourceMeta[source].label} · Generado ${formatDate(detail.generatedAt)}` : undefined}
        icon={<FileSearch className="h-5 w-5 text-accent-500" />}
        size="full"
        decorated={false}
        footer={detail ? (
          <button type="button" disabled={exportingDetail} onClick={() => void exportDetail()} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-white dark:text-slate-900">
            {exportingDetail ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Exportar detalle completo
          </button>
        ) : undefined}
      >
        {detailLoading ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-slate-400"><Loader2 className="h-7 w-7 animate-spin text-accent-500" /><span className="text-sm">Cargando contactos, variables, mensajes e historial…</span></div>
        ) : detailError ? (
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/20 dark:text-red-300"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{detailError}</span></div>
        ) : detail ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {Object.entries(detail.entity).map(([key, value]) => (
                <div key={key} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/20">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-slate-400">{key.replace(/([A-Z])/g, ' $1')}</p>
                  <div className={`mt-1 break-words text-sm text-slate-700 dark:text-slate-200 ${['plantilla', 'template'].includes(key) ? 'whitespace-pre-wrap' : ''}`}>{displayValue(value)}</div>
                </div>
              ))}
            </div>
            <MetricCards metrics={detail.summary} compact />
            <div className="space-y-3">
              {detail.sections.map(section => <DetailSection key={section.key} section={section} />)}
            </div>
          </div>
        ) : null}
      </Modal>
    </PageContainer>
  );
};

export default Reports;
