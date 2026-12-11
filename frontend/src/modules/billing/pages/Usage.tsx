import { useEffect, useState } from 'react';
import {
  Activity, AlertCircle, Bot, CalendarDays, Coins, Globe, Inbox, Megaphone,
  MessageSquare, RefreshCw, Send, TrendingDown, TrendingUp, Users,
} from 'lucide-react';
import { PageHeader } from '../../../components/layout/PageHeader';
import { PageContainer } from '../../../components/layout/PageContainer';
import { PageBody } from '../../../components/layout/PageBody';
import { PageLoader } from '../../../components/layout/PageLoader';
import { Card } from '../../../components/ui/Card';
import { HeaderButton } from '../../../components/ui/HeaderButton';
import { getUsage } from '../../../services/api';
import { formatCurrency } from '../../../utils/currency';

interface UsageHistoryItem {
  month: string;
  sent: number;
  received: number;
  total: number;
  conversations: number;
  campaigns?: number;
  reminders?: number;
  replies?: number;
  mass?: number;
  bot?: number;
  replyCost?: number;
  massCost?: number;
  estimatedCost?: number;
}

interface UsageData {
  period: { start: string; end: string };
  plan: string | null;
  connections: { active: number; total: number; limit: number | null };
  messages: {
    sent: number;
    received: number;
    total: number;
    failed: number;
    previousSent: number;
    previousReceived: number;
    sentTrend: number;
    receivedTrend: number;
    totalTrend: number;
  };
  contacts: { total: number };
  conversations: { total: number; open: number };
  bot?: {
    messagesSent: number;
    conversations: number;
    flows?: { id: string; name: string; messages: number; conversations: number; estimated: number }[];
  };
  automations: { executions: number; completed: number };
  costs?: {
    currency: string;
    approximate: boolean;
    rates: { reply: number; mass: number };
    replies: { count: number; agent?: number; bot?: number; estimated: number };
    mass: { count: number; campaigns: number; reminders: number; estimated: number };
    total: number;
  };
  history: UsageHistoryItem[];
}

type Tone = 'blue' | 'emerald' | 'violet' | 'amber';

interface UsageCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: typeof Send;
  tone: Tone;
  trend?: number;
  progress?: number;
}

const toneStyles: Record<Tone, string> = {
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-400',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400',
};

const formatNumber = (value: number) => value.toLocaleString('es-PE');

const formatMonth = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  if (!year || !month) return monthKey;

  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('es-PE', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return label.charAt(0).toUpperCase() + label.slice(1);
};

