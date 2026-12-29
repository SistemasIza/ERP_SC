import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, FileSpreadsheet, Filter, Loader2,
  RefreshCw, ShieldAlert, Search, Layers, Activity,
} from 'lucide-react';
import { Dropdown } from '../../../components/ui/Dropdown';
import { Badge } from '../../../components/ui/Badge';
import { useNotifications } from '../../../contexts/NotificationContext';
import {
  exportReconciliationExcel,
  getReconciliationFilterOptions,
  getReconciliationReport,
  type ReconciliationFilterOptions,
  type ReconciliationFilters,
  type ReconciliationReport,
} from '../../../services/api';

const localDate = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

const defaultFilters = (): ReconciliationFilters => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return {
    startDate: localDate(start),
    endDate: localDate(end),
    sedeId: '',
    campaignId: '',
    phone: '',
  };
};

type DiagTab = 'numbers' | 'content' | 'campaigns' | 'sedes' | 'periods' | 'providers' | 'trace';

export const ReconciliationPanel = () => {
  const { addNotification } = useNotifications();
  const [draft, setDraft] = useState<ReconciliationFilters>(defaultFilters);
  const [applied, setApplied] = useState<ReconciliationFilters>(defaultFilters);
  const [options, setOptions] = useState<ReconciliationFilterOptions>({ sedes: [], campaigns: [] });
  const [report, setReport] = useState<ReconciliationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [activeTab, setActiveTab] = useState<DiagTab>('campaigns');

  useEffect(() => {
    getReconciliationFilterOptions()
      .then(setOptions)
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getReconciliationReport(applied);
      setReport(data);
    } catch (err: any) {
      addNotification({
        type: 'error',
        title: 'Error al conciliar',
        message: err?.response?.data?.error || err?.message || 'No se pudo cargar la conciliación.',
      });
    } finally {
      setLoading(false);
    }
  }, [applied, addNotification]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportReconciliationExcel(applied);
      addNotification({
        type: 'success',
        title: 'Diagnóstico exportado',
        message: 'El Excel incluye conciliación, clasificación de fallos, diagnóstico antispam y trazabilidad.',
      });
    } catch (err: any) {
      addNotification({
        type: 'error',
        title: 'Error al exportar',
        message: err?.response?.data?.error || err?.message || 'No se pudo exportar el Excel.',
      });
    } finally {
      setExporting(false);
    }
  };

  const ind = report?.indicators;
  const rec = report?.reconciliation;

  return (
    <div className="space-y-6">
      {/* Filtros de Conciliación y Diagnóstico */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Desde</label>
            <input
              type="date"
              value={draft.startDate || ''}
              onChange={(e) => setDraft((p) => ({ ...p, startDate: e.target.value }))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Hasta</label>
            <input
              type="date"
              value={draft.endDate || ''}
              onChange={(e) => setDraft((p) => ({ ...p, endDate: e.target.value }))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Sede</label>
            <Dropdown
              value={draft.sedeId || ''}
              onChange={(v) => setDraft((p) => ({ ...p, sedeId: v }))}
              options={[{ value: '', label: 'Todas las sedes' }, ...options.sedes.map((s) => ({ value: s.id, label: s.name }))]}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Campaña / Recordatorio</label>
            <Dropdown
              value={draft.campaignId || ''}
              onChange={(v) => setDraft((p) => ({ ...p, campaignId: v }))}
              options={[{ value: '', label: 'Todas las campañas' }, ...options.campaigns.map((c) => ({ value: c.id, label: c.name }))]}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Teléfono</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={draft.phone || ''}
                onChange={(e) => setDraft((p) => ({ ...p, phone: e.target.value }))}
                placeholder="Ej: 987654321"
                className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-100"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setApplied({ ...draft })}
              className="flex-1 h-10 px-4 rounded-xl bg-accent-500 hover:bg-accent-600 text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
            >
              <Filter className="w-3.5 h-3.5" /> Aplicar
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || loading}
              className="h-10 px-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
              title="Exportar diagnóstico a Excel"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
              Excel
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-500 hover:text-accent-500"
              title="Recalcular"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {loading && !report ? (
        <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-accent-500" />
          <span className="text-xs font-medium">Ejecutando conciliación matemática y diagnóstico antispam...</span>
        </div>
      ) : report && ind && rec ? (
        <>
          {/* 10 Indicadores Independientes (Sección D) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'Comunicaciones Lógicas Únicas', value: ind.totalLogicalCommunications, tone: 'text-slate-900 dark:text-white' },
              { label: 'Intentos de Envío Totales', value: ind.totalSendAttempts, tone: 'text-slate-700 dark:text-slate-200' },
              { label: 'Aceptados por Proveedor', value: ind.totalProviderAccepted, tone: 'text-sky-600 dark:text-sky-400' },
              { label: 'Entregas Confirmadas', value: ind.totalConfirmedDeliveries, tone: 'text-emerald-600 dark:text-emerald-400' },
              { label: 'Fallos Definitivos (Incl. Antispam)', value: ind.totalDefinitiveFailures, tone: 'text-red-600 dark:text-red-400' },
              { label: 'Fallos Antispam', value: ind.totalAntispamFailures, tone: 'text-rose-600 dark:text-rose-400' },
              { label: 'Límite de Frecuencia', value: ind.totalRateLimitFailures, tone: 'text-amber-600 dark:text-amber-400' },
              { label: 'Fallos Técnicos', value: ind.totalTechnicalFailures, tone: 'text-orange-600 dark:text-orange-400' },
              { label: 'Mensajes Pendientes', value: ind.totalPending, tone: 'text-slate-500 dark:text-slate-400' },
              { label: 'Duplicados / Frec. Promedio', value: `${ind.totalDuplicatesIdentified} · ${ind.avgFrequencyPerRecipient}x`, tone: 'text-violet-600 dark:text-violet-400' },
            ].map((kpi) => (
              <div key={kpi.label} className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider truncate" title={kpi.label}>{kpi.label}</p>
                <p className={`text-xl font-black mt-1 ${kpi.tone}`}>
                  {typeof kpi.value === 'number' ? kpi.value.toLocaleString('es-PE') : kpi.value}
                </p>
              </div>
            ))}
          </div>

          {/* Conciliación Matemática y Clasificación de Fallos */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Conciliación Matemática */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-accent-500" />
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Conciliación Matemática Verificable</h3>
                </div>
                <Badge variant={rec.isReconciled ? 'success' : 'warning'} size="sm">
                  {rec.isReconciled ? (
                    <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Conciliado</span>
                  ) : (
                    <span className="inline-flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Revisar diferencia</span>
                  )}
                </Badge>
              </div>

              <div className="grid grid-cols-4 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-center">
                <div>
                  <p className="text-[10px] text-slate-400 font-bold">Intentos</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white">{rec.rawSentRecords.toLocaleString('es-PE')}</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-bold">Entregados</p>
                  <p className="text-sm font-black text-emerald-600">{rec.confirmedDeliveries.toLocaleString('es-PE')}</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-bold">Fallidos</p>
                  <p className="text-sm font-black text-red-600">{rec.definitiveFailures.toLocaleString('es-PE')}</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-bold">Diferencia</p>
                  <p className="text-sm font-black text-amber-600">{rec.mathematicalDifference.toLocaleString('es-PE')}</p>
                </div>
              </div>

              <div className="space-y-2">
                {rec.explanations.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">Sin diferencias pendientes por explicar en este periodo.</p>
                ) : (
                  rec.explanations.map((ex, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-100 dark:border-slate-800">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{ex.category}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{ex.description}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5 font-mono">Fuente: {ex.verifiableSource}</p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-700 text-xs font-black text-slate-800 dark:text-white shrink-0">
                        {ex.count.toLocaleString('es-PE')}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-500">
                <span>Duplicados lógicos: <strong>{report.repetitionSummary.logicalDuplicates}</strong></span>
                <span>Reintentos técnicos: <strong>{report.repetitionSummary.technicalRetries}</strong></span>
                <span>Envíos repetitivos: <strong>{report.repetitionSummary.repetitiveCommunications}</strong></span>
              </div>
            </div>

            {/* Clasificación de Fallos (Sección B) */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-500" />
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Clasificación Verificable de Fallos</h3>
                </div>
                <span className="text-[10px] font-bold text-slate-400">Basado en código/evidencia del proveedor</span>
              </div>

              <div className="space-y-2">
                {report.failureClassification.map((fc) => (
                  <div key={fc.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">{fc.label}</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {fc.count.toLocaleString('es-PE')} <span className="text-slate-400 font-normal">({fc.percentage}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          fc.category === 'antispam_block' ? 'bg-rose-500' :
                          fc.category === 'rate_limit' ? 'bg-amber-500' :
                          fc.category === 'possible_antispam_pending' ? 'bg-orange-400' :
                          fc.category === 'invalid_number' ? 'bg-slate-500' :
                          'bg-red-500'
                        }`}
                        style={{ width: `${Math.min(100, fc.percentage)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Reporte de Diagnóstico Antispam (Sección E) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-accent-500" />
                <h3 className="text-sm font-black text-slate-900 dark:text-white">Diagnóstico Antispam y Trazabilidad</h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'campaigns', label: 'Campañas' },
                  { id: 'numbers', label: 'Números Repetitivos' },
                  { id: 'content', label: 'Contenido Frecuente' },
                  { id: 'sedes', label: 'Sedes' },
                  { id: 'periods', label: 'Periodos' },
                  { id: 'providers', label: 'Proveedores' },
                  { id: 'trace', label: 'Trazabilidad' },
                ] as Array<{ id: DiagTab; label: string }>).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                      activeTab === t.id
                        ? 'bg-accent-500 text-black'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[420px]">
              {activeTab === 'campaigns' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Campaña / Recordatorio</th>
                      <th className="px-4 py-2.5">Tipo</th>
                      <th className="px-4 py-2.5">Intentos</th>
                      <th className="px-4 py-2.5">Entregados</th>
                      <th className="px-4 py-2.5">Bloqueos Antispam</th>
                      <th className="px-4 py-2.5">Límite Frec.</th>
                      <th className="px-4 py-2.5">Tasa de Fallo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.campaignsWithAntispam.map((c) => (
                      <tr key={c.campaignId} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-bold text-slate-800 dark:text-slate-100">{c.campaignName}</td>
                        <td className="px-4 py-2.5 text-slate-500 uppercase text-[10px]">{c.sourceType}</td>
                        <td className="px-4 py-2.5">{c.totalAttempts}</td>
                        <td className="px-4 py-2.5 text-emerald-600 font-semibold">{c.delivered}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{c.antispamBlocks}</td>
                        <td className="px-4 py-2.5 text-amber-600">{c.rateLimitBlocks}</td>
                        <td className="px-4 py-2.5 font-bold">{c.failureRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'numbers' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Número Telefónico</th>
                      <th className="px-4 py-2.5">Intentos Totales</th>
                      <th className="px-4 py-2.5">Campañas Distintas</th>
                      <th className="px-4 py-2.5">Bloqueos Antispam</th>
                      <th className="px-4 py-2.5">Último Envío</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.repetitiveNumbers.map((n) => (
                      <tr key={n.phone} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-800 dark:text-slate-100">{n.phone}</td>
                        <td className="px-4 py-2.5 font-bold">{n.totalAttempts}</td>
                        <td className="px-4 py-2.5">{n.uniqueCampaigns}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{n.antispamBlocks}</td>
                        <td className="px-4 py-2.5 text-slate-500">{n.lastSentAt ? new Date(n.lastSentAt).toLocaleString('es-PE') : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'content' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Contenido</th>
                      <th className="px-4 py-2.5">Envíos</th>
                      <th className="px-4 py-2.5">Destinatarios Únicos</th>
                      <th className="px-4 py-2.5">Bloqueos Antispam</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.frequentContents.map((c) => (
                      <tr key={c.contentHash} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 max-w-md truncate text-slate-700 dark:text-slate-200">{c.contentPreview}</td>
                        <td className="px-4 py-2.5 font-bold">{c.sendCount}</td>
                        <td className="px-4 py-2.5">{c.uniqueRecipients}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{c.antispamBlocks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'sedes' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Sede</th>
                      <th className="px-4 py-2.5">Intentos</th>
                      <th className="px-4 py-2.5">Entregados</th>
                      <th className="px-4 py-2.5">Fallidos</th>
                      <th className="px-4 py-2.5">Bloqueos Antispam</th>
                      <th className="px-4 py-2.5">Tasa de Fallo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.sedesFailureRates.map((s) => (
                      <tr key={s.sedeId} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-bold text-slate-800 dark:text-slate-100">{s.sedeName}</td>
                        <td className="px-4 py-2.5">{s.totalAttempts}</td>
                        <td className="px-4 py-2.5 text-emerald-600 font-semibold">{s.delivered}</td>
                        <td className="px-4 py-2.5 text-red-600 font-semibold">{s.failed}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{s.antispamBlocks}</td>
                        <td className="px-4 py-2.5 font-bold">{s.failureRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'periods' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Fecha</th>
                      <th className="px-4 py-2.5">Intentos</th>
                      <th className="px-4 py-2.5">Bloqueos Antispam</th>
                      <th className="px-4 py-2.5">Límite de Frecuencia</th>
                      <th className="px-4 py-2.5">Otros Fallos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.periodsWithBlocks.map((p) => (
                      <tr key={p.period} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono font-bold">{p.period}</td>
                        <td className="px-4 py-2.5">{p.totalAttempts}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{p.antispamBlocks}</td>
                        <td className="px-4 py-2.5 text-amber-600">{p.rateLimitBlocks}</td>
                        <td className="px-4 py-2.5 text-slate-500">{p.otherFailures}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'providers' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Proveedor</th>
                      <th className="px-4 py-2.5">Intentos</th>
                      <th className="px-4 py-2.5">Antispam</th>
                      <th className="px-4 py-2.5">Límite Frec.</th>
                      <th className="px-4 py-2.5">Restricciones</th>
                      <th className="px-4 py-2.5">Errores Técnicos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.diagnostics.providersRestrictions.map((p) => (
                      <tr key={p.provider} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-bold uppercase">{p.provider}</td>
                        <td className="px-4 py-2.5">{p.totalAttempts}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">{p.antispamBlocks}</td>
                        <td className="px-4 py-2.5 text-amber-600">{p.rateLimitBlocks}</td>
                        <td className="px-4 py-2.5 text-orange-600">{p.providerRestrictions}</td>
                        <td className="px-4 py-2.5 text-slate-500">{p.technicalErrors}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'trace' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] uppercase text-slate-400 font-bold sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5">Teléfono</th>
                      <th className="px-4 py-2.5">Campaña / Origen</th>
                      <th className="px-4 py-2.5">Sede</th>
                      <th className="px-4 py-2.5">Intentos</th>
                      <th className="px-4 py-2.5">Estado</th>
                      <th className="px-4 py-2.5">Clasificación</th>
                      <th className="px-4 py-2.5">Repetición</th>
                      <th className="px-4 py-2.5">Respuesta Proveedor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.records.slice(0, 200).map((r) => (
                      <tr key={`${r.logicalKey}_${r.id}`} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2 font-mono font-bold">{r.phone}</td>
                        <td className="px-4 py-2 max-w-[160px] truncate">{r.campaignName}</td>
                        <td className="px-4 py-2">{r.sedeName}</td>
                        <td className="px-4 py-2 font-bold">{r.attempts}</td>
                        <td className="px-4 py-2">
                          <Badge variant={r.finalStatus === 'delivered' ? 'success' : r.finalStatus === 'failed' ? 'danger' : 'warning'} size="xs">
                            {r.finalStatus}
                          </Badge>
                        </td>
                        <td className="px-4 py-2 text-[11px] font-semibold">{r.failureCategoryLabel}</td>
                        <td className="px-4 py-2 text-[11px]">{r.repetitionTypeLabel}</td>
                        <td className="px-4 py-2 max-w-[220px] truncate text-slate-500 font-mono text-[10px]" title={r.providerResponse}>{r.providerResponse}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
