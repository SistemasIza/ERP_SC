import { FileText, Film, Image, Music, Paperclip } from 'lucide-react';
import { NodeShell } from './NodeShell';

const MEDIA_META: Record<string, { label: string; icon: any }> = {
  image: { label: 'Imagen', icon: Image },
  video: { label: 'Video', icon: Film },
  audio: { label: 'Audio', icon: Music },
  document: { label: 'Documento', icon: FileText },
};

export const MediaNode = ({ data, selected }: any) => {
  const mediaType = data.mediaType || 'image';
  const meta = MEDIA_META[mediaType] || MEDIA_META.document;
  const Icon = meta.icon;
  const fileName = data.fileName || data.uploadFileName || '';
  const mediaUrl = data.mediaUrl || '';

  return (
    <NodeShell
      type="media"
      title="Multimedia"
      subtitle={meta.label}
      icon={<Icon className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      {mediaUrl ? (
        <div className="space-y-2.5">
          <div className="aspect-video bg-slate-50 dark:bg-slate-800/60 rounded-xl flex items-center justify-center border border-slate-200 dark:border-slate-700 overflow-hidden">
            {mediaType === 'image' ? (
              <img
                src={mediaUrl}
                alt={fileName || 'Imagen'}
                className="w-full h-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                  (e.target as HTMLImageElement).nextElementSibling?.classList.remove('hidden');
                }}
              />
            ) : null}
            <div className={mediaType === 'image' ? 'hidden w-full h-full items-center justify-center' : 'w-full h-full flex items-center justify-center'}>
              <Icon className={`w-8 h-8 ${mediaType === 'image' ? 'text-rose-400/70' : 'text-slate-400 dark:text-slate-500'}`} />
            </div>
          </div>
          {fileName && (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              <Paperclip className="w-3 h-3 shrink-0" />
              <span className="truncate font-mono">{fileName}</span>
            </div>
          )}
          <div className="text-[11px] text-slate-400 font-medium truncate font-mono" title={mediaUrl}>
            {mediaUrl}
          </div>
          {data.caption && (
            <div className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 border-l-2 border-rose-400 pl-2.5 py-0.5">
              {data.caption}
            </div>
          )}
        </div>
      ) : (
        <div className="py-6 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <Icon className="w-7 h-7 text-slate-300 dark:text-slate-600 mb-1.5" />
          <span className="text-xs text-slate-400 italic">Sin archivo configurado</span>
        </div>
      )}
    </NodeShell>
  );
};
