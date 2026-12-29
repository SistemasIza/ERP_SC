import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle, ClipboardCheck, MessageSquare, RefreshCw, Search, Trash2,
  Pencil, Link2, Copy, ExternalLink, Plus, X, Check, XCircle,
} from 'lucide-react';
import {
  getItvDashboard, getItvRecords, getItvPublicLink, setItvPublicLink,
  syncItvRecords, createItvRecord, updateItvRecord, deleteItvRecord,
  getSedes, type ItvBoard, type ItvMetrics, type ItvRecord, type Sede,
} from '../../../services/api';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageBody } from '../../../components/layout/PageBody';
import { PageHeader } from '../../../components/layout/PageHeader';
import { HeaderButton } from '../../../components/ui/HeaderButton';
import { ITVStatsCard } from '../components/ITVStatsCard';
import { cn } from '../../../utils/cn';

const BOARDS: Array<{ id: ItvBoard; label: string; description: string; icon: typeof CheckCircle }> = [
  { id: 'valid', label: 'Números válidos', description: 'Números reales de la base de datos (sin números fake)', icon: CheckCircle },
  { id: 'interactions', label: 'Clientes que interactúan', description: 'Respondieron al mensaje recibido (excluye quienes no son la persona de contacto)', icon: MessageSquare },
  { id: 'itv', label: 'Clientes que pasaron CITV', description: 'Validados por el counter o por cupón del CRM', icon: ClipboardCheck },
];

const EMPTY_METRICS: ItvMetrics = {
  validNumbers: 0, interactingCustomers: 0, customersWithITV: 0,
};

const emptyForm = {
  phone_number: '',
  profile_name: '',
  sede_id: '',
  itv_origin_answer: '',
  itv_coupon_code: '',
  itv_source: 'counter',
  itv_status: 'pending' as 'pending' | 'passed' | 'failed',
};

