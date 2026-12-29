import { useCallback, useEffect, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts';
import { BarChart3, Download, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageBody } from '../../../components/layout/PageBody';
import { intelligenceApi, downloadIntelligenceExport, IntelligenceFilters } from '../intelligence.api';

const UNAVAILABLE_DEFAULT =
  'Incrementalidad no disponible: información insuficiente para establecer una estimación verificable';

const COUPON_NEXT: Record<string, string[]> = {
  generated: ['sent', 'available', 'expired', 'cancelled'],
  sent: ['delivered', 'available', 'expired', 'cancelled'],
  delivered: ['available', 'redeemed', 'expired', 'cancelled'],
  available: ['redeemed', 'expired', 'cancelled'],
  redeemed: [],
  expired: [],
  cancelled: [],
};

const formatValue = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
};

const inputCls = 'w-full px-3 py-2 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-input text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1';
const btnPrimary = 'px-3 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 transition';
const btnSecondary = 'px-3 py-2 text-xs font-bold rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-card hover:bg-gray-50 dark:hover:bg-gray-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 transition';
const cardCls = 'bg-white dark:bg-dark-card rounded-2xl p-5 border border-gray-200 dark:border-gray-800 shadow-sm';
const thCls = 'px-3 py-2 text-left text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-gray-200 dark:border-gray-800 whitespace-nowrap';
const tdCls = 'px-3 py-2 text-xs text-slate-700 dark:text-slate-200 border-b border-gray-100 dark:border-gray-800/60';

const readFileAsBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.readAsDataURL(file);
  });

