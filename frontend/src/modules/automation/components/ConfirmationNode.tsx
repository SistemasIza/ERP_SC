import { Handle, Position, useNodesData } from '@xyflow/react';
import { CheckCircle2 } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const ConfirmationNode = ({ id, data: initialData, selected }: any) => {
  const nodeData = useNodesData(id);
  const data = (nodeData?.data || initialData || {}) as Record<string, any>;
  const question = data.bodyText || data.question || '¿Confirmas esta acción?';
  const yesLabel = data.yesLabel || '✅ Sí';
  const noLabel = data.noLabel || '❌ No';

  return (
    <NodeShell
      type="confirmation"
      title="Confirmación"
      subtitle="Respuesta Sí / No"
      icon={<CheckCircle2 className="w-4 h-4" />}
      selected={selected}
      widthClass="w-80"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-3">
        {question ? (
          <p className="text-[13px] text-slate-700 dark:text-slate-200 font-medium leading-relaxed whitespace-pre-wrap break-words">
            {question}
          </p>
        ) : (
          <span className="text-xs text-slate-400 italic">Sin configurar</span>
        )}
        <div className="grid grid-cols-2 gap-2 pt-1 pb-2">
          <div className="relative">
            <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-800/50 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-300 text-center">
              {yesLabel}
            </div>
            <Handle
              type="source"
              position={Position.Bottom}
              id="confirm_yes"
              className="!left-1/2 !-bottom-[22px] !w-3.5 !h-3.5 !bg-white dark:!bg-slate-900 !border-2 !border-emerald-500 hover:!bg-emerald-500 !shadow-md transition-transform duration-150 hover:!scale-125"
            />
          </div>
          <div className="relative">
            <div className="px-3 py-2 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-800/50 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300 text-center">
              {noLabel}
            </div>
            <Handle
              type="source"
              position={Position.Bottom}
              id="confirm_no"
              className="!left-1/2 !-bottom-[22px] !w-3.5 !h-3.5 !bg-white dark:!bg-slate-900 !border-2 !border-rose-500 hover:!bg-rose-500 !shadow-md transition-transform duration-150 hover:!scale-125"
            />
          </div>
        </div>
      </div>
    </NodeShell>
  );
};
