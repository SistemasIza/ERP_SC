import { useNodesData } from '@xyflow/react';
import { Phone } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const CapturePhoneNode = ({ id, data: initialData, selected }: any) => {
  const nodeData = useNodesData(id);
  const data = (nodeData?.data || initialData || {}) as Record<string, any>;

  return (
    <NodeShell
      type="capture_phone"
      title="Capturar Celular"
      subtitle="Validación Automática"
      icon={<Phone className="w-4 h-4" />}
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
            <span className="text-xs text-slate-400 italic">Configura el mensaje...</span>
          </div>
        )}
        <div className="flex items-center flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[10px] font-bold bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 px-2 py-0.5 rounded-md border border-sky-200/70 dark:border-sky-800/50">
            @telefono
          </span>
          <span className="text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-2 py-0.5 rounded-md border border-emerald-200/70 dark:border-emerald-800/50">
            Validación automática
          </span>
        </div>
      </div>
    </NodeShell>
  );
};
