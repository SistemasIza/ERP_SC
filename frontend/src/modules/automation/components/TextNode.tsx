import { useNodesData } from '@xyflow/react';
import { MessageSquare } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const TextNode = ({ id, data: initialData, selected }: any) => {
  const nodeData = useNodesData(id);
  const data = (nodeData?.data || initialData || {}) as Record<string, any>;
  const text = data.text || '';

  return (
    <NodeShell
      type="text"
      title="Enviar Mensaje"
      subtitle="Texto Simple"
      icon={<MessageSquare className="w-4 h-4" />}
      selected={selected}
      widthClass="w-80"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {text ? (
        <p className="text-[13px] text-slate-700 dark:text-slate-200 font-medium leading-relaxed whitespace-pre-wrap break-words bg-slate-50/80 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
          {text}
        </p>
      ) : (
        <div className="flex items-center justify-center py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <span className="text-xs text-slate-400 italic">Sin mensaje configurado</span>
        </div>
      )}
    </NodeShell>
  );
};
