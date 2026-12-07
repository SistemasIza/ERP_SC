import { Handle, Position, useNodesData } from '@xyflow/react';
import { BellRing, ListPlus } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const InteractiveNode = ({ id, data: initialData, selected }: any) => {
  const nodeData = useNodesData(id);
  const data = (nodeData?.data || initialData || {}) as Record<string, any>;
  const buttons = data.buttons || [];

  return (
    <NodeShell
      type="interactive"
      title="Botones Interactivos"
      subtitle="Menú de Opciones"
      icon={<ListPlus className="w-4 h-4" />}
      selected={selected}
      widthClass="w-80"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-3">
        {data.bodyText ? (
          <p className="text-[13px] text-slate-700 dark:text-slate-200 font-medium leading-relaxed whitespace-pre-wrap break-words">
            {data.bodyText}
          </p>
        ) : (
          <p className="text-xs text-slate-400 italic">Configura el mensaje principal...</p>
        )}

        <div className="space-y-2 pt-1">
          {buttons.map((btn: any, i: number) => (
            <div key={btn.id || `btn-${i}`} className="relative">
              <div className="px-3.5 py-2 bg-violet-50/80 dark:bg-violet-500/10 border border-violet-200/80 dark:border-violet-800/50 rounded-xl text-xs font-bold text-violet-700 dark:text-violet-300 flex items-center justify-between gap-2">
                <span className="truncate">{btn.text || btn.title}</span>
                {btn.notifyAgent && (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[9px] font-bold shrink-0"
                    title="Notifica a un agente humano si elige esta opción"
                  >
                    <BellRing className="w-2.5 h-2.5" />
                    Agente
                  </span>
                )}
              </div>
              <Handle
                type="source"
                position={Position.Right}
                id={btn.id || `btn-${i}`}
                className="!w-3.5 !h-3.5 !-right-[22px] !top-1/2 !-translate-y-1/2 !bg-white dark:!bg-slate-900 !border-2 !border-violet-500 hover:!bg-violet-500 !shadow-md transition-transform duration-150 hover:!scale-125"
              />
            </div>
          ))}
          {buttons.length === 0 && (
            <div className="py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-center">
              <span className="text-xs text-slate-400 italic">Sin botones</span>
            </div>
          )}
        </div>
      </div>
    </NodeShell>
  );
};
