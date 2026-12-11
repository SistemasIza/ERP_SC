import { Router, Request, Response } from 'express';
import { supabase } from '../../core/config/supabase';

const router = Router();

const getOrgId = (req: Request): string | null => {
  const orgId = (req as any).organizationId;
  const bodyTenant = (req.body as any)?.tenantId;
  return orgId || bodyTenant || null;
};

const getOrgIdFromPath = (req: Request): string | null => {
  const orgId = (req as any).organizationId;
  return orgId || req.params.tenantId || null;
};

// Tarifas referenciales en soles (PEN) por mensaje para estimar el costo de WhatsApp.
// Se pueden ajustar sin tocar código con WHATSAPP_REPLY_COST_PEN y
// WHATSAPP_MASS_COST_PEN. La tarifa de respuesta usa como referencia la tarifa
// de utilidad (S/ 0.12) y la masiva la de marketing (S/ 0.20).
const parseRate = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};
const REPLY_COST_PEN = parseRate(process.env.WHATSAPP_REPLY_COST_PEN, 0.12);
const MASS_COST_PEN = parseRate(process.env.WHATSAPP_MASS_COST_PEN, 0.2);
const round2 = (value: number) => Math.round(value * 100) / 100;

// GET /api/billing/invoices/:tenantId
router.get('/invoices/:tenantId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgIdFromPath(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { data, error } = await supabase
      .from('invoices')
      .select('*, invoice_items(*)')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching invoices:', error);
      return res.status(500).json({ error: 'Failed to fetch invoices' });
    }

    res.json(data || []);
  } catch (err) {
    console.error('Error fetching invoices:', err);
    res.status(500).json({ error: 'Failed to fetch invoices' });
  }
});

// POST /api/billing/invoices
router.post('/invoices', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { subscriptionId, items = [] } = req.body || {};
    if (!subscriptionId) {
      return res.status(400).json({ error: 'subscriptionId es requerido' });
    }

    const total = items.reduce((sum: number, item: any) => {
      const qty = Number(item.quantity) || 1;
      const price = Number(item.unitPrice ?? item.unit_price) || 0;
      return sum + qty * price;
    }, 0);

    const number = `INV-${Date.now()}`;

    const { data: invoice, error } = await supabase
      .from('invoices')
      .insert({
        organization_id: orgId,
        subscription_id: subscriptionId,
        number,
        status: 'pending',
        amount: total,
        due_date: new Date(Date.now() + 7 * 86400000).toISOString(),
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating invoice:', error);
      return res.status(500).json({ error: 'Failed to create invoice' });
    }

    if (items.length > 0) {
      const itemsToInsert = items.map((item: any) => {
        const qty = Number(item.quantity) || 1;
        const price = Number(item.unitPrice ?? item.unit_price) || 0;
        return {
          invoice_id: invoice.id,
          description: item.description || 'Item',
          quantity: qty,
          unit_price: price,
          amount: qty * price,
        };
      });

      const { error: itemsError } = await supabase
        .from('invoice_items')
        .insert(itemsToInsert);

      if (itemsError) {
        console.error('Error creating invoice items:', itemsError);
      }
    }

    res.status(201).json(invoice);
  } catch (err) {
    console.error('Error creating invoice:', err);
    res.status(500).json({ error: 'Failed to create invoice' });
  }
});

// POST /api/billing/invoices/:id/pay
router.post('/invoices/:id/pay', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const { data, error } = await supabase
      .from('invoices')
      .update({ status: 'paid', paid_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    res.json(data);
  } catch (err) {
    console.error('Error paying invoice:', err);
    res.status(500).json({ error: 'Failed to pay invoice' });
  }
});

// GET /api/billing/payment-methods/:tenantId
router.get('/payment-methods/:tenantId', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgIdFromPath(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { data, error } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching payment methods:', error);
      return res.status(500).json({ error: 'Failed to fetch payment methods' });
    }

    res.json(data || []);
  } catch (err) {
    console.error('Error fetching payment methods:', err);
    res.status(500).json({ error: 'Failed to fetch payment methods' });
  }
});

// POST /api/billing/payment-methods
router.post('/payment-methods', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { type, provider, last4, expiryMonth, expiryYear, brand, isDefault, token } = req.body || {};

    const { data, error } = await supabase
      .from('payment_methods')
      .insert({
        organization_id: orgId,
        type: type || 'card',
        provider: provider || 'manual',
        provider_payment_method_id: token || null,
        last4: last4 || null,
        expiry_month: expiryMonth || null,
        expiry_year: expiryYear || null,
        brand: brand || null,
        is_default: Boolean(isDefault),
      })
      .select()
      .single();

    if (error) {
      console.error('Error adding payment method:', error);
      return res.status(500).json({ error: 'Failed to add payment method' });
    }

    if (isDefault) {
      await supabase
        .from('payment_methods')
        .update({ is_default: false })
        .eq('organization_id', orgId)
        .neq('id', data.id);
    }

    res.status(201).json(data);
  } catch (err) {
    console.error('Error adding payment method:', err);
    res.status(500).json({ error: 'Failed to add payment method' });
  }
});

