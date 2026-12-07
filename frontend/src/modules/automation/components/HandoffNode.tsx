import { PauseCircle, UserCheck } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const HandoffNode = ({ data, selected }: any) => {
  return (
    <NodeShell
      type="handoff"
      title="Agente Humano"
      subtitle="Transferir y Pausar Bot"
      icon={<UserCheck className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      hasSource={false}
    >
      <div className="space-y-3">
        <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
          <p className="text-xs text-slate-600 dark:text-slate-300 italic leading-relaxed text-center font-medium">
            "{data.message || 'El bot se pausará para que intervenga un humano.'}"
          </p>
        </div>
        <div className="flex justify-center">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-red-50 dark:bg-red-500/10 rounded-full border border-red-200 dark:border-red-800/50">
            <PauseCircle className="w-3 h-3 text-red-500" />
            <span className="text-[10px] font-bold text-red-600 dark:text-red-400">Bot pausado hasta atención</span>
          </div>
        </div>
      </div>
    </NodeShell>
  );
};
