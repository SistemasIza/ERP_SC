import { memo, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useNodes,
  useReactFlow,
  type EdgeProps,
  type Edge,
  type Node,
  MarkerType,
} from '@xyflow/react';
import { X } from 'lucide-react';

export const edgeColorMap: Record<string, string> = {
  trigger: '#10b981',
  text: '#3b82f6',
  interactive: '#8b5cf6',
  confirmation: '#14b8a6',
  media: '#f43f5e',
  catalog: '#f59e0b',
  capture: '#06b6d4',
  capture_phone: '#0ea5e9',
  condition: '#f59e0b',
  delay: '#64748b',
  webhook: '#f97316',
  handoff: '#ef4444',
  notify_agent: '#f59e0b',
  llm: '#7c3aed',
  knowledge_retrieval: '#14b8a6',
  email: '#ec4899',
};

function colorForNode(node: Node | undefined): string {
  const type = (node as any)?.type as string | undefined;
  return edgeColorMap[type || ''] || '#6366f1';
}

function CustomEdge({
  id,
  source,
  sourceHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps) {
  const [hovered, setHovered] = useState(false);
  const nodes = useNodes();
  const { setEdges } = useReactFlow();
  const sourceNode = nodes.find((n) => n.id === source);
  const edgeData = data as Record<string, unknown> | undefined;

  // Color semantic handles (true/yes = emerald, false/no = rose)
  let color = typeof edgeData?.color === 'string' ? edgeData.color : colorForNode(sourceNode);
  if (sourceHandleId === 'true' || sourceHandleId === 'confirm_yes') {
    color = '#10b981';
  } else if (sourceHandleId === 'false' || sourceHandleId === 'confirm_no') {
    color = '#f43f5e';
  }

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.35,
  });

  const showLabel = typeof edgeData?.label === 'string' && edgeData.label.trim() !== '';
  const isActive = selected || hovered;

  const arrow = {
    type: MarkerType.ArrowClosed,
    color,
    width: isActive ? 22 : 18,
    height: isActive ? 22 : 18,
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEdges((eds) => eds.filter((edge) => edge.id !== id));
  };

  return (
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="group"
    >
      {/* Subtle glow underlayer when hovered or selected */}
      {isActive && (
        <path
          d={edgePath}
          fill="none"
          stroke={color}
          strokeWidth={8}
          strokeOpacity={0.18}
          strokeLinecap="round"
        />
      )}

      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={24}
        markerEnd={arrow as never}
        style={{
          stroke: color,
          strokeWidth: isActive ? 3 : 2.2,
          strokeOpacity: isActive ? 1 : 0.78,
          strokeDasharray: selected ? '6 4' : undefined,
          transition: 'stroke-width 0.15s ease, stroke-opacity 0.15s ease',
        }}
        className="flow-edge-path"
      />

      {(showLabel || isActive) && (
        <EdgeLabelRenderer>
          <div
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="absolute pointer-events-auto nodrag nopan flex items-center gap-1"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              zIndex: isActive ? 50 : 10,
            }}
          >
            {showLabel && (
              <span
                className="text-[10px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap shadow-md border border-white/20"
                style={{
                  color: '#fff',
                  background: color,
                }}
              >
                {typeof edgeData?.label === 'string' ? edgeData.label : ''}
              </span>
            )}
            {isActive && (
              <button
                type="button"
                onClick={handleDelete}
                title="Eliminar conexión"
                className="w-5 h-5 rounded-full bg-white dark:bg-slate-800 text-slate-500 hover:text-white hover:bg-rose-500 border border-slate-200 dark:border-slate-700 shadow-md flex items-center justify-center transition-all hover:scale-110"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

export default memo(CustomEdge);

export type { Edge, Node };