export default function IntelligencePage() {
  const [tab, setTab] = useState(0);
  const [bootstrap, setBootstrap] = useState<any>({ sedes: [], campaigns: [], importBatches: [], roles: [] });
  const [filters, setFilters] = useState<IntelligenceFilters>({});
  const [reportedCounts, setReportedCounts] = useState({ sent: '', delivered: '', failed: '' });
  const [dashboard, setDashboard] = useState<any>(null);
  const [reconciliation, setReconciliation] = useState<any>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [coupons, setCoupons] = useState<any[]>([]);
  const [transitionTarget, setTransitionTarget] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drilldown, setDrilldown] = useState<any>(null);
  const [trace, setTrace] = useState<any>(null);
  const [reproduced, setReproduced] = useState<any>(null);
  const [incremental, setIncremental] = useState<any>(null);
  const [incParams, setIncParams] = useState({ campaignId: '', preStart: '', preEnd: '', duringStart: '', duringEnd: '' });
  const [importKind, setImportKind] = useState<'provider_report' | 'sales' | 'control_group'>('provider_report');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [couponForm, setCouponForm] = useState({ code: '', plate: '', sede_id: '', campaign_id: '', discount_value: '' });
  const [campaignForm, setCampaignForm] = useState({ name: '', campaign_code: '', budget: '', description: '' });
  const [redeemForm, setRedeemForm] = useState({
    original_amount: '', discount_amount: '', final_amount: '', product_cost: '',
    is_exception: false, exception_reason: '',
  });

  const reported = reportedCounts.sent && reportedCounts.delivered && reportedCounts.failed
    ? { sent: Number(reportedCounts.sent), delivered: Number(reportedCounts.delivered), failed: Number(reportedCounts.failed) }
    : undefined;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bs, dash, rec, rn, cp, au] = await Promise.all([
        intelligenceApi.bootstrap(),
        intelligenceApi.dashboard(filters),
        intelligenceApi.runReconciliation({ filters, reportedCounts: reported, persist: false }),
        intelligenceApi.listRuns(),
        intelligenceApi.listCoupons(),
        intelligenceApi.audit({ limit: 50 }),
      ]);
      setBootstrap(bs);
      setDashboard(dash);
      setReconciliation(rec);
      setRuns(rn || []);
      setCoupons(cp || []);
      setAudit(au || []);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'No se pudieron cargar los datos');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, reportedCounts.sent, reportedCounts.delivered, reportedCounts.failed]);

  useEffect(() => { load(); }, [load]);

  const runAndPersist = async () => {
    try {
      const report = await intelligenceApi.runReconciliation({ filters, reportedCounts: reported, persist: true });
      setReconciliation(report);
      setRuns(await intelligenceApi.listRuns());
      setNotice(`Conciliación registrada (ID ${report.runId}) · Checksum ${String(report.inputChecksumSha256).slice(0, 12)}…`);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message);
    }
  };

  const exportFile = async (format: 'xlsx' | 'csv', section?: string) => {
    try {
      const meta = await downloadIntelligenceExport(format, {
        ...filters,
        ...(reconciliation?.runId ? { runId: reconciliation.runId } : {}),
        ...(section ? { section } : {}),
      });
      setNotice(`Exportación ${format.toUpperCase()} generada · Checksum verificado: ${meta.checksum?.slice(0, 16) || 'n/d'}`);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'No se pudo exportar');
    }
  };

  const openDrilldown = async (key: string) => {
    try {
      setDrilldown(await intelligenceApi.metricDetails(key, filters));
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message);
    }
  };

  const executeImport = async () => {
    if (!importFile) return;
    try {
      const base64Data = await readFileAsBase64(importFile);
      const body: Record<string, unknown> = { base64Data, fileName: importFile.name };
      let result: any;
      if (importKind === 'provider_report') result = await intelligenceApi.importProviderReport(body);
      else if (importKind === 'sales') result = await intelligenceApi.importSales(body);
      else result = await intelligenceApi.importControlGroup({ ...body, campaignId: incParams.campaignId });
      setNotice(`Importación ${importKind}: ${JSON.stringify(result)}`);
      setImportFile(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message);
    }
  };

  const executeIncrementality = async () => {
    try {
      setIncremental(await intelligenceApi.incrementality(incParams));
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message);
    }
  };

  const executiveCards = dashboard?.executiveCards || {};
  const bySede = dashboard?.commercial?.bySede || [];
  const funnel = dashboard?.commercial?.funnel || [];
  const evolution = dashboard?.commercial?.evolution || [];
  const campaignResults = dashboard?.commercial?.campaignResults || [];

  const cards = [
    { key: 'totalMessages', label: 'Total mensajes (únicos)', value: formatValue(executiveCards.totalMessages), formula: 'COUNT(mensajes lógicos únicos)' },
    { key: 'delivery_rate', label: '% Entrega', value: `${formatValue(executiveCards.deliveryRate?.value)}%`, formula: executiveCards.deliveryRate?.formula },
    { key: 'failure_rate', label: '% Fallos', value: `${formatValue(executiveCards.failureRate?.value)}%`, formula: executiveCards.failureRate?.formula },
    { key: 'difference_count', label: 'Inconsistencias / hallazgos', value: formatValue(executiveCards.pendingInconsistencies), formula: 'COUNT(hallazgos de conciliación)' },
    { key: 'coupons_redeemed', label: 'Cupones canjeados', value: formatValue(executiveCards.couponsRedeemed), formula: 'COUNT(cupones con canje a venta)' },
    { key: 'sales_associated', label: 'Ventas conciliadas', value: formatValue(executiveCards.reconciledSales), formula: 'COUNT(ventas válidas con cupón)' },
    { key: 'campaign_total_cost', label: 'Costo campaña', value: formatValue(executiveCards.campaignCost?.value), formula: executiveCards.campaignCost?.formula },
    { key: 'gross_margin', label: 'Margen comercial', value: formatValue(executiveCards.grossMargin?.value), formula: executiveCards.grossMargin?.formula },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Inteligencia Comercial"
        highlight="y Conciliación"
        description="Métricas calculadas exclusivamente sobre registros reales, con trazabilidad reproducible desde el mensaje enviado hasta la venta final."
        icon={BarChart3}
      />
      <PageBody scrollable={true}>
        <div className="space-y-6">
          {notice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200 flex justify-between items-center">
              <span>{notice}</span>
              <button className="font-bold" onClick={() => setNotice(null)}>✕</button>
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 px-4 py-3 text-xs text-red-800 dark:text-red-200 flex justify-between items-center">
              <span>{error}</span>
              <button className="font-bold" onClick={() => setError(null)}>✕</button>
            </div>
          )}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Cargando datos reales…
            </div>
          )}

          <section className={cardCls}>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className={labelCls}>Desde</label>
                <input className={inputCls} type="date" value={filters.from || ''}
                  onChange={(e) => setFilters({ ...filters, from: e.target.value || undefined })} />
              </div>
              <div>
                <label className={labelCls}>Hasta</label>
                <input className={inputCls} type="date" value={filters.to || ''}
                  onChange={(e) => setFilters({ ...filters, to: e.target.value || undefined })} />
              </div>
              <div>
                <label className={labelCls}>Sede</label>
                <select className={inputCls} value={filters.sedeId || ''}
                  onChange={(e) => setFilters({ ...filters, sedeId: e.target.value || undefined })}>
                  <option value="">Todas</option>
                  {(bootstrap.sedes || []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Campaña</label>
                <select className={inputCls} value={filters.campaignId || ''}
                  onChange={(e) => setFilters({ ...filters, campaignId: e.target.value || undefined })}>
                  <option value="">Todas</option>
                  {(bootstrap.campaigns || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Estado</label>
                <select className={inputCls} value={filters.status || ''}
                  onChange={(e) => setFilters({ ...filters, status: e.target.value || undefined })}>
                  <option value="">Todos</option>
                  {(bootstrap.filters?.statuses || []).map((s: string) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Teléfono / Placa / ID</label>
                <input className={inputCls} placeholder="Filtrar…"
                  value={filters.phone || filters.plate || filters.messageId || ''}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (/^\d+$/.test(v)) setFilters({ ...filters, phone: v || undefined, plate: undefined, messageId: undefined });
                    else if (v.startsWith('wamid')) setFilters({ ...filters, messageId: v, phone: undefined, plate: undefined });
                    else setFilters({ ...filters, plate: v || undefined, phone: undefined, messageId: undefined });
                  }} />
              </div>
            </div>
            <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-end gap-3">
              <div className="mr-2">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Cifras reportadas (validación excluyente)</p>
                <div className="flex flex-wrap gap-2">
                  <input className={inputCls + ' w-28'} type="number" placeholder="Enviados" value={reportedCounts.sent}
                    onChange={(e) => setReportedCounts({ ...reportedCounts, sent: e.target.value })} />
                  <input className={inputCls + ' w-28'} type="number" placeholder="Entregados" value={reportedCounts.delivered}
                    onChange={(e) => setReportedCounts({ ...reportedCounts, delivered: e.target.value })} />
                  <input className={inputCls + ' w-28'} type="number" placeholder="Fallidos" value={reportedCounts.failed}
                    onChange={(e) => setReportedCounts({ ...reportedCounts, failed: e.target.value })} />
                </div>
              </div>
              <button className={btnPrimary} onClick={runAndPersist}>Ejecutar y guardar conciliación</button>
              <button className={btnSecondary} onClick={() => exportFile('xlsx')}><Download className="w-3 h-3 inline mr-1" />Excel</button>
              {['detalle', 'resumen', 'intentos', 'inconsistencias', 'reproducibilidad'].map((s) => (
                <button key={s} className={btnSecondary} onClick={() => exportFile('csv', s)}>CSV {s}</button>
              ))}
            </div>
          </section>

          <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-800 pb-2">
            {['Dashboard ejecutivo', 'Conciliación y auditoría', 'Campañas y cupones', 'Importaciones e incrementalidad'].map((label, i) => (
              <button key={label} onClick={() => setTab(i)}
                className={`px-4 py-2 text-xs font-bold rounded-lg transition ${
                  tab === i ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}>{label}</button>
            ))}
          </div>

          {tab === 0 && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {cards.map((c) => (
                  <button key={c.key} onClick={() => openDrilldown(c.key)}
                    className={cardCls + ' text-left hover:border-blue-400 transition cursor-pointer'}>
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{c.label}</p>
                    <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{c.value}</p>
                    <p className="text-[10px] text-slate-400 truncate mt-1" title={c.formula}>{c.formula}</p>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className={cardCls + ' lg:col-span-2'}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Evolución temporal (datos reales)</h3>
                  {evolution.length ? (
                    <div className="h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={evolution}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="date" /><YAxis /><Tooltip /><Legend />
                          <Area type="monotone" dataKey="sent" name="Enviados" stroke="#1976d2" fill="#90caf9" />
                          <Area type="monotone" dataKey="delivered" name="Entregados" stroke="#2e7d32" fill="#a5d6a7" />
                          <Area type="monotone" dataKey="failed" name="Fallidos" stroke="#c62828" fill="#ef9a9a" />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : <p className="text-xs text-slate-400">Sin registros temporales en el periodo seleccionado.</p>}
                </div>
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Embudo mensaje → venta</h3>
                  {funnel.map((f: any) => (
                    <div key={f.stage} className="mb-3">
                      <div className="flex justify-between text-xs">
                        <span>{f.stage}</span><strong>{formatValue(f.value)}</strong>
                      </div>
                      <div className="h-2 rounded bg-gray-100 dark:bg-gray-800 mt-1">
                        <div className="h-2 rounded bg-blue-600"
                          style={{ width: `${funnel[0]?.value ? Math.min(100, (f.value / funnel[0].value) * 100) : 0}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Distribución por sedes</h3>
                  {bySede.length ? (
                    <div className="h-[260px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={bySede}>
                          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="sedeName" /><YAxis /><Tooltip /><Legend />
                          <Bar dataKey="messagesDelivered" name="Entregados" fill="#2e7d32" />
                          <Bar dataKey="messagesFailed" name="Fallidos" fill="#c62828" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : <p className="text-xs text-slate-400">Sin datos por sede.</p>}
                </div>
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Resultados por campaña</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead><tr>
                        {['Campaña', 'Mensajes', 'Canjeados', 'Ventas', 'Ingresos', 'Margen', 'ROI %'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                      </tr></thead>
                      <tbody>
                        {campaignResults.map((c: any) => (
                          <tr key={c.campaignId}>
                            <td className={tdCls}>{c.name}</td><td className={tdCls}>{c.messages}</td>
                            <td className={tdCls}>{c.couponsRedeemed}</td><td className={tdCls}>{c.salesAssociated}</td>
                            <td className={tdCls}>{formatValue(c.revenue)}</td><td className={tdCls}>{formatValue(c.margin)}</td>
                            <td className={tdCls}>{formatValue(c.roi)}</td>
                          </tr>
                        ))}
                        {!campaignResults.length && <tr><td className={tdCls} colSpan={7}>Sin campañas registradas</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">
                  Tabla comparativa por sede <span className="font-normal text-slate-400">(clic en cada celda para ver detalle)</span>
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead><tr>
                      {['Sede', 'Mensajes enviados', 'Mensajes entregados', 'Mensajes fallidos', 'Diferencias', 'Cupones enviados',
                        'Cupones canjeados', 'Ventas asociadas', 'Descuentos', 'Costos', 'Margen'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {bySede.map((s: any) => (
                        <tr key={s.sedeId}>
                          <td className={tdCls}><strong>{s.sedeName}</strong></td>
                          {([
                            ['messages_sent', s.messagesSent], ['messages_delivered', s.messagesDelivered],
                            ['messages_failed', s.messagesFailed], ['difference_count', s.differences],
                            ['coupons_generated', s.couponsSent], ['coupons_redeemed', s.couponsRedeemed],
                            ['sales_associated', s.salesAssociated], ['discounts_granted', s.discounts],
                            ['campaign_total_cost', s.costs], ['gross_margin', s.margin],
                          ] as Array<[string, unknown]>).map(([key, value]) => (
                            <td key={key} className={tdCls + ' cursor-pointer hover:bg-blue-50 dark:hover:bg-gray-800'}
                              onClick={() => openDrilldown(key)}>{formatValue(value)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800">
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">Definiciones y denominadores</p>
                  {(dashboard?.commercial?.methodologyNotes || []).map((n: string) => (
                    <p key={n} className="text-[11px] text-slate-500 dark:text-slate-400">• {n}</p>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 1 && reconciliation && (
            <div className="space-y-6">
              <div className={`rounded-xl px-4 py-3 text-xs border ${
                reconciliation.mathematicalCheck?.isExclusive
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-200'
                  : 'border-red-200 bg-red-50 text-red-800 dark:bg-red-900/20 dark:border-red-800 dark:text-red-200'
              }`}>
                <ShieldCheck className="w-4 h-4 inline mr-2" />
                <strong>Validación matemática:</strong> {reconciliation.mathematicalCheck?.explanation}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Partición excluyente de mensajes únicos</h3>
                  <table className="w-full">
                    <tbody>
                      {Object.entries(reconciliation.exclusivePartition || {}).map(([k, v]) => (
                        <tr key={k}><td className={tdCls}>{k}</td><td className={tdCls + ' text-right font-bold'}>{formatValue(v)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Indicadores y fórmulas</h3>
                  <div className="max-h-[340px] overflow-auto">
                    <table className="w-full">
                      <thead><tr><th className={thCls}>Indicador</th><th className={thCls}>Valor</th><th className={thCls}>Fórmula</th></tr></thead>
                      <tbody>
                        {(reconciliation.indicators || []).map((i: any) => (
                          <tr key={i.key}><td className={tdCls}>{i.label}</td><td className={tdCls + ' font-bold'}>{i.value}</td><td className={tdCls}>{i.formula}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Hallazgos ({reconciliation.findings?.length || 0})</h3>
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full">
                    <thead><tr>
                      {['Tipo', 'Severidad', 'Teléfono', 'Descripción', 'Evidencia'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {(reconciliation.findings || []).map((f: any, idx: number) => (
                        <tr key={idx}>
                          <td className={tdCls}>{f.type}</td>
                          <td className={tdCls}>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              f.severity === 'critical' ? 'bg-red-100 text-red-700' : f.severity === 'warning' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'
                            }`}>{f.severity}</span>
                          </td>
                          <td className={tdCls}>{formatValue(f.phone)}</td>
                          <td className={tdCls}>{f.description}</td>
                          <td className={tdCls}><pre className="text-[10px] whitespace-pre-wrap break-all">{JSON.stringify(f.evidence)}</pre></td>
                        </tr>
                      ))}
                      {!reconciliation.findings?.length && <tr><td className={tdCls} colSpan={5}>Sin hallazgos</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-1">Corridas guardadas y reproducibilidad</h3>
                <p className="text-[11px] text-slate-400 mb-3">
                  Motor {reconciliation.engineVersion} · Checksum de entrada: {reconciliation.inputChecksumSha256}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead><tr>
                      {['Fecha', 'Checksum', 'Hallazgos', 'Conciliado', 'Acciones'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {runs.map((r: any) => (
                        <tr key={r.id}>
                          <td className={tdCls}>{formatValue(r.created_at)}</td>
                          <td className={tdCls}>{String(r.input_checksum_sha256 || '').slice(0, 16)}…</td>
                          <td className={tdCls}>{r.findings_count}</td>
                          <td className={tdCls}>{r.is_reconciled ? 'Sí' : 'No'}</td>
                          <td className={tdCls}>
                            <button className={btnSecondary + ' mr-2'} onClick={async () => {
                              const rep = await intelligenceApi.reproduceRun(r.id);
                              setReproduced(rep);
                              setNotice(rep.checksumMatches ? 'Checksum reproducido exactamente' : 'Los datos cambiaron desde la corrida original');
                            }}>Reproducir</button>
                            <button className={btnSecondary} onClick={() => exportFile('xlsx')}>Excel</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {reproduced && (
                  <p className={`mt-3 text-xs ${reproduced.checksumMatches ? 'text-emerald-600' : 'text-amber-600'}`}>
                    Esperado: {reproduced.expectedChecksum} · Obtenido: {reproduced.actualChecksum}
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 2 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Registrar campaña promocional</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Nombre</label><input className={inputCls} value={campaignForm.name}
                      onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} /></div>
                    <div><label className={labelCls}>Código</label><input className={inputCls} value={campaignForm.campaign_code}
                      onChange={(e) => setCampaignForm({ ...campaignForm, campaign_code: e.target.value })} /></div>
                    <div><label className={labelCls}>Presupuesto</label><input className={inputCls} type="number" value={campaignForm.budget}
                      onChange={(e) => setCampaignForm({ ...campaignForm, budget: e.target.value })} /></div>
                    <div><label className={labelCls}>Descripción</label><input className={inputCls} value={campaignForm.description}
                      onChange={(e) => setCampaignForm({ ...campaignForm, description: e.target.value })} /></div>
                  </div>
                  <button className={btnPrimary + ' mt-3'} disabled={!campaignForm.name} onClick={async () => {
                    try {
                      await intelligenceApi.createCampaign({
                        name: campaignForm.name,
                        campaign_code: campaignForm.campaign_code || undefined,
                        budget: campaignForm.budget ? Number(campaignForm.budget) : 0,
                        description: campaignForm.description || undefined,
                      });
                      setCampaignForm({ name: '', campaign_code: '', budget: '', description: '' });
                      setNotice('Campaña registrada');
                      await load();
                    } catch (err: any) { setError(err?.response?.data?.message || err?.message); }
                  }}>Guardar campaña</button>
                </div>

                <div className={cardCls}>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Generar cupón único por placa</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className={labelCls}>Código cupón</label><input className={inputCls} value={couponForm.code}
                      onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value })} /></div>
                    <div><label className={labelCls}>Placa</label><input className={inputCls} value={couponForm.plate}
                      onChange={(e) => setCouponForm({ ...couponForm, plate: e.target.value })} /></div>
                    <div><label className={labelCls}>Sede</label>
                      <select className={inputCls} value={couponForm.sede_id}
                        onChange={(e) => setCouponForm({ ...couponForm, sede_id: e.target.value })}>
                        <option value="">Sin sede</option>
                        {(bootstrap.sedes || []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                    <div><label className={labelCls}>Valor descuento</label><input className={inputCls} type="number" value={couponForm.discount_value}
                      onChange={(e) => setCouponForm({ ...couponForm, discount_value: e.target.value })} /></div>
                  </div>
                  <div className="mt-3">
                    <button className={btnPrimary} disabled={!couponForm.code} onClick={async () => {
                      try {
                        await intelligenceApi.createCoupon({
                          code: couponForm.code,
                          plate: couponForm.plate || undefined,
                          sede_id: couponForm.sede_id || undefined,
                          campaign_id: couponForm.campaign_id || undefined,
                          discount_value: couponForm.discount_value ? Number(couponForm.discount_value) : undefined,
                        });
                        setCouponForm({ code: '', plate: '', sede_id: '', campaign_id: '', discount_value: '' });
                        setNotice('Cupón generado');
                        await load();
                      } catch (err: any) { setError(err?.response?.data?.message || err?.message); }
                    }}>Generar cupón</button>
                  </div>
                </div>
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Cupones ({coupons.length})</h3>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead><tr>
                      {['Código', 'Placa', 'Sede', 'Estado', 'Canjes', 'Acciones'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {coupons.map((c: any) => (
                        <tr key={c.id}>
                          <td className={tdCls}><strong>{c.code}</strong></td>
                          <td className={tdCls}>{formatValue(c.plate)}</td>
                          <td className={tdCls}>{formatValue(bootstrap.sedes?.find((s: any) => s.id === c.sedeId)?.name || c.sedeId)}</td>
                          <td className={tdCls}><span className="px-2 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-bold">{c.status}</span></td>
                          <td className={tdCls}>{c.redemptionCount}</td>
                          <td className={tdCls}>
                            <div className="flex flex-wrap items-center gap-1">
                              <select className={inputCls + ' w-32'} value={transitionTarget[c.id] || COUPON_NEXT[c.status]?.[0] || ''}
                                disabled={!COUPON_NEXT[c.status]?.length}
                                onChange={(e) => setTransitionTarget({ ...transitionTarget, [c.id]: e.target.value })}>
                                {(COUPON_NEXT[c.status] || []).map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                              <button className={btnSecondary} disabled={!COUPON_NEXT[c.status]?.length}
                                onClick={async () => {
                                  const next = transitionTarget[c.id] || COUPON_NEXT[c.status]?.[0];
                                  const reason = ['cancelled', 'expired'].includes(next)
                                    ? window.prompt('Motivo (mínimo 10 caracteres):')
                                    : undefined;
                                  if (['cancelled', 'expired'].includes(next) && !reason) return;
                                  try {
                                    await intelligenceApi.transitionCoupon(c.id, { status: next, reason: reason || undefined });
                                    setNotice(`Cupón ${c.code} → ${next}`);
                                    await load();
                                  } catch (err: any) { setError(err?.response?.data?.message || err?.message); }
                                }}>Cambiar estado</button>
                              <button className={btnSecondary} onClick={async () => setTrace(await intelligenceApi.couponTrace(c.id))}>Trazabilidad</button>
                              <button className={btnSecondary} onClick={() => {
                                setRedeemForm({ original_amount: '', discount_amount: '', final_amount: '', product_cost: '', is_exception: false, exception_reason: '' });
                                setDrilldown({ coupon: c, mode: 'redeem' });
                              }}>Canjear</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {!coupons.length && <tr><td className={tdCls} colSpan={6}>Sin cupones registrados</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 3 && (
            <div className="space-y-6">
              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-1">Importación trazable de datos reales (CSV / Excel)</h3>
                <p className="text-xs text-slate-500 mb-4">
                  Toda importación genera un lote con nombre de archivo, fecha, usuario y checksum SHA-256. No se inventan ni estiman datos ausentes.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <select className={inputCls + ' w-64'} value={importKind} onChange={(e) => setImportKind(e.target.value as any)}>
                    <option value="provider_report">Informe del proveedor</option>
                    <option value="sales">Ventas / comprobantes</option>
                    <option value="control_group">Grupo tratado y control</option>
                  </select>
                  <label className={btnSecondary + ' cursor-pointer'}>
                    <Upload className="w-3 h-3 inline mr-1" />Seleccionar archivo
                    <input hidden type="file" accept=".csv,.xlsx,.xls" onChange={(e) => setImportFile(e.target.files?.[0] || null)} />
                  </label>
                  <span className="text-xs text-slate-500">{importFile?.name || 'Ningún archivo seleccionado'}</span>
                  <button className={btnPrimary} disabled={!importFile} onClick={executeImport}>Importar</button>
                </div>
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-1">Incrementalidad (grupo tratado vs control)</h3>
                <p className="text-xs text-slate-500 mb-4">
                  Las ventas asociadas a cupones NO se presentan como incrementales. Se requieren grupos comparables y ventas reales antes y durante la campaña.
                </p>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <div>
                    <label className={labelCls}>Campaña</label>
                    <select className={inputCls} value={incParams.campaignId}
                      onChange={(e) => setIncParams({ ...incParams, campaignId: e.target.value })}>
                      <option value="">Seleccione</option>
                      {(bootstrap.campaigns || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  {(['preStart', 'preEnd', 'duringStart', 'duringEnd'] as const).map((k) => (
                    <div key={k}>
                      <label className={labelCls}>{k}</label>
                      <input className={inputCls} type="date" value={incParams[k]}
                        onChange={(e) => setIncParams({ ...incParams, [k]: e.target.value })} />
                    </div>
                  ))}
                </div>
                <button className={btnPrimary + ' mt-3'}
                  disabled={!incParams.campaignId || !incParams.preStart || !incParams.preEnd || !incParams.duringStart || !incParams.duringEnd}
                  onClick={executeIncrementality}>Calcular incrementalidad</button>
                {incremental && (
                  <div className={`mt-4 rounded-xl px-4 py-3 text-xs border ${
                    incremental.available
                      ? 'border-blue-200 bg-blue-50 text-blue-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}>
                    {incremental.available ? (
                      <>
                        <strong>Diferencia en diferencias (DiD):</strong> {formatValue(incremental.metrics?.didEstimate)} ·
                        Muestra: {JSON.stringify(incremental.sampleSizes)} · Metodología: {incremental.methodology}
                        <p className="mt-1">Limitaciones: {(incremental.limitations || []).join(' ')}</p>
                      </>
                    ) : (
                      <>
                        <strong>{incremental.unavailableMessage || UNAVAILABLE_DEFAULT}</strong>
                        <p className="mt-1">Metodología: {incremental.methodology} · Muestra: {JSON.stringify(incremental.sampleSizes)}</p>
                        {(incremental.limitations || []).map((l: string) => <p key={l}>• {l}</p>)}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className={cardCls}>
                <h3 className="text-sm font-black text-slate-900 dark:text-white mb-3">Auditoría inalterable ({audit.length})</h3>
                <div className="max-h-[380px] overflow-auto">
                  <table className="w-full">
                    <thead><tr>
                      {['Fecha', 'Actor / Rol', 'Operación', 'Entidad', 'Motivo', 'Valor anterior', 'Valor nuevo'].map((h) => <th className={thCls} key={h}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {audit.map((a: any) => (
                        <tr key={a.id}>
                          <td className={tdCls}>{formatValue(a.occurred_at)}</td>
                          <td className={tdCls}>{formatValue(a.actor_email || a.actor_id)} / {formatValue(a.actor_role)}</td>
                          <td className={tdCls}>{a.operation}</td>
                          <td className={tdCls}>{a.entity_type}:{formatValue(a.entity_id)}</td>
                          <td className={tdCls}>{formatValue(a.reason)}</td>
                          <td className={tdCls}><pre className="text-[10px] whitespace-pre-wrap">{a.previous_value ? JSON.stringify(a.previous_value).slice(0, 120) : '—'}</pre></td>
                          <td className={tdCls}><pre className="text-[10px] whitespace-pre-wrap">{a.new_value ? JSON.stringify(a.new_value).slice(0, 120) : '—'}</pre></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </PageBody>

      {drilldown && (
        <div className="ci-modal-overlay fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setDrilldown(null)}>
          <div className="ci-modal-panel ci-modal--content ci-modal-body bg-white dark:bg-dark-card overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center gap-3 mb-3">
              <h3 className="ci-modal-title font-black text-slate-900 dark:text-white">
                {drilldown.mode === 'redeem' ? `Canje de cupón ${drilldown.coupon?.code}` : `Detalle de indicador: ${drilldown?.metric?.label || ''}`}
              </h3>
              <button className="ci-modal-close shrink-0 text-slate-400 font-bold" onClick={() => setDrilldown(null)}>✕</button>
            </div>
            {drilldown.mode === 'redeem' ? (
              <div className="space-y-3">
                <p className="text-xs text-blue-700 bg-blue-50 rounded-lg p-3">
                  Cada canje debe vincularse a una venta verificable con importe original. Los costos ausentes permanecen vacíos.
                </p>
                {[
                  ['original_amount', 'Importe original'],
                  ['discount_amount', 'Descuento'],
                  ['final_amount', 'Importe final (opcional)'],
                  ['product_cost', 'Costo del producto/servicio (opcional)'],
                ].map(([k, label]) => (
                  <div key={k}>
                    <label className={labelCls}>{label}</label>
                    <input className={inputCls} type="number" value={redeemForm[k as keyof typeof redeemForm] as string}
                      onChange={(e) => setRedeemForm({ ...redeemForm, [k]: e.target.value })} />
                  </div>
                ))}
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={redeemForm.is_exception}
                    onChange={(e) => setRedeemForm({ ...redeemForm, is_exception: e.target.checked })} />
                  Excepción autorizada (requiere rol y justificación auditada)
                </label>
                {redeemForm.is_exception && (
                  <div>
                    <label className={labelCls}>Justificación de excepción</label>
                    <textarea className={inputCls} rows={2} value={redeemForm.exception_reason}
                      onChange={(e) => setRedeemForm({ ...redeemForm, exception_reason: e.target.value })} />
                  </div>
                )}
                <button className={btnPrimary} onClick={async () => {
                  try {
                    const res = await intelligenceApi.redeemCoupon(drilldown.coupon.id, {
                      original_amount: Number(redeemForm.original_amount),
                      discount_amount: redeemForm.discount_amount ? Number(redeemForm.discount_amount) : 0,
                      final_amount: redeemForm.final_amount ? Number(redeemForm.final_amount) : undefined,
                      product_cost: redeemForm.product_cost ? Number(redeemForm.product_cost) : undefined,
                      is_exception: redeemForm.is_exception,
                      exception_reason: redeemForm.exception_reason || undefined,
                    });
                    setDrilldown(null);
                    setNotice(`Canje registrado y vinculado a venta ${res.saleOperationId}`);
                    await load();
                  } catch (err: any) { setError(err?.response?.data?.message || err?.message); }
                }}>Confirmar canje</button>
              </div>
            ) : (
              <div>
                <div className="rounded-lg bg-blue-50 text-blue-800 p-3 text-xs mb-3">
                  Fórmula: {drilldown?.metric?.formula} {drilldown?.metric?.note ? `· ${drilldown.metric.note}` : ''}
                </div>
                <p className="text-[11px] text-slate-400 mb-2">Checksum de los datos consultados: {drilldown?.reconciliationChecksum}</p>
                <pre className="text-[10px] sm:text-[11px] bg-gray-50 dark:bg-gray-900 rounded-lg p-2.5 sm:p-3 overflow-auto max-h-[min(420px,45dvh)]">
                  {JSON.stringify(drilldown?.details, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {trace && (
        <div className="ci-modal-overlay fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setTrace(null)}>
          <div className="ci-modal-panel ci-modal--content ci-modal-body bg-white dark:bg-dark-card overflow-y-auto shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center gap-3 mb-3">
              <h3 className="ci-modal-title font-black text-slate-900 dark:text-white">Trazabilidad individual del cupón {trace?.coupon?.code}</h3>
              <button className="ci-modal-close shrink-0 text-slate-400 font-bold" onClick={() => setTrace(null)}>✕</button>
            </div>
            <pre className="text-[10px] sm:text-[11px] bg-gray-50 dark:bg-gray-900 rounded-lg p-2.5 sm:p-3 overflow-auto max-h-[min(520px,55dvh)]">
              {JSON.stringify(trace, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
