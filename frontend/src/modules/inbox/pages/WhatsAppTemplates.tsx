import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  RefreshCw, Plus, Trash2, CheckCircle2, Clock, XCircle, AlertTriangle,
  Copy, Cloud, ExternalLink, Eye, FileText, ChevronDown, Globe, MessageSquare,
  X, AlertCircle, Shield, Upload, Download, Search, Check, Loader2, FileJson,
  Rows3, LayoutGrid, CircleAlert, Link2, Phone, Hash,
} from 'lucide-react';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageBody } from '../../../components/layout/PageBody';
import { Modal } from '../../../components/ui/Modal';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { Loader } from '../../../components/ui/Loader';
import { ViewToggle, ViewMode } from '../../../components/ui/ViewToggle';
import { useNotifications } from '../../../contexts/NotificationContext';
import { useNavigate } from 'react-router-dom';
import api, {
  getConnectionTemplates,
  createConnectionTemplate,
  deleteConnectionTemplate,
} from '../../../services/api';
import {
  parseTemplateFile,
  templateKey,
  TEMPLATE_IMPORT_EXAMPLE,
  TemplateButton,
  TemplateComponent,
  TemplateImportRow,
} from '../templateImport';
import { cn } from '../../../utils/cn';

interface MetaTemplate {
  id: string;
  name: string;
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'DISABLED' | 'PAUSED';
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  language: string;
  components: TemplateComponent[];
  rejected_reason?: string;
  quality_score?: { score: string; date: string | number };
}

interface CloudConnection {
  id: string;
  display_name: string;
  status: string;
  platform_account_id?: string;
}

const STATUS_CONFIG: Record<string, {
  label: string;
  icon: any;
  className: string;
  description: string;
}> = {
  APPROVED: {
    label: 'Aprobada', icon: CheckCircle2,
    className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    description: 'Disponible para enviar en campañas.',
  },
  PENDING: {
    label: 'Pendiente', icon: Clock,
    className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
    description: 'Meta está revisando la plantilla. El proceso puede tardar 24 a 48 horas.',
  },
  REJECTED: {
    label: 'Rechazada', icon: XCircle,
    className: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',
    description: 'Meta rechazó la plantilla. Revisa el motivo antes de crear una nueva versión.',
  },
  DISABLED: {
    label: 'Deshabilitada', icon: AlertTriangle,
    className: 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20',
    description: 'La plantilla fue deshabilitada por Meta.',
  },
  PAUSED: {
    label: 'Pausada', icon: AlertTriangle,
    className: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
    description: 'La plantilla está pausada temporalmente.',
  },
};

