import { Library } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const KnowledgeRetrievalNode = ({ data, selected }: any) => {
  const kbName = data.knowledgeBaseName || '';
  const queryTemplate = data.queryTemplate || '';
  const topK = data.topK || 3;

  return (
    <NodeShell
      type="knowledge_retrieval"
      title="Base de Conocimiento"
      subtitle="Búsqueda RAG"
      icon={<Library className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-2.5">
        {kbName ? (
          <>
            <div className="flex items-center gap-2 px-3 py-2 bg-teal-50 dark:bg-teal-500/10 rounded-xl border border-teal-200/70 dark:border-teal-800/50">
              <Library className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span className="text-xs font-bold text-teal-700 dark:text-teal-300 truncate">
                {kbName}
              </span>
            </div>
            {queryTemplate && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed px-1">
                Query: <span className="font-semibold italic">"{queryTemplate.substring(0, 60)}{queryTemplate.length > 60 ? '...' : ''}"</span>
              </div>
            )}
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold px-1">
              <span>Top {topK} resultados</span>
              {data.minSimilarity && (
                <span>· min {Math.round((data.minSimilarity || 0.7) * 100)}%</span>
              )}
            </div>
          </>
        ) : (
          <div className="flex items-center justify-center py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            <span className="text-xs text-slate-400 italic">Sin base asignada</span>
          </div>
        )}
      </div>
    </NodeShell>
  );
};