const UsageCard = ({ title, value, subtitle, icon: Icon, tone, trend, progress }: UsageCardProps) => (
  <Card className="relative overflow-hidden">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">{title}</p>
        <p className="mt-1.5 text-3xl font-black tracking-tight text-slate-900 dark:text-white">{value}</p>
        {subtitle && <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">{subtitle}</p>}

        {typeof progress === 'number' && (
          <div className="mt-3">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-accent-500 transition-all duration-500"
                style={{ width: `${Math.min(Math.max(progress, 0), 100)}%` }}
              />
            </div>
            <p className="mt-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
              {Math.round(progress)}% del límite
            </p>
          </div>
        )}
      </div>

      <div className={`shrink-0 rounded-xl p-3 ${toneStyles[tone]}`}>
        <Icon className="h-5 w-5" />
      </div>
    </div>

    {typeof trend === 'number' && (
      <div
        className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${
          trend >= 0
            ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400'
            : 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400'
        }`}
      >
        {trend >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
        {trend >= 0 ? '+' : ''}{trend}% vs mes anterior
      </div>
    )}
  </Card>
);

export const Usage = () => {
  const [data, setData] = useState<UsageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);

  const loadUsage = async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);

    setError(false);

    try {
      const response = await getUsage();
      setData(response as UsageData);
    } catch (err) {
      console.error('Error loading usage:', err);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadUsage();
  }, []);

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthLabel = formatMonth(data?.period.start.slice(0, 7) || currentMonth);

  // Desglose de consumo: recibidos / respuestas (agente vs bot) / masivos
  const replyBillable = data?.costs?.replies.count
    ?? Math.max((data?.messages.sent ?? 0) - (data?.costs?.mass.reminders ?? 0), 0);
  const botMessages = data?.bot?.messagesSent ?? data?.costs?.replies.bot ?? 0;
  const botConversations = data?.bot?.conversations ?? 0;
  const agentReplies = Math.max(data?.costs?.replies.agent ?? (replyBillable - botMessages), 0);
  const massCount = data?.costs?.mass.count ?? 0;
  const massCampaigns = data?.costs?.mass.campaigns ?? 0;
  const massReminders = data?.costs?.mass.reminders ?? 0;
  const replyRate = data?.costs?.rates.reply ?? 0;
  const agentReplyCost = agentReplies * replyRate;
  const botReplyCost = botMessages * replyRate;

  if (loading) {
    return <PageLoader sectionName="Uso y consumo" />;
  }

  return (
    <PageContainer>
      <PageHeader
        title="Uso y"
        highlight="Consumo"
        description="Métricas reales de tu organización: mensajes recibidos, respuestas de agentes y bot, envíos masivos, canales y contactos."
        icon={Activity}
        meta={[{ label: 'Período', value: monthLabel, icon: CalendarDays, color: 'accent' }]}
        action={
          <HeaderButton
            variant="secondary"
            onClick={() => void loadUsage(true)}
            disabled={refreshing}
            icon={<RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />}
          >
            Actualizar
          </HeaderButton>
        }
      />

      <PageBody>
        {error || !data ? (
          <Card className="mt-4 flex flex-col items-center justify-center gap-3 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-500 dark:bg-rose-500/10 dark:text-rose-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">No se pudieron cargar los datos de uso</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Revisa tu conexión e intenta nuevamente.
              </p>
            </div>
            <button
              onClick={() => void loadUsage()}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-slate-900"
            >
              Reintentar
            </button>
          </Card>
        ) : (
          <div className="space-y-4 pt-3">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <UsageCard
                title="Mensajes recibidos"
                value={formatNumber(data.messages.received)}
                subtitle="Mensajes enviados por clientes este mes"
                icon={Inbox}
                tone="emerald"
                trend={data.messages.receivedTrend}
              />
              <UsageCard
                title="Respuestas enviadas"
                value={formatNumber(replyBillable)}
                subtitle={`${formatNumber(agentReplies)} de agentes · ${formatNumber(botMessages)} del bot`}
                icon={Send}
                tone="blue"
                trend={data.messages.sentTrend}
              />
              <UsageCard
                title="Envíos masivos"
                value={formatNumber(massCount)}
                subtitle={`${formatNumber(massCampaigns)} campañas · ${formatNumber(massReminders)} recordatorios`}
                icon={Megaphone}
                tone="violet"
              />
              <UsageCard
                title="Canales activos"
                value={`${formatNumber(data.connections.active)}/${formatNumber(data.connections.total)}`}
                subtitle={
                  data.connections.limit
                    ? `Límite de tu plan: ${formatNumber(data.connections.limit)}`
                    : `${formatNumber(data.connections.total)} canales configurados`
                }
                icon={Globe}
                tone="amber"
                progress={
                  data.connections.limit
                    ? (data.connections.active / data.connections.limit) * 100
                    : undefined
                }
              />
            </div>

            <Card>
              <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4 xl:grid-cols-5">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-100 p-2.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <MessageSquare className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Conversaciones
                    </p>
                    <p className="text-lg font-black text-slate-900 dark:text-white">
                      {formatNumber(data.conversations.total)}
                      <span className="ml-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500">
                        {formatNumber(data.conversations.open)} abiertas
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-100 p-2.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <Users className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Contactos
                    </p>
                    <p className="text-lg font-black text-slate-900 dark:text-white">
                      {formatNumber(data.contacts.total)}
                      <span className="ml-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500">
                        registrados
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-100 p-2.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Bot
                    </p>
                    <p className="text-lg font-black text-slate-900 dark:text-white">
                      {formatNumber(botMessages)}
                      <span className="ml-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500">
                        msgs · {formatNumber(botConversations)} chats
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-100 p-2.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <Activity className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Automatizaciones
                    </p>
                    <p className="text-lg font-black text-slate-900 dark:text-white">
                      {formatNumber(data.automations.completed)}
                      <span className="ml-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500">
                        de {formatNumber(data.automations.executions)} ejecuciones
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-slate-100 p-2.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <AlertCircle className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Mensajes fallidos
                    </p>
                    <p className="text-lg font-black text-slate-900 dark:text-white">
                      {formatNumber(data.messages.failed)}
                      <span className="ml-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500">
                        este mes
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </Card>

            {data.costs && (
              <Card>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-widest text-slate-900 dark:text-white">
                      Desglose de consumo
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Recibidos, respuestas (agentes y bot) y envíos masivos del mes
                    </p>
                  </div>
                  <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
                    Aproximado · {data.costs.currency}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <div className="rounded-xl border border-slate-100 p-4 dark:border-slate-800/60">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Inbox className="h-4 w-4 text-emerald-500" />
                      <span className="text-[10px] font-black uppercase tracking-widest">Recibidos</span>
                    </div>
                    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {formatNumber(data.messages.received)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Mensajes de clientes
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                      Sin costo
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-100 p-4 dark:border-slate-800/60">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Users className="h-4 w-4 text-blue-500" />
                      <span className="text-[10px] font-black uppercase tracking-widest">Respuestas agente</span>
                    </div>
                    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {formatCurrency(agentReplyCost)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {formatNumber(agentReplies)} mensajes respondidos
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                      Tarifa: {formatCurrency(data.costs.rates.reply)} / mensaje
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-100 p-4 dark:border-slate-800/60">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Bot className="h-4 w-4 text-violet-500" />
                      <span className="text-[10px] font-black uppercase tracking-widest">Respuestas bot</span>
                    </div>
                    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {formatCurrency(botReplyCost)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {formatNumber(botMessages)} mensajes del bot
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                      {formatNumber(botConversations)} conversaciones atendidas
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-100 p-4 dark:border-slate-800/60">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Megaphone className="h-4 w-4 text-amber-500" />
                      <span className="text-[10px] font-black uppercase tracking-widest">Envíos masivos</span>
                    </div>
                    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {formatCurrency(data.costs.mass.estimated)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {formatNumber(data.costs.mass.count)} mensajes masivos
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                      {formatNumber(data.costs.mass.campaigns)} campañas
                      {data.costs.mass.reminders > 0
                        ? ` · ${formatNumber(data.costs.mass.reminders)} recordatorios`
                        : ''}
                    </p>
                  </div>

                  <div className="rounded-xl border border-accent-500/20 bg-accent-500/5 p-4">
                    <div className="flex items-center gap-2 text-accent-600 dark:text-accent-400">
                      <Coins className="h-4 w-4" />
                      <span className="text-[10px] font-black uppercase tracking-widest">Total estimado</span>
                    </div>
                    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                      {formatCurrency(data.costs.total)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Agentes + bot + masivos
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                      Masivos: {formatCurrency(data.costs.rates.mass)} / mensaje
                    </p>
                  </div>
                </div>

                <p className="mt-3 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
                  Cálculo aproximado con tarifas referenciales de WhatsApp: cada respuesta
                  (agente o bot) a S/ {data.costs.rates.reply.toFixed(2)} y cada envío masivo
                  a S/ {data.costs.rates.mass.toFixed(2)} por mensaje. Los mensajes recibidos
                  no generan costo. Puedes ajustar las tarifas desde las variables de entorno
                  del backend (WHATSAPP_REPLY_COST_PEN y WHATSAPP_MASS_COST_PEN).
                </p>
              </Card>
            )}

            {(data.bot?.flows?.length ?? 0) > 0 && (
              <Card>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-widest text-slate-900 dark:text-white">
                      Mensajes del bot por flujo
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Qué flujos están enviando mensajes este mes
                    </p>
                  </div>
                  <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-violet-600 dark:bg-violet-500/10 dark:text-violet-400">
                    {formatNumber(data.bot!.messagesSent)} msgs en total
                  </span>
                </div>

                <div className="space-y-2">
                  {data.bot!.flows!.slice(0, 8).map((flow) => (
                    <div
                      key={flow.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/40"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="rounded-xl bg-violet-50 p-2 text-violet-500 dark:bg-violet-500/10 dark:text-violet-400">
                          <Bot className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-700 dark:text-slate-200">
                            {flow.name}
                          </p>
                          <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                            {formatNumber(flow.conversations)} conversaciones
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-black text-slate-900 dark:text-white">
                          {formatNumber(flow.messages)}
                        </p>
                        <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                          {formatCurrency(flow.estimated)} est.
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <Card>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black uppercase tracking-widest text-slate-900 dark:text-white">
                    Historial de uso
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Últimos 6 meses · costos estimados</p>
                </div>
                <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                  Datos reales
                </span>
              </div>

              <div className="space-y-2">
                {data.history.map((item) => (
                  <div
                    key={item.month}
                    className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/40 sm:grid-cols-2 lg:grid-cols-5"
                  >
                    <div>
                      <p className="text-sm font-bold capitalize text-slate-700 dark:text-slate-200">
                        {formatMonth(item.month)}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                        {formatNumber(item.conversations)} conversaciones
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <Send className="h-3.5 w-3.5 text-blue-500" />
                      {formatNumber(item.replies ?? item.sent)} respuestas
                      {(item.bot ?? 0) > 0 && (
                        <span className="text-[10px] font-bold text-violet-500 dark:text-violet-400">
                          ({formatNumber(item.bot!)} bot)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <Inbox className="h-3.5 w-3.5 text-emerald-500" />
                      {formatNumber(item.received)} recibidos
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <Megaphone className="h-3.5 w-3.5 text-violet-500" />
                      {formatNumber(item.mass ?? 0)} masivos
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <Coins className="h-3.5 w-3.5 text-amber-500" />
                        {formatCurrency(item.estimatedCost ?? 0)} estimado
                      </div>
                      <p className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                        Resp. {formatCurrency(item.replyCost ?? 0)} · Masivos {formatCurrency(item.massCost ?? 0)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <p className="px-1 text-[11px] text-slate-400 dark:text-slate-500">
              Los datos se calculan en tiempo real a partir de la actividad registrada en tu organización.
            </p>
          </div>
        )}
      </PageBody>
    </PageContainer>
  );
};
