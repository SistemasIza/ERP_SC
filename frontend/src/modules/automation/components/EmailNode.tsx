import { Mail } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const EmailNode = ({ data, selected }: any) => {
  return (
    <NodeShell
      type="email"
      title="Enviar Correo"
      subtitle="Email Automático"
      icon={<Mail className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {data.toEmail ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 bg-pink-50/70 dark:bg-pink-500/10 px-2.5 py-1.5 rounded-lg border border-pink-200/60 dark:border-pink-800/40">
            <span className="text-[10px] font-bold text-pink-600 dark:text-pink-400">Para:</span>
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">{data.toEmail}</span>
          </div>
          {data.subject && (
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate italic px-1">
              {data.subject}
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-center py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <span className="text-xs text-slate-400 italic">Sin destinatario</span>
        </div>
      )}
    </NodeShell>
  );
};
