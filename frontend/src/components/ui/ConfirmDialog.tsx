import { AlertTriangle, Trash2, Info, X } from 'lucide-react';
import { cn } from '../../utils/cn';
import { Loader } from './Loader';
import { PopupHeaderAccent } from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'info';
  isLoading?: boolean;
}

const variantIcons = {
  danger: Trash2,
  warning: AlertTriangle,
  info: Info,
};

export const ConfirmDialog = ({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  variant = 'danger',
  isLoading = false,
}: ConfirmDialogProps) => {
  if (!open) return null;

  const Icon = variantIcons[variant];

  const variantStyles = {
    danger: { icon: 'bg-red-500/10 text-red-500', button: 'bg-red-500 hover:bg-red-600 text-white' },
    warning: { icon: 'bg-amber-500/10 text-amber-500', button: 'bg-amber-500 hover:bg-amber-600 text-white' },
    info: { icon: 'bg-accent-500/10 text-accent-500', button: 'bg-accent-500 hover:bg-accent-600 text-black' },
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-hidden bg-black/50 p-2 animate-in fade-in duration-200 sm:p-4">
      <div className="relative flex max-h-[calc(100dvh-1rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/5 dark:bg-[#242424] sm:max-h-[calc(100dvh-2rem)] animate-in zoom-in-95 fade-in duration-200">
        <PopupHeaderAccent />
        <div className="absolute top-0 right-0 w-32 h-32 bg-accent-500/5 blur-3xl rounded-full -mr-16 -mt-16" />
        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <div className={cn("shrink-0 rounded-xl p-2.5", variantStyles[variant].icon)}>
              <Icon className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-medium text-slate-900 dark:text-white tracking-tight">{title}</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Cerrar" className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mb-5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{message}</p>
          <div className="flex gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={onClose}
              disabled={isLoading}
              className="flex-1 rounded-xl border border-slate-200 px-3 py-3 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              {cancelText}
            </button>
            <button
              onClick={onConfirm}
              disabled={isLoading}
              className={cn(
                "flex-1 rounded-xl px-3 py-3 text-xs font-medium transition-all hover:scale-[1.01] active:scale-[0.98] disabled:opacity-50",
                variantStyles[variant].button
              )}
            >
              {isLoading ? <span className="flex items-center justify-center gap-2"><Loader size="xs" /> Procesando...</span> : confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