export const ItvBoards = ({ embedded = false }: { embedded?: boolean } = {}) => {
  const [metrics, setMetrics] = useState<ItvMetrics>(EMPTY_METRICS);
  const [board, setBoard] = useState<ItvBoard>('valid');
  const [records, setRecords] = useState<ItvRecord[]>([]);
  const [sedes, setSedes] = useState<Sede[]>([]);
  const [sedeId, setSedeId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [error, setError] = useState<string | null>(null);
  const [publicLink, setPublicLink] = useState<{ token: string; name: string; is_active: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, r, l] = await Promise.all([
        getItvDashboard(sedeId || undefined),
        getItvRecords({ board, search: search || undefined, sedeId: sedeId || undefined, limit: 200 }),
        getItvPublicLink().catch(() => null),
      ]);
      setMetrics(m);
      setRecords(r.records || []);
      setPublicLink(l);
      setError(null);
    } catch (e: any) {
      setError(e?.response?.data?.error || 'No se pudieron cargar los tableros CITV');
    } finally {
      setLoading(false);
    }
  }, [board, search, sedeId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    getSedes().then(setSedes).catch(() => setSedes([]));
  }, []);

  const sedeName = (id: string | null) => sedes.find((s) => s.id === id)?.name || null;

  const handleSync = async () => {
    setSyncing(true);
    try {
      await syncItvRecords();
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.error || 'No se pudo sincronizar desde la base de datos');
    } finally {
      setSyncing(false);
    }
  };

  const openEdit = (record: ItvRecord) => {
    setEditing(record.id);
    setForm({
      phone_number: record.phone_number,
      profile_name: record.profile_name || '',
      sede_id: record.sede_id || '',
      itv_origin_answer: record.itv_origin_answer || '',
      itv_coupon_code: record.itv_coupon_code || '',
      itv_source: (record.itv_source as any) || 'counter',
      itv_status: record.itv_status,
    });
  };

  const resetForm = () => {
    setEditing(null);
    setForm({ ...emptyForm });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.phone_number.trim()) return;
    try {
      if (editing) {
        await updateItvRecord(editing, form as any);
      } else {
        await createItvRecord(form as any);
      }
      resetForm();
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo guardar el registro');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('¿Eliminar este registro del tablero?')) return;
    try {
      await deleteItvRecord(id);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo eliminar el registro');
    }
  };

  const setItvStatus = async (record: ItvRecord, status: 'passed' | 'failed' | 'pending') => {
    try {
      await updateItvRecord(record.id, { itv_status: status, itv_source: 'counter' });
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo actualizar el estado CITV');
    }
  };

  const togglePublicLink = async () => {
    if (!publicLink) return;
    const updated = await setItvPublicLink(!publicLink.is_active);
    setPublicLink((prev) => prev ? { ...prev, ...updated } : prev);
  };

  const copyLink = async () => {
    if (!publicLink) return;
    const url = `${window.location.origin}/validar-citv/${publicLink.token}`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const activeBoard = BOARDS.find((b) => b.id === board)!;

  const sedeFilter = (
    <select
      value={sedeId}
      onChange={(e) => setSedeId(e.target.value)}
      className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500"
    >
      <option value="">Todas las sedes</option>
      {sedes.map((s) => (
        <option key={s.id} value={s.id}>{s.name}</option>
      ))}
    </select>
  );

  const actionButtons = (
    <>
      <HeaderButton variant="ghost" onClick={handleSync} icon={<RefreshCw className={cn('w-4 h-4', syncing && 'animate-spin')} />}>
        {syncing ? 'Sincronizando…' : 'Sincronizar desde BD'}
      </HeaderButton>
      <HeaderButton variant="primary" onClick={() => { resetForm(); document.getElementById('itv-form')?.scrollIntoView({ behavior: 'smooth' }); }} icon={<Plus className="w-4 h-4" />}>
        Registrar cliente
      </HeaderButton>
    </>
  );

  const content = (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <ITVStatsCard title="Números válidos" value={metrics.validNumbers.toLocaleString()} icon={<CheckCircle className="w-5 h-5" />} delay={0.1} status="valid" sparkline={[metrics.validNumbers]} />
            <ITVStatsCard title="Clientes que interactúan" value={metrics.interactingCustomers.toLocaleString()} icon={<MessageSquare className="w-5 h-5" />} delay={0.2} status="warning" sparkline={[metrics.interactingCustomers]} />
            <ITVStatsCard title="Clientes que pasaron ITV" value={metrics.customersWithITV.toLocaleString()} icon={<ClipboardCheck className="w-5 h-5" />} delay={0.3} status="valid" sparkline={[metrics.customersWithITV]} />
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-500/20 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Enlace público para validación externa */}
          <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-primary-500/10 text-primary-500"><Link2 className="w-5 h-5" /></div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Validación pública CITV</h3>
                  <p className="text-xs text-slate-500 mt-1">Comparte este enlace con usuarios externos para que consulten si pasaron su CITV.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={togglePublicLink}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-semibold border',
                    publicLink?.is_active
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-white/10 text-slate-500'
                  )}
                >
                  {publicLink?.is_active ? 'Enlace activo' : 'Enlace desactivado'}
                </button>
                <button onClick={copyLink} disabled={!publicLink} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-200 disabled:opacity-50">
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copiado' : 'Copiar enlace'}
                </button>
                {publicLink && (
                  <a href={`/validar-citv/${publicLink.token}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary-500 text-white">
                    Abrir <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Tablero seleccionado */}
          <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-card overflow-hidden">
            <div className="p-5 border-b border-slate-100 dark:border-white/5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">{activeBoard.label}</h3>
                  <p className="text-xs text-slate-500 mt-1">{activeBoard.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  {sedeFilter}
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar por teléfono, nombre o cupón…"
                      className="pl-9 pr-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500 w-72"
                    />
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-4">
                {BOARDS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setBoard(item.id)}
                      className={cn(
                        'inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-colors',
                        board === item.id
                          ? 'bg-primary-500 text-white'
                          : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" /> {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-white/5 text-left text-[10px] font-black uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-3">Teléfono</th>
                    <th className="px-5 py-3">Cliente</th>
                    <th className="px-5 py-3">Sede</th>
                    <th className="px-5 py-3">Detalle</th>
                    <th className="px-5 py-3">CITV</th>
                    <th className="px-5 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {loading ? (
                    <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">Cargando…</td></tr>
                  ) : records.length === 0 ? (
                    <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No hay registros en este tablero.</td></tr>
                  ) : (
                    records.map((record) => (
                      <tr key={record.id} className="hover:bg-slate-50/60 dark:hover:bg-white/5">
                        <td className="px-5 py-3 font-medium text-slate-800 dark:text-slate-100 tabular-nums">{record.phone_number}</td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-300">{record.profile_name || '—'}</td>
                        <td className="px-5 py-3 text-slate-500 dark:text-slate-400 text-xs">{sedeName(record.sede_id) || '—'}</td>
                        <td className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                          {record.itv_origin_answer || record.itv_coupon_code || record.interaction_excluded_reason || (record.has_interacted ? 'Respondió el mensaje' : '—')}
                        </td>
                        <td className="px-5 py-3">
                          <span className={cn(
                            'inline-flex px-2 py-1 rounded-md text-[10px] font-bold uppercase',
                            record.itv_status === 'passed' && 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                            record.itv_status === 'failed' && 'bg-red-500/10 text-red-600 dark:text-red-400',
                            record.itv_status === 'pending' && 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
                          )}>
                            {record.itv_status}
                          </span>
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button onClick={() => setItvStatus(record, 'passed')} title="Marcar CITV aprobado" className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-500/10"><CheckCircle className="w-4 h-4" /></button>
                            <button onClick={() => setItvStatus(record, 'failed')} title="Marcar CITV rechazado" className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10"><XCircle className="w-4 h-4" /></button>
                            <button onClick={() => openEdit(record)} title="Editar" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-500/10"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => handleDelete(record.id)} title="Eliminar" className="p-1.5 rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Formulario del counter */}
          <form id="itv-form" onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-card p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {editing ? 'Editar registro' : 'Registrar cliente (counter)'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">Se registra cómo se enteró del servicio y/o el cupón del CRM.</p>
              </div>
              {editing && <button type="button" onClick={resetForm} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"><X className="w-4 h-4" /></button>}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Teléfono *
                <input value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500" placeholder="987654321" required />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Nombre del cliente
                <input value={form.profile_name} onChange={(e) => setForm({ ...form, profile_name: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500" placeholder="Nombre completo" />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Sede
                <select value={form.sede_id} onChange={(e) => setForm({ ...form, sede_id: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500">
                  <option value="">Sin sede</option>
                  {sedes.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                ¿Cómo se enteró de nuestro servicio?
                <input value={form.itv_origin_answer} onChange={(e) => setForm({ ...form, itv_origin_answer: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500" placeholder="Ej. Recomendación, WhatsApp, redes…" />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Cupón del CRM
                <input value={form.itv_coupon_code} onChange={(e) => setForm({ ...form, itv_coupon_code: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500" placeholder="Código del cupón" />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Origen
                <select value={form.itv_source} onChange={(e) => setForm({ ...form, itv_source: e.target.value })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500">
                  <option value="counter">Counter</option>
                  <option value="coupon">Cupón CRM</option>
                  <option value="flow">Flujo / chatbot</option>
                  <option value="manual">Manual</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
                Estado CITV
                <select value={form.itv_status} onChange={(e) => setForm({ ...form, itv_status: e.target.value as any })} className="px-3 py-2 rounded-lg text-sm border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-slate-800 dark:text-white outline-none focus:border-primary-500">
                  <option value="pending">Pendiente</option>
                  <option value="passed">Aprobado</option>
                  <option value="failed">Rechazado</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end mt-4">
              <button type="submit" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-primary-500 text-white hover:bg-primary-600">
                <Check className="w-4 h-4" /> {editing ? 'Guardar cambios' : 'Registrar cliente'}
              </button>
            </div>
          </form>
        </div>
  );

  if (embedded) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {sedeFilter}
          <div className="flex flex-wrap gap-2">{actionButtons}</div>
        </div>
        {content}
      </div>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Tableros"
        highlight="CITV"
        description="Números válidos, clientes que interactúan y clientes que pasaron su CITV. Datos reales de la base de datos."
        icon={ClipboardCheck}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {sedeFilter}
            {actionButtons}
          </div>
        }
      />

      <PageBody>
        {content}
      </PageBody>
    </PageContainer>
  );
};

export default ItvBoards;
