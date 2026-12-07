import { BellRing, PauseCircle, PlayCircle } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const NotifyAgentNode = ({ data, selected }: any) => {
  const routeName = data.routeName || '';
  const alertMessage = data.alertMessage || data.message || '';
  const pauseBot = !!data.pauseBot;

  return (
    <NodeShell
      type="notify_agent"
      title="Notificar Agente"
      subtitle="Alerta de Cambio de Ruta"
      icon={<BellRing className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
    >
      <div className="space-y-2.5">
        {routeName ? (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-700/40">
            <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">Ruta:</span>
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{routeName}</span>
          </div>
        ) : (
          <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700 text-center">
            <span className="text-[11px] text-slate-400 italic">Sin nombre de ruta</span>
          </div>
        )}

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800">
          {alertMessage || 'Se enviará una notificación en tiempo real al panel de agentes.'}
        </p>

        <div className="flex items-center justify-between pt-1">
          <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
            pauseBot
              ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800/50'
              : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50'
          }`}>
            {pauseBot ? <PauseCircle className="w-3 h-3" /> : <PlayCircle className="w-3 h-3" />}
            <span>{pauseBot ? 'Pausa el bot' : 'Bot continúa activo'}</span>
          </div>
        </div>
      </div>
    </NodeShell>
  );
};
