import { useNodesData } from '@xyflow/react';
import { BrainCircuit } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const CaptureNode = ({ id, data: initialData, selected }: any) => {
  const nodeData = useNodesData(id);
  const data = (nodeData?.data || initialData || {}) as Record<string, any>;

  return (
    <NodeShell
      type="capture"
      title="Capturar Dato"
      subtitle="Guardar en Variable"
      icon={<BrainCircuit className="w-4 h-4" />}
      selected={selected}
      widthClass="w-80"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-3">
        {data.question ? (
          <p className="text-[13px] text-slate-700 dark:text-slate-200 font-medium leading-relaxed whitespace-pre-wrap">
            {data.question}
          </p>
        ) : (
          <div className="flex items-center justify-center py-3 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            <span className="text-xs text-slate-400 italic">Sin pregunta</span>
          </div>
        )}
        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[11px] font-bold bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 px-2.5 py-1 rounded-lg border border-cyan-200/70 dark:border-cyan-800/50">
            @{data.variableName || 'variable'}
          </span>
          {['telefono', 'phone', 'celular'].some((kw) =>
            (data.variableName || '').toLowerCase().includes(kw)
          ) && (
            <span className="text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800/50">
              Teléfono del contacto
            </span>
          )}
        </div>
      </div>
    </NodeShell>
  );
};
