import { Image, Play } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const MediaNode = ({ data, selected }: any) => {
  return (
    <NodeShell
      type="media"
      title="Multimedia"
      subtitle="Imagen / Video / Doc"
      icon={<Image className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {data.mediaUrl ? (
        <div className="space-y-2.5">
          <div className="aspect-video bg-slate-50 dark:bg-slate-800/60 rounded-xl flex items-center justify-center border border-slate-200 dark:border-slate-700 overflow-hidden">
            <Play className="w-8 h-8 text-rose-400/70" />
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate font-mono">
            {data.mediaUrl}
          </div>
          {data.caption && (
            <div className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 border-l-2 border-rose-400 pl-2.5 py-0.5">
              {data.caption}
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <Image className="w-7 h-7 text-slate-300 dark:text-slate-600 mb-1.5" />
          <span className="text-xs text-slate-400 italic">Sin archivo configurado</span>
        </div>
      )}
    </NodeShell>
  );
};
