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
  sm: 'ci-modal--sm',
  md: 'ci-modal--md',
  lg: 'ci-modal--lg',
  xl: 'ci-modal--xl',
  wide: 'ci-modal--wide',
  full: 'ci-modal--full',
};

export const PopupHeaderAccent = () => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[clamp(3px,0.5vw,6px)] overflow-hidden">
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
    <div className="ci-modal-overlay fixed inset-0 z-[80] flex items-center justify-center overflow-hidden animate-in fade-in duration-200">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className={cn(
        'ci-modal-panel relative flex flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900',
        sizeClasses[size],
        className,
      )}>
        {/* === DECORATIVE BACKGROUND === */}
        {decorated && (
          <>
            {/* Big blur orbs */}
            <div className="absolute -top-24 -right-24 h-48 w-48 bg-accent-500/10 blur-[110px] rounded-full pointer-events-none sm:-top-32 sm:-right-32 sm:h-72 sm:w-72 sm:blur-[150px]" />
            <div className="absolute -bottom-24 -left-24 h-44 w-44 bg-accent-500/5 blur-[90px] rounded-full pointer-events-none sm:-bottom-32 sm:-left-32 sm:h-64 sm:w-64 sm:blur-[120px]" />
            <div className="absolute top-1/4 -left-16 h-32 w-32 bg-blue-500/5 blur-[80px] rounded-full pointer-events-none sm:-left-20 sm:h-40 sm:w-40 sm:blur-[100px]" />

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

            <div className="ci-modal-header relative flex items-start justify-between gap-2.5 sm:gap-4">
              <div className="flex min-w-0 items-start gap-2.5 sm:gap-3">
                {icon && (
                  <div className="relative mt-0.5 shrink-0">
                    {decorated && <div className="absolute inset-0 rounded-full bg-accent-500/20 blur-xl" />}
                    {icon}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="ci-modal-title truncate font-semibold text-slate-900 dark:text-white sm:font-medium">{title}</h3>
                  {subtitle && <p className="ci-modal-subtitle mt-0.5 text-slate-500">{subtitle}</p>}
                </div>
              </div>
              <button type="button" onClick={onClose} aria-label="Cerrar" className="ci-modal-close shrink-0 rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300">
                <X />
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
        {title && <div className="ci-modal-divider relative z-10 mt-2.5 h-px shrink-0 bg-gradient-to-r from-accent-500/10 via-slate-200 to-accent-500/10 dark:via-slate-700 sm:mt-4" />}

        {/* === BODY === */}
        <div className="ci-modal-body custom-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>

        {/* === FOOTER === */}
        {footer && (
          <div className="relative z-10 shrink-0">
            {title && <div className="ci-modal-divider h-px bg-gradient-to-r from-accent-500/10 via-slate-200 to-accent-500/10 dark:via-slate-700" />}
            <div className="ci-modal-footer">
              {footer}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
