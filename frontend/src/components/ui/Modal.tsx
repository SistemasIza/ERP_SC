import { ReactNode, useEffect } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../utils/cn';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'wide' | 'full';
  className?: string;
  decorated?: boolean;
}

const sizeClasses = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  wide: 'max-w-4xl',
  full: 'max-w-5xl',
};

export const PopupHeaderAccent = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-1.5 overflow-hidden">
    <div className="h-full w-full bg-gradient-to-r from-accent-500/70 via-accent-400 to-accent-500/70" />
    <div className="absolute inset-x-1/4 top-0 h-px bg-accent-400/80" />
  </div>
);

export const Modal = ({ open, onClose, title, subtitle, icon, children, footer, size = 'md', className, decorated = true }: ModalProps) => {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-hidden p-2 animate-in fade-in duration-200 sm:p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className={cn(
        'relative flex max-h-[calc(100dvh-1rem)] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:max-h-[calc(100dvh-2rem)]',
        sizeClasses[size],
        className,
      )}>
        {/* === DECORATIVE BACKGROUND === */}
        {decorated && (
          <>
            {/* Big blur orbs */}
            <div className="absolute -top-32 -right-32 w-72 h-72 bg-accent-500/10 blur-[150px] rounded-full pointer-events-none" />
            <div className="absolute -bottom-32 -left-32 w-64 h-64 bg-accent-500/5 blur-[120px] rounded-full pointer-events-none" />
            <div className="absolute top-1/4 -left-20 w-40 h-40 bg-blue-500/5 blur-[100px] rounded-full pointer-events-none" />

            {/* Subtle grid pattern overlay */}
            <div className="absolute inset-0 opacity-[0.015] pointer-events-none" style={{ backgroundImage: `radial-gradient(circle, currentColor 1px, transparent 1px)`, backgroundSize: '24px 24px' }} />

            {/* Top light flare */}
            <div className="absolute top-0 left-1/4 w-1/2 h-px bg-gradient-to-r from-transparent via-accent-500/40 to-transparent pointer-events-none" />
          </>
        )}

        <PopupHeaderAccent />

        {/* === HEADER === */}
        {title && (
          <div className="relative z-10 shrink-0">
            {decorated && (
              <>
                <div className="absolute inset-0 bg-gradient-to-b from-accent-500/[0.02] to-transparent pointer-events-none" />
                <div className="absolute top-0 right-0 w-32 h-32 bg-accent-500/5 blur-[60px] rounded-full pointer-events-none" />
              </>
            )}

            <div className="relative flex items-start justify-between gap-3 px-4 pt-4 sm:gap-4 sm:px-6 sm:pt-5">
              <div className="flex min-w-0 items-start gap-3">
                {icon && (
                  <div className="relative mt-0.5 shrink-0">
                    {decorated && <div className="absolute inset-0 rounded-full bg-accent-500/20 blur-xl" />}
                    {icon}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="truncate text-base font-medium text-slate-900 dark:text-white sm:text-lg">{title}</h3>
                  {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-slate-500 sm:text-sm">{subtitle}</p>}
                </div>
              </div>
              <button type="button" onClick={onClose} aria-label="Cerrar" className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300">
                <X className="h-4 w-4" />
              </button>
            </div>

            {decorated && (
              <div className="pointer-events-none absolute right-0 top-0 h-16 w-16 overflow-hidden">
                <div className="absolute right-0 top-0 h-8 w-8 rounded-bl-full bg-gradient-to-bl from-accent-500/10 to-transparent" />
              </div>
            )}
          </div>
        )}

        {/* === SEPARATOR === */}
        {title && <div className="relative z-10 mx-4 mt-3 h-px shrink-0 bg-gradient-to-r from-accent-500/10 via-slate-200 to-accent-500/10 dark:via-slate-700 sm:mx-6 sm:mt-4" />}

        {/* === BODY === */}
        <div className="custom-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pt-4 sm:p-6 sm:pt-5">
          {children}
        </div>

        {/* === FOOTER === */}
        {footer && (
          <div className="relative z-10 shrink-0">
            {title && <div className="mx-4 h-px bg-gradient-to-r from-accent-500/10 via-slate-200 to-accent-500/10 dark:via-slate-700 sm:mx-6" />}
            <div className="p-4 pt-3 sm:p-6 sm:pt-4">
              {footer}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
