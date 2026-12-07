import { Clock } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const DelayNode = ({ data, selected }: any) => {
  const seconds = data.delaySeconds || 3;
  const displayTime = seconds >= 60 ? `${(seconds / 60).toFixed(1)}m` : `${seconds}s`;

  return (
    <NodeShell
      type="delay"
      title="Espera"
      subtitle="Pausa Temporal"
      icon={<Clock className="w-4 h-4" />}
      selected={selected}
      widthClass="w-56"
    >
      <div className="py-2 text-center">
        <span className="text-3xl font-black text-slate-800 dark:text-white tracking-tight">
          {displayTime}
        </span>
        <p className="text-[11px] font-medium text-slate-400 mt-1">Pausa en el flujo</p>
      </div>
    </NodeShell>
  );
};
