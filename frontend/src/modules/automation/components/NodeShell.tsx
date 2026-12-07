import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { BellRing } from 'lucide-react';

export interface NodeTheme {
  accent: string;
  headerBg: string;
  iconBg: string;
  iconText: string;
  border: string;
  ring: string;
  handleBorder: string;
  handleHoverBg: string;
  badgeBg: string;
  badgeText: string;
}

export const NODE_THEMES: Record<string, NodeTheme> = {
  trigger: {
    accent: '#10b981',
    headerBg: 'bg-gradient-to-r from-emerald-500/12 via-emerald-500/5 to-transparent dark:from-emerald-500/20 dark:via-emerald-500/5',
    iconBg: 'bg-emerald-500 text-white shadow-emerald-500/25',
    iconText: 'text-emerald-600 dark:text-emerald-400',
    border: 'border-emerald-200/80 dark:border-emerald-800/60',
    ring: 'ring-2 ring-emerald-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-emerald-500/15',
    handleBorder: '!border-emerald-500',
    handleHoverBg: 'hover:!bg-emerald-500',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200/70 dark:border-emerald-700/40',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
  },
  text: {
    accent: '#3b82f6',
    headerBg: 'bg-gradient-to-r from-blue-500/12 via-blue-500/5 to-transparent dark:from-blue-500/20 dark:via-blue-500/5',
    iconBg: 'bg-blue-500 text-white shadow-blue-500/25',
    iconText: 'text-blue-600 dark:text-blue-400',
    border: 'border-blue-200/80 dark:border-blue-800/60',
    ring: 'ring-2 ring-blue-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-blue-500/15',
    handleBorder: '!border-blue-500',
    handleHoverBg: 'hover:!bg-blue-500',
    badgeBg: 'bg-blue-50 dark:bg-blue-500/15 border-blue-200/70 dark:border-blue-700/40',
    badgeText: 'text-blue-700 dark:text-blue-300',
  },
  interactive: {
    accent: '#8b5cf6',
    headerBg: 'bg-gradient-to-r from-violet-500/12 via-violet-500/5 to-transparent dark:from-violet-500/20 dark:via-violet-500/5',
    iconBg: 'bg-violet-500 text-white shadow-violet-500/25',
    iconText: 'text-violet-600 dark:text-violet-400',
    border: 'border-violet-200/80 dark:border-violet-800/60',
    ring: 'ring-2 ring-violet-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-violet-500/15',
    handleBorder: '!border-violet-500',
    handleHoverBg: 'hover:!bg-violet-500',
    badgeBg: 'bg-violet-50 dark:bg-violet-500/15 border-violet-200/70 dark:border-violet-700/40',
    badgeText: 'text-violet-700 dark:text-violet-300',
  },
  confirmation: {
    accent: '#10b981',
    headerBg: 'bg-gradient-to-r from-teal-500/12 via-teal-500/5 to-transparent dark:from-teal-500/20 dark:via-teal-500/5',
    iconBg: 'bg-teal-500 text-white shadow-teal-500/25',
    iconText: 'text-teal-600 dark:text-teal-400',
    border: 'border-teal-200/80 dark:border-teal-800/60',
    ring: 'ring-2 ring-teal-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-teal-500/15',
    handleBorder: '!border-teal-500',
    handleHoverBg: 'hover:!bg-teal-500',
    badgeBg: 'bg-teal-50 dark:bg-teal-500/15 border-teal-200/70 dark:border-teal-700/40',
    badgeText: 'text-teal-700 dark:text-teal-300',
  },
  media: {
    accent: '#f43f5e',
    headerBg: 'bg-gradient-to-r from-rose-500/12 via-rose-500/5 to-transparent dark:from-rose-500/20 dark:via-rose-500/5',
    iconBg: 'bg-rose-500 text-white shadow-rose-500/25',
    iconText: 'text-rose-600 dark:text-rose-400',
    border: 'border-rose-200/80 dark:border-rose-800/60',
    ring: 'ring-2 ring-rose-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-rose-500/15',
    handleBorder: '!border-rose-500',
    handleHoverBg: 'hover:!bg-rose-500',
    badgeBg: 'bg-rose-50 dark:bg-rose-500/15 border-rose-200/70 dark:border-rose-700/40',
    badgeText: 'text-rose-700 dark:text-rose-300',
  },
  catalog: {
    accent: '#f59e0b',
    headerBg: 'bg-gradient-to-r from-amber-500/12 via-amber-500/5 to-transparent dark:from-amber-500/20 dark:via-amber-500/5',
    iconBg: 'bg-amber-500 text-white shadow-amber-500/25',
    iconText: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-200/80 dark:border-amber-800/60',
    ring: 'ring-2 ring-amber-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-amber-500/15',
    handleBorder: '!border-amber-500',
    handleHoverBg: 'hover:!bg-amber-500',
    badgeBg: 'bg-amber-50 dark:bg-amber-500/15 border-amber-200/70 dark:border-amber-700/40',
    badgeText: 'text-amber-700 dark:text-amber-300',
  },
  capture: {
    accent: '#06b6d4',
    headerBg: 'bg-gradient-to-r from-cyan-500/12 via-cyan-500/5 to-transparent dark:from-cyan-500/20 dark:via-cyan-500/5',
    iconBg: 'bg-cyan-500 text-white shadow-cyan-500/25',
    iconText: 'text-cyan-600 dark:text-cyan-400',
    border: 'border-cyan-200/80 dark:border-cyan-800/60',
    ring: 'ring-2 ring-cyan-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-cyan-500/15',
    handleBorder: '!border-cyan-500',
    handleHoverBg: 'hover:!bg-cyan-500',
    badgeBg: 'bg-cyan-50 dark:bg-cyan-500/15 border-cyan-200/70 dark:border-cyan-700/40',
    badgeText: 'text-cyan-700 dark:text-cyan-300',
  },
  capture_phone: {
    accent: '#0ea5e9',
    headerBg: 'bg-gradient-to-r from-sky-500/12 via-sky-500/5 to-transparent dark:from-sky-500/20 dark:via-sky-500/5',
    iconBg: 'bg-sky-500 text-white shadow-sky-500/25',
    iconText: 'text-sky-600 dark:text-sky-400',
    border: 'border-sky-200/80 dark:border-sky-800/60',
    ring: 'ring-2 ring-sky-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-sky-500/15',
    handleBorder: '!border-sky-500',
    handleHoverBg: 'hover:!bg-sky-500',
    badgeBg: 'bg-sky-50 dark:bg-sky-500/15 border-sky-200/70 dark:border-sky-700/40',
    badgeText: 'text-sky-700 dark:text-sky-300',
  },
  condition: {
    accent: '#f59e0b',
    headerBg: 'bg-gradient-to-r from-amber-500/12 via-amber-500/5 to-transparent dark:from-amber-500/20 dark:via-amber-500/5',
    iconBg: 'bg-amber-500 text-white shadow-amber-500/25',
    iconText: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-200/80 dark:border-amber-800/60',
    ring: 'ring-2 ring-amber-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-amber-500/15',
    handleBorder: '!border-amber-500',
    handleHoverBg: 'hover:!bg-amber-500',
    badgeBg: 'bg-amber-50 dark:bg-amber-500/15 border-amber-200/70 dark:border-amber-700/40',
    badgeText: 'text-amber-700 dark:text-amber-300',
  },
  delay: {
    accent: '#64748b',
    headerBg: 'bg-gradient-to-r from-slate-500/12 via-slate-500/5 to-transparent dark:from-slate-500/20 dark:via-slate-500/5',
    iconBg: 'bg-slate-600 text-white shadow-slate-500/25',
    iconText: 'text-slate-600 dark:text-slate-400',
    border: 'border-slate-200/90 dark:border-slate-700/70',
    ring: 'ring-2 ring-slate-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-slate-500/15',
    handleBorder: '!border-slate-500',
    handleHoverBg: 'hover:!bg-slate-500',
    badgeBg: 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
    badgeText: 'text-slate-700 dark:text-slate-300',
  },
  webhook: {
    accent: '#f97316',
    headerBg: 'bg-gradient-to-r from-orange-500/12 via-orange-500/5 to-transparent dark:from-orange-500/20 dark:via-orange-500/5',
    iconBg: 'bg-orange-500 text-white shadow-orange-500/25',
    iconText: 'text-orange-600 dark:text-orange-400',
    border: 'border-orange-200/80 dark:border-orange-800/60',
    ring: 'ring-2 ring-orange-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-orange-500/15',
    handleBorder: '!border-orange-500',
    handleHoverBg: 'hover:!bg-orange-500',
    badgeBg: 'bg-orange-50 dark:bg-orange-500/15 border-orange-200/70 dark:border-orange-700/40',
    badgeText: 'text-orange-700 dark:text-orange-300',
  },
  handoff: {
    accent: '#ef4444',
    headerBg: 'bg-gradient-to-r from-red-500/12 via-red-500/5 to-transparent dark:from-red-500/20 dark:via-red-500/5',
    iconBg: 'bg-red-500 text-white shadow-red-500/25',
    iconText: 'text-red-600 dark:text-red-400',
    border: 'border-red-200/80 dark:border-red-800/60',
    ring: 'ring-2 ring-red-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-red-500/15',
    handleBorder: '!border-red-500',
    handleHoverBg: 'hover:!bg-red-500',
    badgeBg: 'bg-red-50 dark:bg-red-500/15 border-red-200/70 dark:border-red-700/40',
    badgeText: 'text-red-700 dark:text-red-300',
  },
  notify_agent: {
    accent: '#f59e0b',
    headerBg: 'bg-gradient-to-r from-amber-500/15 via-orange-500/5 to-transparent dark:from-amber-500/20 dark:via-orange-500/5',
    iconBg: 'bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-amber-500/30',
    iconText: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-300/80 dark:border-amber-700/60',
    ring: 'ring-2 ring-amber-500/60 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-amber-500/20',
    handleBorder: '!border-amber-500',
    handleHoverBg: 'hover:!bg-amber-500',
    badgeBg: 'bg-amber-50 dark:bg-amber-500/15 border-amber-200/70 dark:border-amber-700/40',
    badgeText: 'text-amber-700 dark:text-amber-300',
  },
  email: {
    accent: '#ec4899',
    headerBg: 'bg-gradient-to-r from-pink-500/12 via-pink-500/5 to-transparent dark:from-pink-500/20 dark:via-pink-500/5',
    iconBg: 'bg-pink-500 text-white shadow-pink-500/25',
    iconText: 'text-pink-600 dark:text-pink-400',
    border: 'border-pink-200/80 dark:border-pink-800/60',
    ring: 'ring-2 ring-pink-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-pink-500/15',
    handleBorder: '!border-pink-500',
    handleHoverBg: 'hover:!bg-pink-500',
    badgeBg: 'bg-pink-50 dark:bg-pink-500/15 border-pink-200/70 dark:border-pink-700/40',
    badgeText: 'text-pink-700 dark:text-pink-300',
  },
  llm: {
    accent: '#7c3aed',
    headerBg: 'bg-gradient-to-r from-purple-500/12 via-purple-500/5 to-transparent dark:from-purple-500/20 dark:via-purple-500/5',
    iconBg: 'bg-purple-600 text-white shadow-purple-500/25',
    iconText: 'text-purple-600 dark:text-purple-400',
    border: 'border-purple-200/80 dark:border-purple-800/60',
    ring: 'ring-2 ring-purple-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-purple-500/15',
    handleBorder: '!border-purple-500',
    handleHoverBg: 'hover:!bg-purple-500',
    badgeBg: 'bg-purple-50 dark:bg-purple-500/15 border-purple-200/70 dark:border-purple-700/40',
    badgeText: 'text-purple-700 dark:text-purple-300',
  },
  knowledge_retrieval: {
    accent: '#14b8a6',
    headerBg: 'bg-gradient-to-r from-teal-500/12 via-teal-500/5 to-transparent dark:from-teal-500/20 dark:via-teal-500/5',
    iconBg: 'bg-teal-600 text-white shadow-teal-500/25',
    iconText: 'text-teal-600 dark:text-teal-400',
    border: 'border-teal-200/80 dark:border-teal-800/60',
    ring: 'ring-2 ring-teal-500/50 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 shadow-teal-500/15',
    handleBorder: '!border-teal-500',
    handleHoverBg: 'hover:!bg-teal-500',
    badgeBg: 'bg-teal-50 dark:bg-teal-500/15 border-teal-200/70 dark:border-teal-700/40',
    badgeText: 'text-teal-700 dark:text-teal-300',
  },
};

