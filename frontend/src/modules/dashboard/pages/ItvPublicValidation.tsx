import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle, XCircle, Clock, Search, ClipboardCheck, ShieldCheck } from 'lucide-react';
import { checkItvPublic } from '../../../services/api';
import { cn } from '../../../utils/cn';

interface PublicRecord {
  profile_name: string;
  phone: string;
  itv_status: string;
  itv_validated_at: string | null;
  passed: boolean;
}

export const ItvPublicValidation = () => {
  const { token } = useParams<{ token: string }>();
  const [records, setRecords] = useState<PublicRecord[]>([]);
  const [title, setTitle] = useState('Validación CITV');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (searchPhone?: string) => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await checkItvPublic(token, searchPhone);
      setRecords(data.records || []);
      setTitle(data.name || 'Validación CITV');
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'No se pudo consultar el listado. Verifica el enlace.');
    } finally {
      setLoading(false);
      setSearching(false);
    }
  };

  useEffect(() => { load(); }, [token]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true);
    load(phone.trim() || undefined);
  };

  const passedCount = records.filter((r) => r.passed).length;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-dark-bg text-slate-900 dark:text-white">
      <div className="max-w-3xl mx-auto px-4 py-10 sm:py-16">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary-500/10 text-primary-500 mb-4">
            <ClipboardCheck className="w-7 h-7" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">{title}</h1>
          <p className="text-sm text-slate-500 mt-2">
            Consulta si pasaste tu inspección técnica vehicular ingresando tu número de teléfono.
          </p>
        </div>

        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2 mb-6">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ingresa tu número de teléfono"
              className="w-full pl-10 pr-3 py-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-card text-sm outline-none focus:border-primary-500"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-6 py-3 rounded-xl bg-primary-500 text-white text-sm font-bold hover:bg-primary-600 disabled:opacity-50"
          >
            {searching ? 'Consultando…' : 'Consultar'}
          </button>
          {phone && (
            <button type="button" onClick={() => { setPhone(''); load(); }} className="px-4 py-3 rounded-xl border border-slate-200 dark:border-white/10 text-sm font-semibold text-slate-500">
              Ver todos
            </button>
          )}
        </form>

        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-500/20 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300 mb-4">
            {error}
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-white/5 flex items-center justify-between">
            <h2 className="text-sm font-bold">Resultados</h2>
            <span className="text-xs text-slate-500">{passedCount} de {records.length} aprobados</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {loading ? (
              <div className="px-5 py-10 text-center text-sm text-slate-400">Cargando…</div>
            ) : records.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-slate-400">
                No se encontraron resultados para la consulta.
              </div>
            ) : (
              records.map((record, index) => (
                <div key={`${record.phone}-${index}`} className="flex items-center justify-between gap-3 px-5 py-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={cn(
                      'shrink-0 w-9 h-9 rounded-xl flex items-center justify-center',
                      record.passed
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : record.itv_status === 'failed'
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    )}>
                      {record.passed ? <CheckCircle className="w-5 h-5" /> : record.itv_status === 'failed' ? <XCircle className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{record.profile_name}</p>
                      <p className="text-xs text-slate-400 tabular-nums">{record.phone}</p>
                    </div>
                  </div>
                  <span className={cn(
                    'shrink-0 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider',
                    record.passed
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : record.itv_status === 'failed'
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  )}>
                    {record.passed ? 'Pasó CITV' : record.itv_status === 'failed' ? 'No pasó' : 'Pendiente'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4" />
          Los números se muestran parcialmente ocultos para proteger tu privacidad.
        </div>
      </div>
    </div>
  );
};

export default ItvPublicValidation;
