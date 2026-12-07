import { Zap } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const TriggerNode = ({ data, selected }: any) => {
  const keywords = data.keywords || [];

  return (
    <NodeShell
      type="trigger"
      title="Disparador"
      subtitle="Inicio del Flujo"
      icon={<Zap className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      hasTarget={false}
      hasSource={true}
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
      headerRight={
        <span className="flex h-2 w-2 relative">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
        </span>
      }
    >
      <div>
        <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2 block">
          Palabras Clave
        </label>
        <div className="flex flex-wrap gap-1.5">
          {keywords.length > 0 ? (
            keywords.map((kw: string, i: number) => (
              <span
                key={i}
                className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-500/10 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 rounded-lg border border-emerald-200/70 dark:border-emerald-800/50"
              >
                {kw}
              </span>
            ))
          ) : (
            <span className="text-xs text-slate-400 italic">Sin palabras clave</span>
          )}
        </div>
      </div>
    </NodeShell>
  );
};
