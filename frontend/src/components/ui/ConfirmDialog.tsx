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
    <div className="ci-modal-overlay fixed inset-0 z-[80] flex items-center justify-center overflow-hidden bg-black/50 animate-in fade-in duration-200">
      <div className="ci-modal-panel ci-modal--dialog relative flex flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl dark:border-white/5 dark:bg-[#242424] animate-in zoom-in-95 fade-in duration-200">
        <PopupHeaderAccent />
        <div className="absolute -right-12 -top-12 h-24 w-24 rounded-full bg-accent-500/5 blur-3xl sm:-right-16 sm:-top-16 sm:h-32 sm:w-32" />
        <div className="ci-modal-body relative z-10 min-h-0 flex-1 overflow-y-auto">
          <div className="mb-3 flex items-center gap-2.5 sm:mb-4 sm:gap-3">
            <div className={cn("shrink-0 rounded-xl p-2 sm:p-2.5", variantStyles[variant].icon)}>
              <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="ci-modal-title font-medium tracking-tight text-slate-900 dark:text-white">{title}</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Cerrar" className="ci-modal-close shrink-0 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
              <X />
            </button>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-slate-600 dark:text-slate-400 sm:mb-5 sm:text-sm">{message}</p>
          <div className="flex gap-2.5 border-t border-slate-100 pt-3 dark:border-slate-800 sm:gap-3 sm:pt-4">
            <button
              onClick={onClose}
              disabled={isLoading}
              className="flex-1 rounded-xl border border-slate-200 px-2.5 py-2.5 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-50 sm:px-3 sm:py-3 sm:text-xs"
            >
              {cancelText}
            </button>
            <button
              onClick={onConfirm}
              disabled={isLoading}
              className={cn(
                "flex-1 rounded-xl px-2.5 py-2.5 text-[11px] font-medium transition-all hover:scale-[1.01] active:scale-[0.98] disabled:opacity-50 sm:px-3 sm:py-3 sm:text-xs",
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
