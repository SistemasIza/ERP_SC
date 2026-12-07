import { DollarSign, LifeBuoy, Megaphone, Compass, HelpCircle, LucideIcon } from 'lucide-react';

export type FlowCategory = 'sales' | 'support' | 'marketing' | 'onboarding' | 'other';

export interface BotCategory {
  value: FlowCategory;
  label: string;
  icon: LucideIcon;
  /** Clases para el badge con icono (tabla / tarjetas) */
  badgeClass: string;
  /** Clases para el chip de texto plano (grid de tarjetas) */
  chipClass: string;
  /** Gradiente para el icono en plantillas */
  accent: string;
}

export const BOT_CATEGORIES: BotCategory[] = [
  {
    value: 'sales',
    label: 'Ventas',
    icon: DollarSign,
    badgeClass: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-100/50 dark:border-emerald-500/20',
    chipClass: 'text-emerald-600 dark:text-emerald-400',
    accent: 'from-emerald-500 to-teal-600',
  },
  {
    value: 'support',
    label: 'Soporte',
    icon: LifeBuoy,
    badgeClass: 'text-blue-500 bg-blue-50 dark:bg-blue-500/10 border-blue-100/50 dark:border-blue-500/20',
    chipClass: 'text-blue-600 dark:text-blue-400',
    accent: 'from-blue-500 to-indigo-600',
  },
  {
    value: 'marketing',
    label: 'Marketing',
    icon: Megaphone,
    badgeClass: 'text-violet-500 bg-violet-50 dark:bg-violet-500/10 border-violet-100/50 dark:border-violet-500/20',
    chipClass: 'text-violet-600 dark:text-violet-400',
    accent: 'from-violet-500 to-purple-600',
  },
  {
    value: 'onboarding',
    label: 'Inducción',
    icon: Compass,
    badgeClass: 'text-cyan-500 bg-cyan-50 dark:bg-cyan-500/10 border-cyan-100/50 dark:border-cyan-500/20',
    chipClass: 'text-cyan-600 dark:text-cyan-400',
    accent: 'from-cyan-500 to-sky-600',
  },
  {
    value: 'other',
    label: 'Otro',
    icon: HelpCircle,
    badgeClass: 'text-slate-500 bg-slate-50 dark:bg-slate-500/10 border-slate-100/50 dark:border-slate-500/20',
    chipClass: 'text-slate-500 dark:text-slate-400',
    accent: 'from-slate-500 to-slate-600',
  },
];

export const BOT_CATEGORY_MAP: Record<FlowCategory, BotCategory> = BOT_CATEGORIES.reduce(
  (acc, cat) => ({ ...acc, [cat.value]: cat }),
  {} as Record<FlowCategory, BotCategory>
);

/** Categoría por defecto cuando el valor del flujo no es reconocido. */
export const DEFAULT_CATEGORY: FlowCategory = 'other';

export function getBotCategory(value?: string): BotCategory {
  return BOT_CATEGORY_MAP[(value as FlowCategory) || DEFAULT_CATEGORY] || BOT_CATEGORY_MAP[DEFAULT_CATEGORY];
}