interface NodeShellProps {
  type: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  selected?: boolean;
  widthClass?: string;
  hasTarget?: boolean;
  hasSource?: boolean;
  notifyAgent?: boolean;
  notifyRouteName?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export const NodeShell = ({
  type,
  title,
  subtitle,
  icon,
  selected = false,
  widthClass = 'w-72',
  hasTarget = true,
  hasSource = true,
  notifyAgent = false,
  notifyRouteName,
  headerRight,
  children,
}: NodeShellProps) => {
  const theme = NODE_THEMES[type] || NODE_THEMES.text;

  return (
    <div
      className={`relative bg-white/95 dark:bg-slate-900/95 backdrop-blur-md rounded-2xl border ${theme.border} ${widthClass} transition-all duration-200 shadow-lg hover:shadow-xl group node-container ${
        selected ? theme.ring : ''
      }`}
    >
      {/* Top accent bar */}
      <div
        className="h-1 w-full rounded-t-2xl"
        style={{ backgroundColor: theme.accent }}
      />

      {hasTarget && (
        <Handle
          type="target"
          position={Position.Top}
          className={`!w-3.5 !h-3.5 !-top-2 !bg-white dark:!bg-slate-900 !border-2 ${theme.handleBorder} ${theme.handleHoverBg} !shadow-md transition-transform duration-150 hover:!scale-125`}
        />
      )}

      {/* Header */}
      <div className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800/80 ${theme.headerBg}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${theme.iconBg}`}>
            {icon}
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-xs text-slate-900 dark:text-white tracking-tight truncate">
              {title}
            </h3>
            {subtitle && (
              <p className={`text-[10px] font-semibold leading-tight truncate ${theme.iconText}`}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {notifyAgent && (
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-700/50 text-amber-600 dark:text-amber-400"
              title={`Notifica a agente humano${notifyRouteName ? ` (${notifyRouteName})` : ''}`}
            >
              <BellRing className="w-3 h-3 animate-pulse" />
              <span className="text-[9px] font-bold">Agente</span>
            </div>
          )}
          {headerRight}
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5">
        {children}
      </div>

      {hasSource && (
        <Handle
          type="source"
          position={Position.Bottom}
          className={`!w-3.5 !h-3.5 !-bottom-2 !bg-white dark:!bg-slate-900 !border-2 ${theme.handleBorder} ${theme.handleHoverBg} !shadow-md transition-transform duration-150 hover:!scale-125`}
        />
      )}
    </div>
  );
};
