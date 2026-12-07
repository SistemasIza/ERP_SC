import { Handle, Position } from '@xyflow/react';
import { GitBranch } from 'lucide-react';
import { NodeShell } from './NodeShell';

export const ConditionNode = ({ data, selected }: any) => {
  const variable = data.variable || '';
  const operator = data.operator || 'exists';
  const value = data.value || '';
  const label = data.conditionLabel || '';

  const operatorLabel: Record<string, string> = {
    exists: 'existe',
    equals: '==',
    notEquals: '!=',
    contains: 'contiene',
    greaterThan: '>',
    lessThan: '<',
    empty: 'vacío',
  };

  return (
    <NodeShell
      type="condition"
      title="Condición"
      subtitle="Bifurcación Si / No"
      icon={<GitBranch className="w-4 h-4" />}
      selected={selected}
      widthClass="w-72"
      hasSource={false}
      notifyAgent={!!data.notifyAgent}
      notifyRouteName={data.notifyRouteName}
    >
      <div className="space-y-3">
        {variable ? (
          <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 dark:bg-amber-500/10 rounded-xl border border-amber-200/80 dark:border-amber-800/50">
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
              @{variable} {operatorLabel[operator] || operator} {value ? `"${value}"` : ''}
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-center py-3 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            <span className="text-xs text-slate-400 italic">Sin configurar</span>
          </div>
        )}
        {label && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium text-center italic">{label}</div>
        )}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="relative flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-800/40">
            <div className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">Sí</span>
          </div>
          <div className="relative flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-800/40">
            <div className="w-2 h-2 rounded-full bg-rose-500" />
            <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">No</span>
          </div>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        id="true"
        className="!left-12 !-bottom-2 !w-3.5 !h-3.5 !bg-white dark:!bg-slate-900 !border-2 !border-emerald-500 hover:!bg-emerald-500 !shadow-md transition-transform duration-150 hover:!scale-125"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="false"
        className="!right-12 !left-auto !-bottom-2 !w-3.5 !h-3.5 !bg-white dark:!bg-slate-900 !border-2 !border-rose-500 hover:!bg-rose-500 !shadow-md transition-transform duration-150 hover:!scale-125"
      />
    </NodeShell>
  );
};