const CATEGORY_CONFIG: Record<string, { label: string; className: string }> = {
  MARKETING: { label: 'Marketing', className: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' },
  UTILITY: { label: 'Utilidad', className: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  AUTHENTICATION: { label: 'Autenticación', className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
};

const LANGUAGE_LABELS: Record<string, string> = {
  es: 'Español', es_PE: 'Español (Perú)', es_MX: 'Español (México)', es_AR: 'Español (Argentina)',
  es_CL: 'Español (Chile)', es_CO: 'Español (Colombia)', en_US: 'Inglés (US)', en_GB: 'Inglés (UK)',
  pt_BR: 'Portugués (Brasil)', pt_PT: 'Portugués', fr: 'Francés', de: 'Alemán', it: 'Italiano',
};

const META_TEMPLATES_URL = 'https://business.facebook.com/wa/manage/message-templates/';
const META_POLICY_URL = 'https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/guidelines';

const inputClass = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-white/5 px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-colors focus:border-accent-500/60 focus:ring-2 focus:ring-accent-500/10';
const labelClass = 'mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400';
const primaryButtonClass = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-[13px] font-medium text-white transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40';
const secondaryButtonClass = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-white/5 px-4 text-[13px] font-medium text-slate-600 dark:text-slate-300 transition-colors hover:border-accent-500/40 hover:text-accent-600 dark:hover:text-accent-400 disabled:cursor-not-allowed disabled:opacity-40';

const getComponents = (template: MetaTemplate) => ({
  header: template.components.find(component => component.type === 'HEADER'),
  body: template.components.find(component => component.type === 'BODY'),
  footer: template.components.find(component => component.type === 'FOOTER'),
  buttons: template.components.find(component => component.type === 'BUTTONS')?.buttons || [],
});

const getVariables = (text = '') => Array.from(text.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g), match => match[1]);

const StatusBadge = ({ status }: { status: string }) => {
  const config = STATUS_CONFIG[status] || STATUS_CONFIG.DISABLED;
  const Icon = config.icon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium', config.className)}>
      <Icon className="h-3 w-3" />
      {config.label}
    </span>
  );
};

const CategoryBadge = ({ category }: { category: string }) => {
  const config = CATEGORY_CONFIG[category] || { label: category, className: 'bg-slate-500/10 text-slate-500' };
  return <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', config.className)}>{config.label}</span>;
};

const FilterSelect = ({
  value, onChange, label, children, className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={cn('relative min-w-[150px]', className)}>
    <select
      aria-label={label}
      value={value}
      onChange={event => onChange(event.target.value)}
      className="h-10 w-full appearance-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-white/5 pl-3.5 pr-9 text-[13px] font-medium text-slate-600 dark:text-slate-300 outline-none transition-colors focus:border-accent-500/60"
    >
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
  </div>
);

const WhatsAppPreview = ({
  header, body, footer, buttons,
}: { header?: string; body: string; footer?: string; buttons?: TemplateButton[] }) => {
  const time = new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-[#f3f0eb] dark:bg-slate-950/40 p-3">
      <div className="mb-3 flex items-center gap-2 rounded-lg bg-white/70 dark:bg-white/5 px-2.5 py-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-500/15 text-accent-600 dark:text-accent-400">
          <Cloud className="h-3.5 w-3.5" />
        </div>
        <div>
          <p className="text-[11px] font-medium text-slate-800 dark:text-slate-200">Tu empresa</p>
          <p className="text-[9px] text-slate-400">Cuenta de WhatsApp Business</p>
        </div>
      </div>
      <div className="rounded-xl rounded-tl-sm bg-white dark:bg-slate-800 px-3 py-2.5 shadow-sm">
        {header && <p className="mb-1.5 text-[11px] font-medium text-slate-900 dark:text-white">{header}</p>}
        <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
          {body || <span className="italic text-slate-400">El cuerpo aparecerá aquí.</span>}
        </p>
        {footer && <p className="mt-2 text-[9px] leading-relaxed text-slate-400">{footer}</p>}
        <p className="mt-1 text-right text-[9px] text-slate-400">{time} ✓✓</p>
      </div>
      {buttons && buttons.length > 0 && (
        <div className="mt-1 space-y-1">
          {buttons.map((button, index) => (
            <div key={index} className="rounded-lg bg-white dark:bg-slate-800 px-3 py-2 text-center text-[10px] font-medium text-accent-600 dark:text-accent-400 shadow-sm">
              {button.text || `Botón ${index + 1}`}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const TemplateStats = ({ templates }: { templates: MetaTemplate[] }) => {
  const items = [
    { label: 'Total', value: templates.length, icon: FileText, className: 'text-slate-500' },
    { label: 'Aprobadas', value: templates.filter(template => template.status === 'APPROVED').length, icon: CheckCircle2, className: 'text-emerald-500' },
    { label: 'Pendientes', value: templates.filter(template => template.status === 'PENDING').length, icon: Clock, className: 'text-amber-500' },
    { label: 'Requieren atención', value: templates.filter(template => ['REJECTED', 'DISABLED', 'PAUSED'].includes(template.status)).length, icon: CircleAlert, className: 'text-red-500' },
  ];
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(item => {
        const Icon = item.icon;
        return (
          <div key={item.label} className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card px-4 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{item.label}</p>
              <Icon className={cn('h-4 w-4', item.className)} />
            </div>
            <p className="mt-1.5 text-2xl font-medium tabular-nums text-slate-900 dark:text-white">{item.value}</p>
          </div>
        );
      })}
    </div>
  );
};

const TemplateCard = ({
  template, onView, onCopy, onDelete,
}: { template: MetaTemplate; onView: () => void; onCopy: () => void; onDelete: () => void }) => {
  const { body, buttons } = getComponents(template);
  const variables = getVariables(body?.text);
  return (
    <article className="group flex min-w-0 flex-col rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card p-4 transition-colors hover:border-accent-500/30">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <StatusBadge status={template.status} />
          <CategoryBadge category={template.category} />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={onCopy} title="Copiar nombre" aria-label="Copiar nombre" className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-slate-200">
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onView} title="Ver plantilla" aria-label="Ver plantilla" className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-slate-200">
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onDelete} title="Eliminar plantilla" aria-label="Eliminar plantilla" className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-500/10 hover:text-red-500">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <button type="button" onClick={onView} className="min-w-0 text-left">
        <h3 className="truncate text-sm font-medium text-slate-900 dark:text-white">{template.name}</h3>
      </button>
      <p className="mt-2 line-clamp-3 min-h-[48px] whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {body?.text || 'Sin cuerpo de texto'}
      </p>
      {template.status === 'REJECTED' && template.rejected_reason && template.rejected_reason !== 'NONE' && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/15 bg-red-500/5 px-2.5 py-2">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
          <p className="text-[10px] leading-relaxed text-red-500">{template.rejected_reason}</p>
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-3 text-[10px] text-slate-400">
        <span className="inline-flex items-center gap-1"><Globe className="h-3 w-3" />{LANGUAGE_LABELS[template.language] || template.language}</span>
        <span className="inline-flex items-center gap-1"><Hash className="h-3 w-3" />{variables.length} variables</span>
        {buttons.length > 0 && <span className="inline-flex items-center gap-1"><Link2 className="h-3 w-3" />{buttons.length} botones</span>}
      </div>
    </article>
  );
};

const TemplateRow = ({
  template, onView, onCopy, onDelete,
}: { template: MetaTemplate; onView: () => void; onCopy: () => void; onDelete: () => void }) => {
  const { body } = getComponents(template);
  return (
    <div className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onView} className="block max-w-full truncate text-left text-sm font-medium text-slate-900 dark:text-white hover:text-accent-600 dark:hover:text-accent-400">{template.name}</button>
        <p className="mt-0.5 max-w-xl truncate text-[11px] text-slate-400">{body?.text || 'Sin cuerpo de texto'}</p>
      </div>
      <div className="hidden w-28 shrink-0 sm:block"><StatusBadge status={template.status} /></div>
      <div className="hidden w-28 shrink-0 md:block"><CategoryBadge category={template.category} /></div>
      <div className="hidden w-36 shrink-0 items-center gap-1.5 text-[11px] text-slate-400 lg:flex"><Globe className="h-3 w-3" />{LANGUAGE_LABELS[template.language] || template.language}</div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button type="button" onClick={onCopy} title="Copiar nombre" aria-label="Copiar nombre" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5"><Copy className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={onView} title="Ver plantilla" aria-label="Ver plantilla" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5"><Eye className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={onDelete} title="Eliminar plantilla" aria-label="Eliminar plantilla" className="rounded-lg p-1.5 text-slate-400 hover:bg-red-500/10 hover:text-red-500"><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  );
};

const TemplateDetailModal = ({
  template, onClose, onCopy, onDelete,
}: { template: MetaTemplate | null; onClose: () => void; onCopy: () => void; onDelete: () => void }) => {
  const { header, body, footer, buttons } = template ? getComponents(template) : { header: undefined, body: undefined, footer: undefined, buttons: [] };
  const status = template ? STATUS_CONFIG[template.status] || STATUS_CONFIG.DISABLED : null;
  return (
    <Modal
      open={Boolean(template)}
      onClose={onClose}
      title={template?.name || 'Plantilla'}
      subtitle={template ? `${CATEGORY_CONFIG[template.category]?.label || template.category} · ${LANGUAGE_LABELS[template.language] || template.language}` : undefined}
      icon={<FileText className="h-5 w-5 text-accent-500" />}
      size="full"
      decorated={false}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={onCopy} disabled={!template} className={secondaryButtonClass}><Copy className="h-4 w-4" />Copiar nombre</button>
          <button type="button" onClick={onDelete} disabled={!template} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-red-500/20 bg-red-500/5 px-4 text-[13px] font-medium text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-40"><Trash2 className="h-4 w-4" />Eliminar</button>
        </div>
      }
    >
      {template && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={template.status} />
              <CategoryBadge category={template.category} />
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400"><Globe className="h-3 w-3" />{LANGUAGE_LABELS[template.language] || template.language}</span>
            </div>
            {status && <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{status.description}</p>}
            {template.status === 'REJECTED' && template.rejected_reason && template.rejected_reason !== 'NONE' && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-500/15 bg-red-500/5 px-3 py-2.5">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                <div><p className="text-[11px] font-medium text-red-500">Motivo del rechazo</p><p className="mt-1 text-xs leading-relaxed text-red-500/90">{template.rejected_reason}</p></div>
              </div>
            )}
            {header?.text && <section><p className={labelClass}>Encabezado</p><p className="whitespace-pre-wrap break-words rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] px-3.5 py-3 text-sm text-slate-700 dark:text-slate-300">{header.text}</p></section>}
            {body?.text && <section><p className={labelClass}>Cuerpo</p><p className="whitespace-pre-wrap break-words rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] px-3.5 py-3 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{body.text}</p></section>}
            {footer?.text && <section><p className={labelClass}>Pie</p><p className="text-xs text-slate-500 dark:text-slate-400">{footer.text}</p></section>}
            {buttons.length > 0 && (
              <section>
                <p className={labelClass}>Botones</p>
                <div className="space-y-2">
                  {buttons.map((button, index) => (
                    <div key={index} className="flex items-center gap-2 rounded-lg border border-slate-100 dark:border-slate-800 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                      {button.type === 'PHONE_NUMBER' ? <Phone className="h-3.5 w-3.5 text-slate-400" /> : button.type === 'URL' ? <Link2 className="h-3.5 w-3.5 text-slate-400" /> : <MessageSquare className="h-3.5 w-3.5 text-slate-400" />}
                      <span>{button.text || button.type}</span>
                      <span className="ml-auto text-[10px] text-slate-400">{button.type === 'QUICK_REPLY' ? 'Respuesta rápida' : button.type === 'PHONE_NUMBER' ? button.phone_number : button.type === 'URL' ? button.url : button.type}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
          <aside className="self-start"><p className={labelClass}>Vista previa</p><WhatsAppPreview header={header?.text} body={body?.text || ''} footer={footer?.text} buttons={buttons} /></aside>
        </div>
      )}
    </Modal>
  );
};

const CreateTemplateModal = ({
  open, onClose, connectionId, existingTemplates, onCreated,
}: { open: boolean; onClose: () => void; connectionId: string; existingTemplates: MetaTemplate[]; onCreated: () => void }) => {
  const { addNotification } = useNotifications();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', category: 'UTILITY', language: 'es_PE', headerText: '', bodyText: '', footerText: '' });
  const [buttons, setButtons] = useState<TemplateButton[]>([]);

  const setField = (key: keyof typeof form, value: string) => setForm(previous => ({ ...previous, [key]: value }));
  const variables = useMemo(() => Array.from(new Set([...getVariables(form.headerText), ...getVariables(form.bodyText)])), [form.headerText, form.bodyText]);
  const duplicate = existingTemplates.some(template => templateKey(template) === templateKey({ name: form.name, language: form.language }));

  const addButton = () => {
    if (buttons.length >= 3) return;
    setButtons(previous => [...previous, { type: 'QUICK_REPLY', text: '' }]);
  };
  const removeButton = (index: number) => setButtons(previous => previous.filter((_, itemIndex) => itemIndex !== index));
  const updateButton = (index: number, key: string, value: string) => setButtons(previous => previous.map((button, itemIndex) => itemIndex === index ? { ...button, [key]: value } : button));

  const validate = () => {
    const errors: string[] = [];
    if (!form.name.trim()) errors.push('Ingresa un nombre para la plantilla.');
    else if (!/^[a-z0-9_]+$/.test(form.name)) errors.push('El nombre solo admite minúsculas, números y guiones bajos.');
    if (duplicate) errors.push('Ya existe una plantilla con ese nombre e idioma.');
    if (!form.bodyText.trim()) errors.push('Escribe el cuerpo del mensaje.');
    if (form.bodyText.length > 1024) errors.push('El cuerpo no puede superar los 1024 caracteres.');
    if (form.headerText.length > 60) errors.push('El encabezado no puede superar los 60 caracteres.');
    if (form.footerText.length > 60) errors.push('El pie no puede superar los 60 caracteres.');
    if (getVariables(form.headerText).length > 1) errors.push('El encabezado solo admite una variable.');
    if (/\{\{\s*\d+\s*\}\}/.test(`${form.headerText}\n${form.bodyText}`)) errors.push('Usa variables nombradas como {{nombre}}, no posicionales.');
    for (const button of buttons) {
      if (!button.text?.trim()) errors.push('Cada botón necesita un texto.');
      else if (button.text.length > 25) errors.push('El texto de un botón no puede superar los 25 caracteres.');
      if (button.type === 'PHONE_NUMBER' && (!button.phone_number || button.phone_number.length > 20)) errors.push('Ingresa un teléfono válido de hasta 20 caracteres.');
      if (button.type === 'URL') {
        try {
          const url = new URL(String(button.url || ''));
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
        } catch {
          errors.push('Ingresa una URL válida que empiece por http:// o https://.');
        }
      }
    }
    return errors;
  };

  const buildComponents = (): TemplateComponent[] => {
    const components: TemplateComponent[] = [];
    if (form.headerText.trim()) {
      const headerVariables = getVariables(form.headerText);
      components.push({
        type: 'HEADER', format: 'TEXT', text: form.headerText.trim(),
        ...(headerVariables.length ? { example: { header_text_named_params: headerVariables.map(name => ({ param_name: name, example: `Ej. ${name.replace(/_/g, ' ')}` })) } } : {}),
      });
    }
    const bodyVariables = getVariables(form.bodyText);
    components.push({
      type: 'BODY', text: form.bodyText.trim(),
      ...(bodyVariables.length ? { example: { body_text_named_params: bodyVariables.map(name => ({ param_name: name, example: `Ej. ${name.replace(/_/g, ' ')}` })) } } : {}),
    });
    if (form.footerText.trim()) components.push({ type: 'FOOTER', text: form.footerText.trim() });
    if (buttons.length) {
      components.push({
        type: 'BUTTONS',
        buttons: buttons.map(button => ({
          type: button.type,
          text: button.text.trim(),
          ...(button.type === 'PHONE_NUMBER' ? { phone_number: button.phone_number } : {}),
          ...(button.type === 'URL' ? { url: button.url } : {}),
        })),
      });
    }
    return components;
  };

  const handleSubmit = async () => {
    const errors = validate();
    if (errors.length) {
      addNotification({ type: 'error', title: 'Revisa la plantilla', message: errors[0] });
      return;
    }
    setSaving(true);
    try {
      await createConnectionTemplate(connectionId, {
        name: form.name,
        category: form.category,
        language: form.language,
        components: buildComponents(),
        ...(variables.length ? { parameter_format: 'named' as const } : {}),
      });
      addNotification({ type: 'success', title: 'Plantilla enviada', message: 'Meta la revisará y podrás seguir su estado desde esta sección.' });
      onCreated();
      onClose();
    } catch (error: any) {
      addNotification({ type: 'error', title: 'No se pudo enviar', message: error?.response?.data?.error || error.message || 'Inténtalo nuevamente.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nueva plantilla"
      subtitle="Define el contenido y revisa la vista previa antes de enviarlo a Meta."
      icon={<Cloud className="h-5 w-5 text-accent-500" />}
      size="full"
      decorated={false}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onClose} disabled={saving} className={secondaryButtonClass}>Cancelar</button>
          <button type="button" onClick={() => void handleSubmit()} disabled={saving} className={primaryButtonClass}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cloud className="h-4 w-4" />}Enviar a Meta</button>
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          <section>
            <p className={labelClass}>Información general</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="template-name" className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">Nombre</label>
                <input id="template-name" value={form.name} onChange={event => setField('name', event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} placeholder="recordatorio_revision" maxLength={512} className={cn(inputClass, duplicate && 'border-red-500/60')} />
                <p className={cn('mt-1 text-[10px]', duplicate ? 'text-red-500' : 'text-slate-400')}>{duplicate ? 'Ya existe una plantilla con este nombre e idioma.' : 'Solo minúsculas, números y guiones bajos.'}</p>
              </div>
              <div>
                <label htmlFor="template-category" className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">Categoría</label>
                <select id="template-category" value={form.category} onChange={event => setField('category', event.target.value)} className={inputClass}><option value="UTILITY">Utilidad</option><option value="MARKETING">Marketing</option><option value="AUTHENTICATION">Autenticación</option></select>
              </div>
              <div>
                <label htmlFor="template-language" className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">Idioma</label>
                <select id="template-language" value={form.language} onChange={event => setField('language', event.target.value)} className={inputClass}>{Object.entries(LANGUAGE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
              </div>
            </div>
          </section>
          <section className="border-t border-slate-100 dark:border-slate-800 pt-5">
            <p className={labelClass}>Contenido</p>
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between"><label htmlFor="template-header" className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Encabezado <span className="text-slate-400">(opcional)</span></label><span className="text-[10px] tabular-nums text-slate-400">{form.headerText.length}/60</span></div>
                <input id="template-header" value={form.headerText} onChange={event => setField('headerText', event.target.value)} placeholder="Título breve del mensaje" maxLength={60} className={inputClass} />
              </div>
              <div>
                <div className="flex items-center justify-between"><label htmlFor="template-body" className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Cuerpo</label><span className="text-[10px] tabular-nums text-slate-400">{form.bodyText.length}/1024</span></div>
                <textarea id="template-body" value={form.bodyText} onChange={event => setField('bodyText', event.target.value)} rows={7} maxLength={1024} placeholder={'Hola {{nombre}}, su vehículo {{placa}} vence el {{fecha}}.'} className={cn(inputClass, 'resize-none leading-relaxed')} />
              </div>
              <div>
                <div className="flex items-center justify-between"><label htmlFor="template-footer" className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Pie <span className="text-slate-400">(opcional)</span></label><span className="text-[10px] tabular-nums text-slate-400">{form.footerText.length}/60</span></div>
                <input id="template-footer" value={form.footerText} onChange={event => setField('footerText', event.target.value)} placeholder="Texto breve al final" maxLength={60} className={inputClass} />
              </div>
            </div>
          </section>
          <section className="border-t border-slate-100 dark:border-slate-800 pt-5">
            <div className="mb-3 flex items-center justify-between"><p className={labelClass}>Botones <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">(máx. 3)</span></p>{buttons.length < 3 && <button type="button" onClick={addButton} className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-600 dark:text-accent-400 hover:underline"><Plus className="h-3 w-3" />Agregar</button>}</div>
            <div className="space-y-2">
              {buttons.map((button, index) => (
                <div key={index} className="grid gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] p-3 sm:grid-cols-[130px_minmax(0,1fr)_auto]">
                  <select value={button.type} onChange={event => updateButton(index, 'type', event.target.value)} className={cn(inputClass, 'px-2.5 py-2 text-xs')}><option value="QUICK_REPLY">Respuesta rápida</option><option value="PHONE_NUMBER">Teléfono</option><option value="URL">URL</option></select>
                  <input value={button.text || ''} onChange={event => updateButton(index, 'text', event.target.value)} placeholder="Texto del botón" maxLength={25} className={cn(inputClass, 'px-2.5 py-2 text-xs')} />
                  <button type="button" onClick={() => removeButton(index)} title="Quitar botón" aria-label="Quitar botón" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500"><X className="h-3.5 w-3.5" /></button>
                  {button.type === 'PHONE_NUMBER' && <input value={button.phone_number || ''} onChange={event => updateButton(index, 'phone_number', event.target.value)} placeholder="+51900000000" maxLength={20} className={cn(inputClass, 'px-2.5 py-2 text-xs sm:col-start-2')} />}
                  {button.type === 'URL' && <input value={button.url || ''} onChange={event => updateButton(index, 'url', event.target.value)} placeholder="https://..." className={cn(inputClass, 'px-2.5 py-2 text-xs sm:col-span-2')} />}
                </div>
              ))}
              {buttons.length === 0 && <p className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 px-3 py-4 text-center text-[11px] text-slate-400">Puedes agregar botones de respuesta, teléfono o URL.</p>}
            </div>
          </section>
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/15 bg-amber-500/5 px-3 py-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">Meta revisará la plantilla antes de aprobarla. El estado puede tardar entre 24 y 48 horas.</p>
          </div>
        </div>
        <aside className="self-start lg:sticky lg:top-0">
          <p className={labelClass}>Vista previa</p>
          <WhatsAppPreview header={form.headerText || undefined} body={form.bodyText} footer={form.footerText || undefined} buttons={buttons} />
          <div className="mt-4">
            <p className={labelClass}>Variables detectadas</p>
            {variables.length ? <div className="flex flex-wrap gap-1.5">{variables.map(variable => <span key={variable} className="rounded-md bg-accent-500/10 px-2 py-1 font-mono text-[10px] text-accent-600 dark:text-accent-400">{`{{${variable}}}`}</span>)}</div> : <p className="text-[11px] text-slate-400">Usa dobles llaves para personalizar el mensaje.</p>}
          </div>
        </aside>
      </div>
    </Modal>
  );
};

const ImportTemplatesModal = ({
  open, onClose, connectionId, existingTemplates, onImported,
}: { open: boolean; onClose: () => void; connectionId: string; existingTemplates: MetaTemplate[]; onImported: () => void }) => {
  const { addNotification } = useNotifications();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<TemplateImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [format, setFormat] = useState<'json' | 'csv' | null>(null);
  const [parsing, setParsing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const readyRows = rows.filter(row => row.template && !row.errors.length && !row.duplicate);
  const pendingRows = readyRows.filter(row => row.status !== 'created');
  const duplicateCount = rows.filter(row => row.duplicate).length;
  const errorCount = rows.filter(row => row.errors.length).length;

  const handleFile = async (file?: File) => {
    if (!file) return;
    setParsing(true);
    try {
      const result = await parseTemplateFile(file);
      const existingKeys = new Set(existingTemplates.map(templateKey));
      setRows(result.rows.map(row => ({
        ...row,
        duplicate: Boolean(row.template && existingKeys.has(templateKey(row.template))),
        status: 'pending',
      })));
      setFileName(result.fileName);
      setFormat(result.format);
    } catch (error: any) {
      setRows([]);
      setFileName('');
      setFormat(null);
      addNotification({ type: 'error', title: 'No se pudo leer el archivo', message: error.message || 'Selecciona un archivo JSON o CSV válido.' });
    } finally {
      setParsing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const clearFile = () => {
    setRows([]);
    setFileName('');
    setFormat(null);
  };

  const downloadExample = () => {
    const blob = new Blob([TEMPLATE_IMPORT_EXAMPLE], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'ejemplo-plantillas.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmit = async () => {
    if (!pendingRows.length || submitting) return;
    setSubmitting(true);
    let created = 0;
    for (const row of pendingRows) {
      if (!row.template) continue;
      setRows(previous => previous.map(item => item.index === row.index ? { ...item, status: 'sending', error: undefined } : item));
      try {
        await createConnectionTemplate(connectionId, row.template);
        created += 1;
        setRows(previous => previous.map(item => item.index === row.index ? { ...item, status: 'created', error: undefined } : item));
      } catch (error: any) {
        setRows(previous => previous.map(item => item.index === row.index ? { ...item, status: 'error', error: error?.response?.data?.error || error.message || 'Meta rechazó el envío.' } : item));
      }
    }
    setSubmitting(false);
    if (created > 0) {
      onImported();
      addNotification({ type: created === pendingRows.length ? 'success' : 'warning', title: 'Importación completada', message: `${created} de ${pendingRows.length} plantillas fueron enviadas a Meta.` });
    } else {
      addNotification({ type: 'error', title: 'Importación sin cambios', message: 'Meta no aceptó ninguna plantilla. Revisa los errores mostrados.' });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Importar plantillas"
      subtitle="Carga un archivo JSON o CSV y confirma el envío a Meta."
      icon={<Upload className="h-5 w-5 text-accent-500" />}
      size="full"
      decorated={false}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={downloadExample} className={secondaryButtonClass}><Download className="h-4 w-4" />Descargar ejemplo</button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={submitting} className={secondaryButtonClass}>Cerrar</button>
            {pendingRows.length > 0 && <button type="button" onClick={() => void handleSubmit()} disabled={submitting || !pendingRows.length} className={primaryButtonClass}>{submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{submitting ? 'Enviando...' : `Enviar ${pendingRows.length} a Meta`}</button>}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <input ref={inputRef} type="file" accept=".json,.csv,application/json,text/csv" className="hidden" onChange={event => void handleFile(event.target.files?.[0])} />
        {!fileName ? (
          <div
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); void handleFile(event.dataTransfer.files?.[0]); }}
            className={cn('flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition-colors', dragging ? 'border-accent-500 bg-accent-500/5' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-white/[0.02]')}
          >
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-accent-500/10 text-accent-500">{parsing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}</div>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{parsing ? 'Analizando archivo...' : 'Arrastra tu archivo aquí'}</p>
            <p className="mt-1 text-[11px] text-slate-400">JSON o CSV · máximo 1 MB</p>
            <button type="button" onClick={() => inputRef.current?.click()} disabled={parsing} className={cn(secondaryButtonClass, 'mt-4')}>Seleccionar archivo</button>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-white/[0.02] px-4 py-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white dark:bg-white/5 text-accent-500 shadow-sm">{format === 'json' ? <FileJson className="h-4 w-4" /> : <Rows3 className="h-4 w-4" />}</div>
            <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">{fileName}</p><p className="mt-0.5 text-[10px] uppercase text-slate-400">{format} · {rows.length} filas</p></div>
            <button type="button" onClick={clearFile} disabled={submitting} title="Quitar archivo" aria-label="Quitar archivo" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5"><X className="h-4 w-4" /></button>
          </div>
        )}

        {rows.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[{ label: 'Detectadas', value: rows.length }, { label: 'Listas', value: readyRows.length }, { label: 'Duplicadas', value: duplicateCount }, { label: 'Con errores', value: errorCount }].map(item => (
                <div key={item.label} className="rounded-xl border border-slate-100 dark:border-slate-800 px-3 py-2.5"><p className="text-[10px] text-slate-400">{item.label}</p><p className="mt-1 text-lg font-medium tabular-nums text-slate-800 dark:text-slate-200">{item.value}</p></div>
              ))}
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {rows.map(row => (
                <div key={row.index} className={cn('rounded-xl border px-3.5 py-3', row.status === 'created' ? 'border-emerald-500/20 bg-emerald-500/5' : row.status === 'error' || row.errors.length ? 'border-red-500/15 bg-red-500/5' : row.duplicate ? 'border-amber-500/15 bg-amber-500/5' : 'border-slate-100 dark:border-slate-800')}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">{row.template?.name || `Fila ${row.index}`}</p>{row.template && <span className="text-[10px] text-slate-400">{row.template.language} · {row.template.category}</span>}</div>
                      {row.template?.components.find(component => component.type === 'BODY')?.text && <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{row.template.components.find(component => component.type === 'BODY')?.text}</p>}
                      {row.errors.map(error => <p key={error} className="mt-1.5 text-[10px] text-red-500">{error}</p>)}
                      {row.duplicate && !row.errors.length && <p className="mt-1.5 text-[10px] text-amber-600 dark:text-amber-400">Ya existe una plantilla con este nombre e idioma.</p>}
                      {row.error && <p className="mt-1.5 text-[10px] text-red-500">{row.error}</p>}
                    </div>
                    <div className="shrink-0">
                      {row.status === 'created' ? <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-500"><Check className="h-3.5 w-3.5" />Enviada</span> : row.status === 'sending' ? <Loader2 className="h-4 w-4 animate-spin text-accent-500" /> : row.status === 'error' ? <XCircle className="h-4 w-4 text-red-500" /> : row.errors.length ? <XCircle className="h-4 w-4 text-red-400" /> : row.duplicate ? <Copy className="h-4 w-4 text-amber-500" /> : <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] px-3 py-2.5">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">El archivo se procesa en tu navegador. Las plantillas solo se envían a Meta cuando confirmas la importación.</p>
        </div>
      </div>
    </Modal>
  );
};

export const WhatsAppTemplates = () => {
  const { addNotification } = useNotifications();
  const navigate = useNavigate();
  const [cloudConnections, setCloudConnections] = useState<CloudConnection[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState('');
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [connectionError, setConnectionError] = useState(false);
  const [templatesError, setTemplatesError] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [detailTarget, setDetailTarget] = useState<MetaTemplate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MetaTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadConnections = useCallback(async () => {
    setLoadingConnections(true);
    setConnectionError(false);
    try {
      const response = await api.get('/platform/connections');
      const connected = (response.data || []).filter((connection: any) => connection.platform_type === 'whatsapp' && connection.status === 'connected');
      setCloudConnections(connected);
      setSelectedConnectionId(previous => connected.some((connection: CloudConnection) => connection.id === previous) ? previous : connected[0]?.id || '');
    } catch {
      setConnectionError(true);
      setCloudConnections([]);
      setSelectedConnectionId('');
    } finally {
      setLoadingConnections(false);
    }
  }, []);

  useEffect(() => { void loadConnections(); }, [loadConnections]);

  const loadTemplates = useCallback(async (silent = false) => {
    if (!selectedConnectionId) {
      setTemplates([]);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    else setSyncing(true);
    try {
      const data = await getConnectionTemplates(selectedConnectionId);
      setTemplates(Array.isArray(data) ? data : []);
      setTemplatesError(false);
    } catch (error: any) {
      setTemplatesError(true);
      addNotification({ type: 'error', title: 'No se pudieron cargar las plantillas', message: error?.response?.data?.error || error.message || 'Inténtalo nuevamente.' });
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, [selectedConnectionId, addNotification]);

  useEffect(() => { void loadTemplates(); }, [loadTemplates]);

  const filtered = useMemo(() => templates.filter(template => {
    const term = search.trim().toLowerCase();
    const body = getComponents(template).body?.text || '';
    return (!term || template.name.toLowerCase().includes(term) || body.toLowerCase().includes(term))
      && (filterStatus === 'ALL' || template.status === filterStatus)
      && (filterCategory === 'ALL' || template.category === filterCategory);
  }), [templates, search, filterStatus, filterCategory]);

  const copyTemplateName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      addNotification({ type: 'success', title: 'Nombre copiado', message: name });
    } catch {
      addNotification({ type: 'error', title: 'No se pudo copiar', message: 'Copia el nombre manualmente desde la plantilla.' });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteConnectionTemplate(selectedConnectionId, deleteTarget.name, deleteTarget.id);
      setTemplates(previous => previous.filter(template => template.id !== deleteTarget.id));
      setDeleteTarget(null);
      addNotification({ type: 'success', title: 'Plantilla eliminada', message: `"${deleteTarget.name}" fue eliminada de Meta.` });
    } catch (error: any) {
      addNotification({ type: 'error', title: 'No se pudo eliminar', message: error?.response?.data?.error || error.message || 'Inténtalo nuevamente.' });
    } finally {
      setDeleting(false);
    }
  };

  const exportTemplates = () => {
    const payload = templates.map(template => ({ name: template.name, category: template.category, language: template.language, components: template.components }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'plantillas-whatsapp.json';
    anchor.click();
    URL.revokeObjectURL(url);
    addNotification({ type: 'success', title: 'Archivo generado', message: `${templates.length} plantillas exportadas en JSON.` });
  };

  const headerAction = (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={exportTemplates} disabled={!templates.length} className={secondaryButtonClass}><Download className="h-4 w-4" />Exportar</button>
      <button type="button" onClick={() => setShowImport(true)} disabled={!selectedConnectionId} className={secondaryButtonClass}><Upload className="h-4 w-4" />Importar</button>
      <button type="button" onClick={() => setShowCreate(true)} disabled={!selectedConnectionId} className={primaryButtonClass}><Plus className="h-4 w-4" />Nueva plantilla</button>
    </div>
  );

  if (!loadingConnections && !connectionError && cloudConnections.length === 0) {
    return (
      <PageContainer>
        <PageHeader title="Plantillas de WhatsApp" description="Gestiona las plantillas oficiales de tu cuenta de WhatsApp Cloud API." icon={Cloud} />
        <PageBody>
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card px-6 py-16 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-500/10 text-accent-500"><Cloud className="h-7 w-7" /></div>
            <h2 className="text-lg font-medium text-slate-900 dark:text-white">Conecta WhatsApp Cloud API</h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500 dark:text-slate-400">Necesitas una cuenta conectada para consultar, crear, importar o eliminar plantillas de Meta.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => navigate('/multi-whatsapp')} className={primaryButtonClass}><Cloud className="h-4 w-4" />Conectar cuenta</button>
              <a href={META_TEMPLATES_URL} target="_blank" rel="noopener noreferrer" className={secondaryButtonClass}><ExternalLink className="h-4 w-4" />Meta Business Manager</a>
            </div>
          </div>
        </PageBody>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader title="Plantillas de WhatsApp" description="Crea, importa y consulta el estado de tus plantillas oficiales de Meta." icon={Cloud} action={headerAction} />
      <PageBody>
        {loadingConnections ? (
          <div className="flex items-center justify-center py-24"><Loader size="sm" /></div>
        ) : connectionError ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-red-500/15 bg-red-500/5 px-6 py-14 text-center">
            <CircleAlert className="mb-3 h-8 w-8 text-red-500" />
            <h2 className="text-base font-medium text-slate-900 dark:text-white">No se pudieron cargar las conexiones</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Revisa la conexión con el servidor e inténtalo nuevamente.</p>
            <button type="button" onClick={() => void loadConnections()} className={cn(secondaryButtonClass, 'mt-5')}><RefreshCw className="h-4 w-4" />Reintentar</button>
          </div>
        ) : (
          <>
            <TemplateStats templates={templates} />
            <section className="mb-4 flex flex-col gap-3 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card px-4 py-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-500/10 text-accent-500"><Cloud className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Cuenta de WhatsApp</p>
                  <div className="relative mt-0.5 max-w-sm">
                    <select aria-label="Cuenta de WhatsApp" value={selectedConnectionId} onChange={event => setSelectedConnectionId(event.target.value)} className="w-full appearance-none bg-transparent pr-6 text-sm font-medium text-slate-800 dark:text-slate-200 outline-none">
                      {cloudConnections.map(connection => <option key={connection.id} value={connection.id} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-white">{connection.display_name || 'Cuenta sin nombre'}</option>)}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-0 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 sm:justify-end">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Conectada</span>
                <a href={META_TEMPLATES_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-accent-600 dark:hover:text-accent-400">Abrir en Meta<ExternalLink className="h-3 w-3" /></a>
              </div>
            </section>

            <section className="mb-4 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card p-3.5">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por nombre o contenido..." className={cn(inputClass, 'pl-10')} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <FilterSelect value={filterCategory} onChange={setFilterCategory} label="Filtrar por categoría"><option value="ALL">Todas las categorías</option><option value="MARKETING">Marketing</option><option value="UTILITY">Utilidad</option><option value="AUTHENTICATION">Autenticación</option></FilterSelect>
                  <FilterSelect value={filterStatus} onChange={setFilterStatus} label="Filtrar por estado"><option value="ALL">Todos los estados</option><option value="APPROVED">Aprobadas</option><option value="PENDING">Pendientes</option><option value="REJECTED">Rechazadas</option><option value="DISABLED">Deshabilitadas</option><option value="PAUSED">Pausadas</option></FilterSelect>
                  <ViewToggle value={viewMode} onChange={setViewMode} />
                  <button type="button" onClick={() => void loadTemplates(true)} disabled={syncing || loading} className={secondaryButtonClass}><RefreshCw className={cn('h-4 w-4', syncing && 'animate-spin')} />Sincronizar</button>
                </div>
              </div>
            </section>

            <div className="mb-3 flex items-center justify-between gap-3 px-1">
              <p className="text-[11px] text-slate-400">{filtered.length} de {templates.length} plantillas</p>
              {(search || filterStatus !== 'ALL' || filterCategory !== 'ALL') && <button type="button" onClick={() => { setSearch(''); setFilterStatus('ALL'); setFilterCategory('ALL'); }} className="text-[11px] font-medium text-accent-600 dark:text-accent-400 hover:underline">Limpiar filtros</button>}
            </div>

            {loading ? (
              <div className={cn('grid gap-3', viewMode === 'grid' ? 'md:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1')}>{Array.from({ length: 6 }).map((_, index) => <div key={index} className="h-44 animate-pulse rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]" />)}</div>
            ) : templatesError && templates.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card px-6 py-14 text-center"><CircleAlert className="mb-3 h-8 w-8 text-red-500" /><h3 className="text-base font-medium text-slate-900 dark:text-white">No se pudieron consultar las plantillas</h3><p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Comprueba la conexión de WhatsApp Cloud API.</p><button type="button" onClick={() => void loadTemplates()} className={cn(secondaryButtonClass, 'mt-5')}><RefreshCw className="h-4 w-4" />Reintentar</button></div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card px-6 py-14 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-500/10 text-accent-500"><FileText className="h-6 w-6" /></div>
                <h3 className="text-base font-medium text-slate-900 dark:text-white">{templates.length === 0 ? 'Aún no hay plantillas' : 'Sin resultados'}</h3>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-500 dark:text-slate-400">{templates.length === 0 ? 'Crea una plantilla o importa un archivo para comenzar.' : 'Prueba con otro término o limpia los filtros.'}</p>
                {templates.length === 0 ? <div className="mt-5 flex flex-wrap justify-center gap-2"><button type="button" onClick={() => setShowCreate(true)} className={primaryButtonClass}><Plus className="h-4 w-4" />Crear plantilla</button><button type="button" onClick={() => setShowImport(true)} className={secondaryButtonClass}><Upload className="h-4 w-4" />Importar archivo</button></div> : <button type="button" onClick={() => { setSearch(''); setFilterStatus('ALL'); setFilterCategory('ALL'); }} className={cn(secondaryButtonClass, 'mt-5')}>Limpiar filtros</button>}
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{filtered.map(template => <TemplateCard key={template.id} template={template} onView={() => setDetailTarget(template)} onCopy={() => void copyTemplateName(template.name)} onDelete={() => setDeleteTarget(template)} />)}</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-dark-card">{filtered.map(template => <TemplateRow key={template.id} template={template} onView={() => setDetailTarget(template)} onCopy={() => void copyTemplateName(template.name)} onDelete={() => setDeleteTarget(template)} />)}</div>
            )}

            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] px-4 py-3">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <p className="text-[10px] leading-relaxed text-slate-400">Las plantillas deben cumplir las <a href={META_POLICY_URL} target="_blank" rel="noopener noreferrer" className="text-accent-600 dark:text-accent-400 hover:underline">políticas de Meta</a>. Solo las plantillas aprobadas pueden enviarse en campañas.</p>
            </div>
          </>
        )}
      </PageBody>

      {showCreate && selectedConnectionId && <CreateTemplateModal open={showCreate} onClose={() => setShowCreate(false)} connectionId={selectedConnectionId} existingTemplates={templates} onCreated={() => void loadTemplates(true)} />}
      {showImport && selectedConnectionId && <ImportTemplatesModal open={showImport} onClose={() => setShowImport(false)} connectionId={selectedConnectionId} existingTemplates={templates} onImported={() => void loadTemplates(true)} />}
      <TemplateDetailModal template={detailTarget} onClose={() => setDetailTarget(null)} onCopy={() => detailTarget && void copyTemplateName(detailTarget.name)} onDelete={() => { if (detailTarget) { setDeleteTarget(detailTarget); setDetailTarget(null); } }} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        onConfirm={() => void handleDelete()}
        title="Eliminar plantilla"
        message={`¿Eliminar "${deleteTarget?.name || ''}" de Meta? Esta acción es permanente y puede afectar campañas que la utilicen.`}
        confirmText="Eliminar"
        variant="danger"
        isLoading={deleting}
      />
    </PageContainer>
  );
};
