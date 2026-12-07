import { Sparkles, UserCheck } from 'lucide-react';
import { NodeShell } from './NodeShell';

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  custom: 'Custom',
};

const MODEL_LABELS: Record<string, string> = {
  'gpt-4o': 'GPT-4o',
  'gpt-4o-mini': 'GPT-4o Mini',
  'gpt-3.5-turbo': 'GPT-3.5 Turbo',
  'claude-3-opus': 'Claude 3 Opus',
  'claude-3-sonnet': 'Claude 3 Sonnet',
  'claude-3-haiku': 'Claude 3 Haiku',
};

export const LlmNode = ({ data, selected }: any) => {
  const provider = data.provider || '';
  const model = data.model || '';
  const systemPrompt = data.systemPrompt || '';
  const autoHandoff = data.autoHandoff || false;
  const handoffThreshold = data.handoffThreshold ?? 0.6;

  return (
    <NodeShell
      type="llm"
      title="IA Completa"
      subtitle="Respuesta LLM"
      icon={<Sparkles className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-2.5">
        {provider ? (
          <>
            <div className="flex items-center justify-between px-3 py-1.5 bg-purple-50 dark:bg-purple-500/10 rounded-xl border border-purple-200/70 dark:border-purple-800/50">
              <span className="text-[11px] font-bold text-purple-700 dark:text-purple-300">
                {PROVIDER_LABELS[provider] || provider}
              </span>
              {model && (
                <span className="text-[11px] font-semibold text-purple-500 dark:text-purple-400">
                  {MODEL_LABELS[model] || model}
                </span>
              )}
            </div>
            {systemPrompt && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 italic leading-relaxed line-clamp-2 px-1">
                "{systemPrompt.substring(0, 80)}{systemPrompt.length > 80 ? '...' : ''}"
              </div>
            )}
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-semibold px-1">
              <Sparkles className="w-3 h-3 text-purple-400" />
              <span>Temperatura: {data.temperature || 0.7}</span>
            </div>
            {autoHandoff && (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-50 dark:bg-red-500/10 rounded-xl border border-red-200 dark:border-red-800/50">
                <UserCheck className="w-3.5 h-3.5 text-red-500 shrink-0" />
                <span className="text-[10px] font-bold text-red-600 dark:text-red-400">
                  Auto-escalado: &lt;{Math.round(handoffThreshold * 100)}% confianza
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center justify-center py-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            <span className="text-xs text-slate-400 italic">Sin configurar</span>
          </div>
        )}
      </div>
    </NodeShell>
  );
};
