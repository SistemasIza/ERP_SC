import { Webhook } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const WebhookNode = ({ data, selected }: any) => {
  return (
    <NodeShell
      type="webhook"
      title="Webhook / API"
      subtitle="Integración Externa"
      icon={<Webhook className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {data.url ? (
        <div className="space-y-2">
          <span className="inline-block px-2 py-0.5 bg-orange-50 dark:bg-orange-500/10 text-[10px] font-bold text-orange-600 dark:text-orange-400 rounded-md border border-orange-200/70 dark:border-orange-800/50 uppercase">
            {data.method || 'POST'}
          </span>
          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700/60">
            {data.url}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-center py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <span className="text-xs text-slate-400 italic">Sin URL configurada</span>
        </div>
      )}
    </NodeShell>
  );
};