// PUT /api/billing/payment-methods/:id/default
router.put('/payment-methods/:id/default', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const { id } = req.params;

    await supabase
      .from('payment_methods')
      .update({ is_default: false })
      .eq('organization_id', orgId)
      .neq('id', id);

    const { data, error } = await supabase
      .from('payment_methods')
      .update({ is_default: true })
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Método de pago no encontrado' });
    }

    res.json(data);
  } catch (err) {
    console.error('Error setting default payment method:', err);
    res.status(500).json({ error: 'Failed to set default payment method' });
  }
});

// GET /api/billing/usage
// Consumo real de la organización, calculado desde mensajes, contactos,
// conversaciones, canales y ejecuciones de automatizaciones.
router.get('/usage', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(401).json({ error: 'Organization ID requerido' });

    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const periodStart = new Date(Date.UTC(year, month, 1));
    const periodEnd = new Date(Date.UTC(year, month + 1, 1));
    const previousStart = new Date(Date.UTC(year, month - 1, 1));
    const historyStart = new Date(Date.UTC(year, month - 5, 1));

    // Consulta mensajes con fallback: si la columna sender_type aún no existe
    // (migración pendiente), reintenta sin ella para no romper el reporte.
    const fetchMessageRows = async (columns: string, startISO: string, endISO: string) => {
      const run = (cols: string) =>
        supabase
          .from('messages')
          .select(cols)
          .eq('organization_id', orgId)
          .gte('created_at', startISO)
          .lt('created_at', endISO);
      let { data, error } = await run(columns);
      if (error && (columns.includes('sender_type') || columns.includes('flow_id'))) {
        const fallbackCols = columns
          .split(',')
          .map((c) => c.trim())
          .filter((c) => c !== 'sender_type' && c !== 'flow_id')
          .join(', ');
        ({ data, error } = await run(fallbackCols));
      }
      return (data || []) as any[];
    };

    const [
      orgResult,
      currentMessagesResult,
      previousMessagesResult,
      historyMessagesResult,
      conversationsCountResult,
      openConversationsCountResult,
      historyConversationsResult,
      whatsappConnectionsResult,
      platformConnectionsResult,
      contactsCountResult,
      flowExecutionsResult,
      historyCampaignContactsResult,
      historyReminderLogsResult,
    ] = await Promise.allSettled([
      supabase.from('organizations').select('plan, max_whatsapp_connections').eq('id', orgId).single(),
      fetchMessageRows('direction, status, sender_type, conversation_id, flow_id', periodStart.toISOString(), periodEnd.toISOString()),
      fetchMessageRows('direction', previousStart.toISOString(), periodStart.toISOString()),
      fetchMessageRows('direction, created_at, sender_type', historyStart.toISOString(), periodEnd.toISOString()),
      supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('organization_id', orgId),
      supabase.from('conversations').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('status', 'open'),
      supabase.from('conversations').select('created_at').eq('organization_id', orgId).gte('created_at', historyStart.toISOString()).lt('created_at', periodEnd.toISOString()),
      supabase.from('whatsapp_connections').select('id, status').eq('organization_id', orgId),
      supabase.from('platform_connections').select('id, status, platform_type').eq('organization_id', orgId),
      supabase.from('contacts').select('id', { count: 'exact', head: true }).eq('organization_id', orgId),
      supabase.from('flow_executions').select('id, status').eq('organization_id', orgId).gte('executed_at', periodStart.toISOString()).lt('executed_at', periodEnd.toISOString()),
      supabase
        .from('campaign_contacts')
        .select('id, sent_at, campaigns!inner(organization_id)')
        .eq('campaigns.organization_id', orgId)
        .eq('status', 'sent')
        .gte('sent_at', historyStart.toISOString())
        .lt('sent_at', periodEnd.toISOString()),
      supabase
        .from('reminder_logs')
        .select('total_sent, started_at, reminders!inner(organization_id)')
        .eq('reminders.organization_id', orgId)
        .gte('started_at', historyStart.toISOString())
        .lt('started_at', periodEnd.toISOString()),
    ]);

    const unwrap = (result: PromiseSettledResult<any>) =>
      result.status === 'fulfilled' ? result.value : null;

    const org = unwrap(orgResult)?.data || null;
    const currentMessages = (unwrap(currentMessagesResult) || []) as any[];
    const previousMessages = (unwrap(previousMessagesResult) || []) as any[];
    const historyMessages = (unwrap(historyMessagesResult) || []) as any[];
    const historyConversations = (unwrap(historyConversationsResult)?.data || []) as any[];
    const whatsappConnections = (unwrap(whatsappConnectionsResult)?.data || []) as any[];
    const platformConnections = (unwrap(platformConnectionsResult)?.data || []) as any[];
    const flowExecutions = (unwrap(flowExecutionsResult)?.data || []) as any[];
    const historyCampaignContacts = (unwrap(historyCampaignContactsResult)?.data || []) as any[];
    const historyReminderLogs = (unwrap(historyReminderLogsResult)?.data || []) as any[];

    const totalConversations = unwrap(conversationsCountResult)?.count || 0;
    const openConversations = unwrap(openConversationsCountResult)?.count || 0;
    const totalContacts = unwrap(contactsCountResult)?.count || 0;

    const sent = currentMessages.filter((message) => message.direction === 'outbound').length;
    const received = currentMessages.filter((message) => message.direction === 'inbound').length;
    const failed = currentMessages.filter((message) => message.status === 'failed').length;
    const previousSent = previousMessages.filter((message) => message.direction === 'outbound').length;
    const previousReceived = previousMessages.filter((message) => message.direction === 'inbound').length;

    // Envíos masivos del período: campañas y recordatorios.
    // Se filtra por la organización a través de la relación con su tabla padre.
    const [campaignSentResult, reminderLogsResult] = await Promise.allSettled([
      supabase
        .from('campaign_contacts')
        .select('id, campaigns!inner(organization_id)', { count: 'exact', head: true })
        .eq('campaigns.organization_id', orgId)
        .eq('status', 'sent')
        .gte('sent_at', periodStart.toISOString())
        .lt('sent_at', periodEnd.toISOString()),
      supabase
        .from('reminder_logs')
        .select('total_sent, started_at, reminders!inner(organization_id)')
        .eq('reminders.organization_id', orgId)
        .gte('started_at', periodStart.toISOString())
        .lt('started_at', periodEnd.toISOString()),
    ]);

    const campaignSent = unwrap(campaignSentResult)?.count || 0;
    const reminderSent = ((unwrap(reminderLogsResult)?.data || []) as any[]).reduce(
      (sum, log) => sum + (Number(log.total_sent) || 0),
      0
    );
    const massCount = campaignSent + reminderSent;

    // Consumo del bot: mensajes salientes originados por el flujo/chatbot.
    // Los mensajes históricos (sender_type NULL) se cuentan como respuestas
    // de agente para no perderlos del total facturable.
    const botMessages = currentMessages.filter(
      (message) => message.direction === 'outbound' && message.sender_type === 'bot'
    );
    const botSent = botMessages.length;
    const botConversations = new Set(
      botMessages.map((message) => message.conversation_id).filter(Boolean)
    ).size;

    // Consumo del bot por flujo: mensajes enviados por cada flujo activo.
    const botFlowStats = new Map<string, { messages: number; conversations: Set<string> }>();
    for (const message of botMessages) {
      const flowId = message.flow_id || 'unknown';
      const entry = botFlowStats.get(flowId) || { messages: 0, conversations: new Set<string>() };
      entry.messages += 1;
      if (message.conversation_id) entry.conversations.add(message.conversation_id);
      botFlowStats.set(flowId, entry);
    }

    const flowIds = [...botFlowStats.keys()].filter((id) => id !== 'unknown');
    const flowNames = new Map<string, string>();
    if (flowIds.length > 0) {
      const { data: flows } = await supabase
        .from('flows')
        .select('id, name')
        .eq('organization_id', orgId)
        .in('id', flowIds);
      (flows || []).forEach((flow: any) => flowNames.set(flow.id, flow.name));
    }

    const botFlows = [...botFlowStats.entries()]
      .map(([id, stats]) => ({
        id,
        name: id === 'unknown' ? 'Sin flujo / histórico' : (flowNames.get(id) || 'Flujo eliminado'),
        messages: stats.messages,
        conversations: stats.conversations.size,
        estimated: round2(stats.messages * REPLY_COST_PEN),
      }))
      .sort((a, b) => b.messages - a.messages);

    // Respuestas facturables = salidas reactivas (agente + bot).
    // Los recordatorios también guardan un mensaje saliente; se descuentan para
    // no contarlos a la vez como respuesta y como envío masivo.
    const agentReplyCount = Math.max(sent - reminderSent - botSent, 0);
    const replyCount = agentReplyCount + botSent;
    const replyCost = round2(replyCount * REPLY_COST_PEN);
    const massCost = round2(massCount * MASS_COST_PEN);

    const trend = (current: number, previous: number) =>
      previous > 0 ? Math.round(((current - previous) / previous) * 100) : current > 0 ? 100 : 0;

    // Evita duplicar canales de WhatsApp: si ya fueron migrados a
    // platform_connections se usan esos; si no, se usa whatsapp_connections.
    const platformWhatsapp = platformConnections.filter(
      (connection) => connection.platform_type === 'whatsapp' || connection.platform_type === 'whatsapp_cloud'
    );
    const whatsappRows = platformWhatsapp.length > 0 ? platformWhatsapp : whatsappConnections;
    const otherPlatforms = platformConnections.filter(
      (connection) => connection.platform_type !== 'whatsapp' && connection.platform_type !== 'whatsapp_cloud'
    );
    const channelRows = [...whatsappRows, ...otherPlatforms];
    const totalChannels = channelRows.length;
    const activeChannels = channelRows.filter((connection) => connection.status === 'connected').length;

    const monthKey = (value: string | Date) => {
      const date = value instanceof Date ? value : new Date(value);
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    };

    const historyMap: Record<string, {
      sent: number;
      received: number;
      total: number;
      conversations: number;
      campaigns: number;
      reminders: number;
      bot: number;
    }> = {};
    for (let i = 0; i < 6; i++) {
      const date = new Date(Date.UTC(year, month - 5 + i, 1));
      historyMap[monthKey(date)] = {
        sent: 0,
        received: 0,
        total: 0,
        conversations: 0,
        campaigns: 0,
        reminders: 0,
        bot: 0,
      };
    }

    historyMessages.forEach((message: any) => {
      const key = monthKey(message.created_at);
      if (!historyMap[key]) return;
      if (message.direction === 'outbound') {
        historyMap[key].sent += 1;
        if (message.sender_type === 'bot') historyMap[key].bot += 1;
      } else {
        historyMap[key].received += 1;
      }
      historyMap[key].total += 1;
    });

    historyConversations.forEach((conversation: any) => {
      const key = monthKey(conversation.created_at);
      if (!historyMap[key]) return;
      historyMap[key].conversations += 1;
    });

    historyCampaignContacts.forEach((contact: any) => {
      const key = monthKey(contact.sent_at);
      if (!historyMap[key]) return;
      historyMap[key].campaigns += 1;
    });

    historyReminderLogs.forEach((log: any) => {
      const key = monthKey(log.started_at);
      if (!historyMap[key]) return;
      historyMap[key].reminders += Number(log.total_sent) || 0;
    });

    const history = Object.entries(historyMap)
      .map(([month, metrics]) => {
        const replyCount = Math.max(metrics.sent - metrics.reminders, 0);
        const massCount = metrics.campaigns + metrics.reminders;
        const replyCost = round2(replyCount * REPLY_COST_PEN);
        const massCost = round2(massCount * MASS_COST_PEN);

        return {
          month,
          ...metrics,
          replies: replyCount,
          mass: massCount,
          replyCost,
          massCost,
          estimatedCost: round2(replyCost + massCost),
        };
      })
      .sort((a, b) => b.month.localeCompare(a.month));

    res.json({
      period: { start: periodStart.toISOString(), end: periodEnd.toISOString() },
      plan: org?.plan || null,
      connections: {
        active: activeChannels,
        total: totalChannels,
        limit: org?.max_whatsapp_connections ?? null,
      },
      messages: {
        sent,
        received,
        total: sent + received,
        failed,
        previousSent,
        previousReceived,
        sentTrend: trend(sent, previousSent),
        receivedTrend: trend(received, previousReceived),
        totalTrend: trend(sent + received, previousSent + previousReceived),
      },
      contacts: { total: totalContacts },
      conversations: { total: totalConversations, open: openConversations },
      bot: {
        messagesSent: botSent,
        conversations: botConversations,
        flows: botFlows,
      },
      automations: {
        executions: flowExecutions.length,
        completed: flowExecutions.filter((execution) => execution.status === 'completed').length,
      },
      costs: {
        currency: 'PEN',
        approximate: true,
        rates: { reply: REPLY_COST_PEN, mass: MASS_COST_PEN },
        replies: { count: replyCount, agent: agentReplyCount, bot: botSent, estimated: replyCost },
        mass: {
          count: massCount,
          campaigns: campaignSent,
          reminders: reminderSent,
          estimated: massCost,
        },
        total: round2(replyCost + massCost),
      },
      history,
    });
  } catch (err) {
    console.error('Error fetching usage:', err);
    res.status(500).json({ error: 'Failed to fetch usage' });
  }
});

export default router;
