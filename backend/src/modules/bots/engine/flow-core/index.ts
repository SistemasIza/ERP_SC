import { loadConversationHistory, getConversationProvider, contextualizeKnowledgeQuery, CONVERSATION_INSTRUCTIONS, ConversationTurn } from '../../../../knowledge/conversation-context';
import { RAG_INSTRUCTIONS, RAG_HANDOFF_INSTRUCTIONS, RAG_NO_ANSWER } from '../../../../knowledge/rag-prompts';
import WhatsAppService from '../../../integrations/whatsappService';
import { supabase } from '../../../../core/config/supabase';
import axios from 'axios';
import { executeRAGNode } from '../../../../automation/nodes/knowledge/rag.node';
import { publishMessageChange } from '../../../chat/messageEvents';
import { insertMessage } from '../../../../core/utils/messageInsert';
import { resolveFlowMediaUrl } from '../../../system/mediaService';
import { createProviderInstance } from '../../../../ai/providerFactory';

const PHONE_VAR_KEYWORDS = ['telefono', 'phone', 'celular'];

// Ventana (ms) durante la cual un trigger exacto ya ejecutado para el mismo
// remitente no vuelve a dispararse. Protege de reenvíos involuntarios repetidos
// de la misma palabra clave o de re-procesamiento duplicado del mismo mensaje.
const TRIGGER_DEDUP_WINDOW_MS = 60 * 1000;

// Cache en memoria { senderPhone -> { lastTrigger, executedAt } }.
const lastTriggerCache = new Map<string, { lastTrigger: string; executedAt: number }>();

// Márgenes de limpieza para evitar que el Map crezca sin límite.
const DEDUP_CACHE_MAX = 2000;
const DEDUP_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

const isDuplicateTrigger = (senderPhone: string, triggerLower: string, now: number): boolean => {
  const entry = lastTriggerCache.get(senderPhone);
  if (!entry) return false;
  if (entry.lastTrigger !== triggerLower) return false;
  return now - entry.executedAt < TRIGGER_DEDUP_WINDOW_MS;
};

const rememberTrigger = (senderPhone: string, triggerLower: string, now: number): void => {
  if (lastTriggerCache.size >= DEDUP_CACHE_MAX) {
    for (const [k, v] of lastTriggerCache) {
      if (now - v.executedAt > DEDUP_CACHE_MAX_AGE_MS) lastTriggerCache.delete(k);
    }
  }
  lastTriggerCache.set(senderPhone, { lastTrigger: triggerLower, executedAt: now });
};

// Un nodo de captura cuya variable contenga estas palabras se trata como
// teléfono del contacto: se valida, se extrae del texto y se guarda en phone_number.
const isPhoneVariable = (name: string): boolean => {
  const normalized = (name || '').toLowerCase().replace(/[^a-z]/g, '');
  return PHONE_VAR_KEYWORDS.some((kw) => normalized.includes(kw));
};

// Extrae un teléfono desde texto libre ("mi número es 987 654 321", "+51 987654321").
// Normaliza espacios, guiones y paréntesis. Retorna null si no hay un teléfono válido.
const extractPhoneFromText = (text: string): string | null => {
  const cleaned = text.replace(/[()\-]/g, ' ');
  const match = cleaned.match(/\+?\d[\d\s]{5,13}\d/);
  if (!match) return null;
  const phone = match[0].replace(/\s+/g, '');
  return /^\+?[0-9]{7,15}$/.test(phone) ? phone : null;
};

// Serializa la ejecución del flujo por contacto: si llegan varios mensajes
// seguidos, cada ejecución espera a que termine la anterior para que los
// nodos (texto, media, botones) se envíen en orden y no se interpiren.
const executionLocks = new Map<string, Promise<void>>();

function withExecutionLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = executionLocks.get(key) ?? Promise.resolve();
  const current = prev.then(task, task);
  const stored = current.then(() => undefined, () => undefined);
  executionLocks.set(key, stored);
  void stored.finally(() => {
    if (executionLocks.get(key) === stored) executionLocks.delete(key);
  });
  return current;
}

export async function handleIncomingMessage(
  message: any,
  senderPhone: string,
  organizationConfig: { phoneNumberId?: string; accessToken?: string, organizationId?: string, conversationId?: string, contactId?: string, whatsappConnectionId?: string, senderJid?: string },
  waService: any, // Pass the service instance (Cloud or QR)
  preloadedFlow?: any // Pass a specific flow if one is already resolved
) {
  const lockKey = organizationConfig.contactId
    || `${organizationConfig.organizationId || 'org'}:${senderPhone}`;
  return withExecutionLock(lockKey, () =>
    handleIncomingMessageInternal(message, senderPhone, organizationConfig, waService, preloadedFlow)
  );
}

async function handleIncomingMessageInternal(
  message: any,
  senderPhone: string,
  organizationConfig: { phoneNumberId?: string; accessToken?: string, organizationId?: string, conversationId?: string, contactId?: string, whatsappConnectionId?: string, senderJid?: string },
  waService: any, // Pass the service instance (Cloud or QR)
  preloadedFlow?: any // Pass a specific flow if one is already resolved
) {

  const historyCutoff = new Date().toISOString();
  let conversationHistory: Promise<ConversationTurn[]> | undefined;
  const getHistory = () => conversationHistory ??= loadConversationHistory({
    ...organizationConfig,
    currentMessageId: message?.id || message?.key?.id,
    currentText: String(message?.text?.body || message?.text || message?.content || ''),
    before: historyCutoff,
  });

  // Fetch contact to get stored JID if available
  const { data: contactData } = await supabase
    .from('contacts')
    .select('*, custom_attributes')
    .eq('id', organizationConfig.contactId)
    .single();

  const contactJid = organizationConfig.senderJid || (contactData as any)?.custom_attributes?.whatsapp_jid;

  // Flujo activo en esta ejecución: etiqueta los mensajes salientes con flow_id
  // para medir el consumo del bot por flujo en /api/billing/usage.
  let activeFlowId: string | null = null;

  const saveOutgoingMessage = async (type: string, content: any, waResponse: any) => {
    if (organizationConfig.conversationId && organizationConfig.contactId) {
      const { data: savedMessage, error } = await insertMessage({
        organization_id: organizationConfig.organizationId,
        conversation_id: organizationConfig.conversationId,
        contact_id: organizationConfig.contactId,
        direction: 'outbound',
        type: type,
        sender_type: 'bot',
        flow_id: activeFlowId,
        content: typeof content === 'string' ? content : JSON.stringify(content),
        status: 'sent',
        whatsapp_message_id: waResponse?.key?.id || waResponse?.messages?.[0]?.id || waResponse?.id
      });
      if (error) console.error('[Flow Engine] Error saving outbound message:', error);

      await supabase
        .from('conversations')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', organizationConfig.conversationId);
      if (!error && organizationConfig.organizationId) {
        publishMessageChange({
          organizationId: organizationConfig.organizationId,
          conversationId: organizationConfig.conversationId,
          messageId: savedMessage?.id,
        });
      }
    }
  };

  // Limpia el bot_state de confirmación cuando el usuario responde por botón
// (nativo/número) al nodo confirmation. Evita que el siguiente texto libre se
// siga interpretando como respuesta sí/no de una confirmación ya completada.
const clearConfirmationState = async () => {
  const state = (contactData as any)?.bot_state || '';
  if (state.startsWith('confirmation_')) {
    await supabase
      .from('contacts')
      .update({ bot_state: null })
      .eq('id', organizationConfig.contactId);
  }
};

// Persiste en el contacto el resultado de la última ejecución del flujo
// ('waiting' | 'completed' | 'handoff') para que el inbox pueda mostrar si el
// bot completó la atención, sigue esperando respuesta o derivó a un humano.
const setBotStatus = async (status: 'waiting' | 'completed' | 'handoff') => {
  try {
    const { data } = await supabase
      .from('contacts')
      .select('custom_attributes')
      .eq('id', organizationConfig.contactId)
      .single();
    const attrs = (data as any)?.custom_attributes || {};
    await supabase
      .from('contacts')
      .update({
        custom_attributes: { ...attrs, bot_status: status, bot_status_at: new Date().toISOString() }
      })
      .eq('id', organizationConfig.contactId);
  } catch (err) {
    console.error('[Flow Engine] Error persisting bot_status:', err);
  }
};

// Registra una alerta en tiempo real para los agentes humanos cuando un usuario
// cambia de ruta o alcanza un nodo configurado con notificación.
const notifyHumanAgent = async (routeName: string, alertMessage: string, nodeId: string) => {
  try {
    const { data: latestContact } = await supabase
      .from('contacts')
      .select('profile_name, phone_number, custom_attributes')
      .eq('id', organizationConfig.contactId)
      .single();

    const attrs = (latestContact as any)?.custom_attributes || {};
    const contactName = (latestContact as any)?.profile_name || senderPhone || 'Cliente';
    const contactPhone = (latestContact as any)?.phone_number || senderPhone || '';

    const interpolatedMessage = (alertMessage || 'El cliente ha ingresado a esta ruta.')
      .replace(/\{\{nombre\}\}/gi, contactName)
      .replace(/\{\{telefono\}\}/gi, contactPhone)
      .replace(/\{\{(\w+)\}\}/g, (_match, key) => {
        if (attrs[key] !== undefined && attrs[key] !== null) return String(attrs[key]);
        return `{{${key}}}`;
      });

    await supabase
      .from('contacts')
      .update({
        custom_attributes: {
          ...attrs,
          agent_alert: {
            id: `${Date.now()}_${nodeId}`,
            routeName: routeName || 'Cambio de ruta',
            message: interpolatedMessage,
            nodeId,
            createdAt: new Date().toISOString(),
            dismissed: false,
          },
        },
      })
      .eq('id', organizationConfig.contactId);

    console.log(`[Flow Engine] Human agent notified for route "${routeName}" (contact ${organizationConfig.contactId})`);
  } catch (err) {
    console.error('[Flow Engine] Error notifying human agent:', err);
  }
};

// --- Historial de nodos para soportar "Volver" ---
  // Se mantiene una pila de nodos de espera (menús/inputs) por contacto en
  // custom_attributes.flow_history. "Volver" hace pop y re-ejecuta el anterior.
  const getFlowHistory = async (): Promise<string[]> => {
    const { data } = await supabase
      .from('contacts')
      .select('custom_attributes')
      .eq('id', organizationConfig.contactId)
      .single();
    const attrs = (data as any)?.custom_attributes || {};
    return Array.isArray(attrs.flow_history) ? attrs.flow_history : [];
  };

  const setFlowHistory = async (history: string[]) => {
    const { data } = await supabase
      .from('contacts')
      .select('custom_attributes')
      .eq('id', organizationConfig.contactId)
      .single();
    const attrs = (data as any)?.custom_attributes || {};
    await supabase
      .from('contacts')
      .update({ custom_attributes: { ...attrs, flow_history: history } })
      .eq('id', organizationConfig.contactId);
  };

  const pushFlowHistory = async (nodeId: string | null, knownHistory?: string[]) => {
    if (!nodeId) return;
    const history = knownHistory || await getFlowHistory();
    if (history[history.length - 1] !== nodeId) {
      history.push(nodeId);
      await setFlowHistory(history);
    }
  };

  // Ejecuta el "volver": saca el nodo actual de la pila y re-ejecuta el
  // anterior (o el menú principal si la pila queda vacía).
  const goBack = async (flow: any, knownHistory?: string[]) => {
    const history = knownHistory || await getFlowHistory();
    let targetNodeId: string | null = null;

    if (history.length > 1) {
      history.pop(); // saca el nodo actual
      targetNodeId = history[history.length - 1] || null; // el anterior
    } else {
      history.pop();
      targetNodeId = null;
    }
    await setFlowHistory(history);

    // Si se estaba esperando una confirmación, salir de ese estado para que el
    // nodo al que se retrocede vuelva a manejar el mensaje normalmente.
    await clearConfirmationState();

    if (targetNodeId) {
      await executeNode(flow, targetNodeId);
    } else {
      // Sin más historial: volver al menú principal (trigger)
      const triggerNode = (flow.nodes || []).find((n: any) => n.type === 'trigger') || (flow.nodes && flow.nodes[0]);
      if (triggerNode) await executeNode(flow, triggerNode.id);
    }
  };

  // "Volver al inicio" (btn_home): reinicia el flujo por completo — limpia el
  // historial de "Volver" y estados pendientes, y re-ejecuta el nodo trigger
  // (menú principal) sin importar en qué punto esté el contacto.
  const goHome = async (flow: any) => {
    if ((contactData as any)?.custom_attributes) delete (contactData as any).custom_attributes.ai_session;
    await setFlowHistory([]);
    await clearConfirmationState();
    const triggerNode = (flow.nodes || []).find((n: any) => n.type === 'trigger') || (flow.nodes && flow.nodes[0]);
    if (triggerNode) await executeNode(flow, triggerNode.id);
  };

  // Track flow execution start
  const trackFlowExecution = async (flowId: string, triggerWord?: string) => {
    try {
      const { error } = await supabase.from('flow_executions').insert({
        organization_id: organizationConfig.organizationId,
        flow_id: flowId,
        contact_id: organizationConfig.contactId,
        conversation_id: organizationConfig.conversationId,
        trigger_word: triggerWord,
        status: 'started'
      });
      
      if (error) {
        console.error('[Flow Engine] Error tracking flow execution:', error);
      }
    } catch (error) {
      console.error('[Flow Engine] Exception tracking flow execution:', error);
    }
  };

  // Update flow execution status
  const updateFlowExecution = async (flowId: string, status: 'completed' | 'failed' | 'abandoned') => {
    try {
      const { error } = await supabase
        .from('flow_executions')
        .update({ 
          status,
          completed_at: status === 'completed' ? new Date().toISOString() : null
        })
        .eq('organization_id', organizationConfig.organizationId)
        .eq('flow_id', flowId)
        .eq('contact_id', organizationConfig.contactId)
        .eq('status', 'started')
        .is('completed_at', null)
        .order('executed_at', { ascending: false })
        .limit(1);
      
      if (error) {
        console.error('[Flow Engine] Error updating flow execution:', error);
      }
    } catch (error) {
      console.error('[Flow Engine] Exception updating flow execution:', error);
    }
  };

  const executeNode = async (flow: any, nodeId: string) => {
    let currentNodeId: string | null = nodeId;
    let ragEntryNode: any = null;
    let currentRag: { context: string; sources: unknown[]; query: string; failed?: boolean } | undefined;
    // El contexto recuperado pertenece exclusivamente a esta ejecución.
    const initialAttrs = { ...((contactData as any)?.custom_attributes || {}) };
    delete initialAttrs.rag_context;
    delete initialAttrs.rag_sources;
    delete initialAttrs.rag_query;
    (contactData as any).custom_attributes = initialAttrs;
    let flowOutcome: 'waiting' | 'completed' | 'handoff' | null = null;

    while (currentNodeId) {
      console.log(`[Flow Engine] Executing node ID: ${currentNodeId}`);
      
      if (!flow.nodes || !Array.isArray(flow.nodes)) {
        console.error('[Flow Engine] Flow nodes missing or not an array!');
        break;
      }

      const node = flow.nodes.find((n: any) => n.id === currentNodeId);
      if (!node) {
        console.log(`[Flow Engine] Node ${currentNodeId} not found in flow definition!`);
        break;
      }
      console.log(`[Flow Engine] Node type: ${node.type}`);

      // Notificar a un agente humano si el nodo tiene activada la alerta de ruta
      if (node.type !== 'notify_agent' && node.type !== 'handoff' && node.data?.notifyAgent) {
        await notifyHumanAgent(
          node.data?.notifyRouteName || node.data?.label || node.type,
          node.data?.notifyMessage || 'El cliente ingresó a esta ruta del bot.',
          currentNodeId
        );
      }
      
      // Check for conversion node / potential lead
      if (node.data?.isConversionNode) {
        console.log(`[Flow Engine] Conversion node hit! Marking contact ${organizationConfig.contactId} as potential lead.`);
        try {
          const currentAttributes = (contactData as any)?.custom_attributes || {};
          await supabase
            .from('contacts')
            .update({ 
               custom_attributes: { ...currentAttributes, is_potential_lead: true },
               // We could also add a dedicated column if it existed, but custom_attributes is safe
            })
            .eq('id', organizationConfig.contactId);
        } catch (error) {
          console.error('[Flow Engine] Error marking potential lead:', error);
        }
      }

      if (node.type === 'trigger') {
        console.log(`[Flow Engine] Trigger node detected. Proceeding to connected block.`);
        // Al llegar al menú principal se reinicia el historial de "volver".
        try { await setFlowHistory([]); } catch (e) {}
      } else if (node.type === 'text') {
        try {
          console.log(`[Flow Engine] Sending text message: "${node.data?.text}" to ${senderPhone} (JID: ${contactJid || 'using phone'})`);
          const res = await waService.sendTextMessage(senderPhone, node.data?.text || '', { jid: contactJid });
          console.log(`[Flow Engine] Text message sent successfully. Response:`, res?.key ? 'OK' : 'Unknown');
          await saveOutgoingMessage('text', node.data?.text, res);
        } catch (error) {
          console.error(`[Flow Engine] ERROR sending text message:`, error);
        }
      } else if (node.type === 'interactive') {
        const history = await getFlowHistory();
        try {
          console.log(`[Flow Engine] Sending interactive message to ${senderPhone}`);
          const res = await waService.sendButtonMessage(
            senderPhone,
            node.data?.bodyText || '',
            node.data?.buttons || [],
            {
              jid: contactJid,
              showBackButton: history.length > 0 && node.data?.showBackButton !== false,
              backButtonLabel: 'Volver',
              showHomeButton: history.length > 0 && node.data?.showHomeButton !== false,
              homeButtonLabel: 'Volver al inicio',
            }
          );
          console.log(`[Flow Engine] Interactive message sent. Button mapping:`, res.buttonMapping);
          
          await saveOutgoingMessage('text', { 
            buttonMapping: res?.buttonMapping,
            bodyText: node.data?.bodyText,
            isNumericButtons: !!res?.isNumericButtons,
            buttons: (node.data?.buttons || []).map((b: any, i: number) => ({
              id: b.id || `btn_${i}`,
              text: b.text || b.title || `Opción ${i + 1}`,
            })),
          }, res);
          console.log(`[Flow Engine] Interactive message database save completed.`);
        } catch (error) {
          console.error(`[Flow Engine] ERROR sending or saving interactive message:`, error);
        }
        await pushFlowHistory(currentNodeId, history);
        flowOutcome = 'waiting';
        break; // Wait for user button click
      } else if (node.type === 'confirmation') {
        // Nodo de confirmación Sí/No. Reutiliza el sistema interactivo (botones
        // quick-reply) para que el botón "Volver", la respuesta por número en QR
        // y los botones nativos de Cloud API resuelvan los edges con los handles
        // confirm_yes / confirm_no. Adicionalmente responde a texto libre "sí"/"no"
        // vía el bot_state confirmation_<nodeId> (ver manejo de texto más abajo).
        const history = await getFlowHistory();
        const yesLabel = node.data?.yesLabel || '✅ Sí';
        const noLabel = node.data?.noLabel || '❌ No';
        const confirmationButtons = [
          { id: 'confirm_yes', title: yesLabel, text: yesLabel },
          { id: 'confirm_no', title: noLabel, text: noLabel },
        ];

        await supabase
          .from('contacts')
          .update({ bot_state: `confirmation_${currentNodeId}` })
          .eq('id', organizationConfig.contactId)
          .eq('organization_id', organizationConfig.organizationId);

        try {
          console.log(`[Flow Engine] Sending confirmation message to ${senderPhone}`);
          const question = node.data?.bodyText || node.data?.question || '¿Confirmas esta acción?';
          const res = await waService.sendButtonMessage(
            senderPhone,
            question,
            confirmationButtons,
            {
              jid: contactJid,
              showBackButton: history.length > 0 && node.data?.showBackButton !== false,
              backButtonLabel: 'Volver',
              showHomeButton: history.length > 0 && node.data?.showHomeButton !== false,
              homeButtonLabel: 'Volver al inicio',
            }
          );
          console.log(`[Flow Engine] Confirmation message sent. Button mapping:`, res.buttonMapping);

          await saveOutgoingMessage('text', {
            buttonMapping: res?.buttonMapping,
            bodyText: question,
            isNumericButtons: !!res?.isNumericButtons,
            buttons: confirmationButtons.map((b) => ({ id: b.id, text: b.title })),
          }, res);
          console.log(`[Flow Engine] Confirmation message database save completed.`);
        } catch (error) {
          console.error(`[Flow Engine] ERROR sending or saving confirmation message:`, error);
        }
        await pushFlowHistory(currentNodeId, history);
        flowOutcome = 'waiting';
        break; // Wait for Sí/No reply
      } else if (node.type === 'media') {
        const url = node.data?.mediaUrl;
        const caption = node.data?.caption;
        const type = node.data?.mediaType || 'image';
        
        if (url) {
          // Resuelve enlaces externos (Google Drive, etc.) a una URL pública
          // directa re-hospedada en chat-media para que Cloud API y Baileys
          // puedan descargar el adjunto.
          const sendUrl = await resolveFlowMediaUrl(url, organizationConfig.organizationId);
          console.log(`[Flow Engine] Sending media (${type}): ${sendUrl}`);
          try {
            const res = await waService.sendMediaMessage(senderPhone, sendUrl, {
              jid: contactJid,
              caption: caption,
              type: type,
              fileName: node.data?.fileName,
              viewOnce: !!node.data?.isViewOnce,
              // Cloud API: subir el adjunto como media_id en vez de link para
              // que Meta no lo descargue de forma asíncrona y llegue después
              // que los mensajes siguientes del flujo.
              preferUpload: true,
            });
            await saveOutgoingMessage('media', { url: sendUrl, caption, type, fileName: node.data?.fileName, viewOnce: !!node.data?.isViewOnce }, res);
          } catch (mediaError: any) {
            // Un adjunto que falla no debe tumbar el resto del flujo.
            const metaErr = mediaError?.response?.data?.error;
            console.error(`[Flow Engine] ERROR sending media (${type}):`, metaErr ? JSON.stringify(metaErr) : (mediaError?.message || mediaError));
          }
        }
      } else if (node.type === 'capture' || node.type === 'capture_phone') {
        const question = node.data?.question || (node.type === 'capture_phone' ? 'Por favor, ingresa tu número de celular:' : '?');
        const res = await waService.sendTextMessage(senderPhone, question, { jid: contactJid });
        await saveOutgoingMessage('text', question, res);
        await supabase
          .from('contacts')
          .update({ bot_state: `capture_${currentNodeId}` })
          .eq('id', organizationConfig.contactId)
          .eq('organization_id', organizationConfig.organizationId);
        flowOutcome = 'waiting';
        break; // Wait for user text input
      } else if (node.type === 'webhook') {
        try {
          await axios({
            method: node.data?.method || 'POST',
            url: node.data?.url,
            data: {
              contactPhone: senderPhone,
              contactId: organizationConfig.contactId
            }
          });
        } catch (error) {
          console.error('Webhook node failed:', error);
        }
      } else if (node.type === 'notify_agent') {
        await notifyHumanAgent(
          node.data?.routeName || 'Cambio de ruta',
          node.data?.alertMessage || node.data?.message || 'El cliente ingresó a esta ruta del bot.',
          currentNodeId
        );
        if (node.data?.pauseBot) {
          await supabase
            .from('contacts')
            .update({
              bot_state: 'handoff',
              custom_attributes: {
                ...((contactData as any)?.custom_attributes || {}),
                handoff_alert: { at: new Date().toISOString() }
              }
            })
            .eq('id', organizationConfig.contactId)
            .eq('organization_id', organizationConfig.organizationId);
          flowOutcome = 'handoff';
          break; // Pause bot if requested
        }
      } else if (node.type === 'handoff') {
        // Enviar mensaje de despedida/transferencia configurado en el nodo.
        const handoffMsg = node.data?.message || 'Te conecto con un asesor humano, en un momento te atiende.';
        try {
          const res = await waService.sendTextMessage(senderPhone, handoffMsg, { jid: contactJid });
          await saveOutgoingMessage('text', handoffMsg, res);
        } catch (error) {
          console.error(`[Flow Engine] ERROR sending handoff message:`, error);
        }
        await supabase
          .from('contacts')
          .update({
            bot_state: 'handoff',
            custom_attributes: {
              ...((contactData as any)?.custom_attributes || {}),
              handoff_alert: { at: new Date().toISOString() }
            }
          })
          .eq('id', organizationConfig.contactId)
          .eq('organization_id', organizationConfig.organizationId);
        flowOutcome = 'handoff';
        break; // Pause bot
      } else if (node.type === 'delay') {
        const waitTime = (node.data?.delaySeconds || 3) * 1000;
        await new Promise(resolve => setTimeout(resolve, waitTime));
      } else if (node.type === 'llm') {
        // Nodo IA: genera una respuesta con el proveedor configurado en
        // ai_provider_configs (OpenAI, Anthropic, DeepSeek, Gemini, etc.).
        // Interpola {{message}}, {{nombre}}, {{telefono}} y cualquier variable
        // capturada. Si un nodo knowledge_retrieval previo guardó rag_context,
        // se inyecta automáticamente como contexto de la base de conocimiento.
        const orgId = organizationConfig.organizationId;
        const wantedProvider = node.data?.provider;
        let llmCfg: any = null;
        try {
          if (orgId) llmCfg = await getConversationProvider(orgId, wantedProvider);
        } catch (error) { console.error('[Flow Engine] Provider configuration failed:', error); }

        const sendFallback = async () => {
          await supabase.from('contacts').update({ bot_state: 'handoff' })
            .eq('id', organizationConfig.contactId).eq('organization_id', orgId);
          flowOutcome = 'handoff';
          const fallbackMsg = node.data?.fallbackMessage
            || 'Un momento, ya te atiende un asesor. 🙏';
          try {
            const res = await waService.sendTextMessage(senderPhone, fallbackMsg, { jid: contactJid });
            await saveOutgoingMessage('text', fallbackMsg, res);
          } catch (fbErr) {
            console.error('[Flow Engine] ERROR sending LLM fallback:', fbErr);
          }
        };

        if (!llmCfg) {
          console.warn(`[Flow Engine] Nodo LLM sin proveedor configurado (provider=${wantedProvider}, org=${orgId}). Enviando mensaje de respaldo.`);
          await sendFallback();
        } else {
          try {
            const attrs = (contactData as any)?.custom_attributes || {};
            const incomingText = message?.text?.body || message?.text || message?.content || '';
            const vars: Record<string, string> = {
              ...Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, String(v ?? '')])),
              message: String(incomingText),
              user_input: String(incomingText),
              nombre: (contactData as any)?.profile_name || senderPhone || '',
              telefono: (contactData as any)?.phone_number || senderPhone || '',
            };
            const interpolate = (tpl: string) =>
              (tpl || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => vars[k] ?? m);

            let systemPrompt = interpolate(node.data?.systemPrompt || 'Eres un asistente útil.');
            let userPrompt = interpolate(node.data?.userPrompt || '{{message}}');

            // Contexto de la base de conocimiento (nodo knowledge_retrieval previo)
            const ragContext = currentRag?.context;
            if (ragContext && !userPrompt.includes(ragContext) && !systemPrompt.includes(ragContext)) {
              userPrompt += `\n\nContexto de la base de conocimiento:\n${ragContext}`;
            }

            const history = await getHistory();
            systemPrompt += '\n\n' + CONVERSATION_INSTRUCTIONS;
            if (currentRag) {
              systemPrompt += '\n\n' + RAG_INSTRUCTIONS;
              userPrompt += '\n\nConsulta interpretada para la búsqueda: ' + currentRag.query;
            }
            if (node.data?.autoHandoff) systemPrompt += '\n' + RAG_HANDOFF_INSTRUCTIONS;
            if (currentRag?.failed) throw new Error('La recuperación de conocimiento falló');

            const provider = createProviderInstance(llmCfg.provider, {
              provider: llmCfg.provider,
              apiKey: llmCfg.api_key,
              defaultModel: llmCfg.default_model,
              baseUrl: llmCfg.base_url || undefined,
              maxRetries: 2,
              timeout: 30000,
            });

            const llmResponse = currentRag && currentRag.sources.length === 0
              ? { content: node.data?.autoHandoff ? 'DERIVAR' : RAG_NO_ANSWER }
              : await provider.generateCompletion({
              provider: llmCfg.provider,
              model: node.data?.model || llmCfg.default_model,
              messages: [
                { role: 'system', content: systemPrompt },
                ...history,
                { role: 'user', content: userPrompt },
              ],
              temperature: node.data?.temperature ?? 0.7,
              maxTokens: node.data?.maxTokens || 800,
            });

            const reply = (llmResponse.content || '').trim();

            if (!reply) {
              console.warn('[Flow Engine] LLM devolvió respuesta vacía. Enviando respaldo.');
              await sendFallback();
            } else if (node.data?.autoHandoff && /^DERIVAR\b/i.test(reply)) {
              const handoffMsg = node.data?.handoffMessage
                || 'No tengo suficiente información para ayudarte con eso. Te comunico con un asesor. 🙋';
              try {
                const res = await waService.sendTextMessage(senderPhone, handoffMsg, { jid: contactJid });
                await saveOutgoingMessage('text', handoffMsg, res);
              } catch (hErr) {
                console.error('[Flow Engine] ERROR sending LLM handoff message:', hErr);
              }
              await supabase
                .from('contacts')
                .update({
                  bot_state: 'handoff',
                  custom_attributes: { ...attrs, handoff_alert: { at: new Date().toISOString(), reason: 'llm_low_confidence' } },
                })
                .eq('id', organizationConfig.contactId)
                .eq('organization_id', organizationConfig.organizationId);
              flowOutcome = 'handoff';
              break;
            } else {
              // Guardar la respuesta de la IA como variable para nodos posteriores
              const queryVariable = ragEntryNode?.data?.queryTemplate?.match(/^\{\{\s*(\w+)\s*\}\}$/)?.[1];
              const newAttrs = { ...attrs, ai_response: reply,
                ...(ragEntryNode ? { ai_session: {
                  flowId: flow.id, conversationId: organizationConfig.conversationId,
                  entryNodeId: ragEntryNode.id,
                  queryVariable: queryVariable && !['message', 'user_input'].includes(queryVariable) ? queryVariable : null,
                } } : {}),
              };
              await supabase
                .from('contacts')
                .update({ custom_attributes: newAttrs })
                .eq('id', organizationConfig.contactId)
                .eq('organization_id', organizationConfig.organizationId);
              (contactData as any).custom_attributes = newAttrs;

              try {
                const res = await waService.sendTextMessage(senderPhone, reply, { jid: contactJid });
                await saveOutgoingMessage('text', reply, res);
              } catch (sendErr) {
                console.error('[Flow Engine] ERROR sending LLM reply:', sendErr);
              }
            }
          } catch (llmErr: any) {
            console.error(`[Flow Engine] ERROR en nodo LLM (provider=${llmCfg.provider}):`, llmErr?.message || llmErr);
            await sendFallback();
          }
        }
        if (flowOutcome === 'handoff') break;
      } else if (node.type === 'knowledge_retrieval') {
        currentRag = { context: '', sources: [], query: '', failed: true };
        try {
          // Query: si el nodo define queryTemplate se interpola; si no, se usa
          // el texto del mensaje entrante.
          const attrsForQuery = (contactData as any)?.custom_attributes || {};
          const queryVars: Record<string, string> = {
            ...Object.fromEntries(Object.entries(attrsForQuery).map(([k, v]) => [k, String(v ?? '')])),
            message: String(message?.text?.body || message?.text || message?.content || ''),
            user_input: String(message?.text?.body || message?.text || message?.content || ''),
            nombre: (contactData as any)?.profile_name || senderPhone || '',
            telefono: (contactData as any)?.phone_number || senderPhone || '',
          };
          let query = node.data?.queryTemplate
            ? String(node.data.queryTemplate).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => queryVars[k] ?? m)
            : String(message?.text?.body || message?.text || message?.content || '');
          const history = await getHistory();
          if (history.length) {
            // Match the provider/model of the next LLM in the sequential flow.
            let nextId: string | undefined = node.id;
            let llmNode: any;
            const visited = new Set<string>();
            while (nextId && !visited.has(nextId)) {
              visited.add(nextId);
              nextId = (flow.edges || []).find((edge: any) => edge.source === nextId)?.target;
              const next = (flow.nodes || []).find((candidate: any) => candidate.id === nextId);
              if (next?.type === 'llm') { llmNode = next; break; }
              if (!next || ['interactive', 'capture', 'handoff'].includes(next.type)) break;
            }
            if (llmNode && organizationConfig.organizationId) {
              const config = await getConversationProvider(organizationConfig.organizationId, llmNode.data?.provider);
              query = await contextualizeKnowledgeQuery(query, history, config, llmNode.data?.model);
            }
          }
          console.log('[Flow Engine] Retrieving knowledge with conversation context');
          const ragResult = await executeRAGNode(
            node.data || {},
            {
              query: query,
              organizationId: organizationConfig.organizationId,
              whatsappConnectionId: organizationConfig.whatsappConnectionId,
              conversationId: organizationConfig.conversationId,
            }
          );
          
          console.log(`[Flow Engine] RAG retrieved ${ragResult.sources.length} sources`);
          
          // Store RAG result in contact metadata for use in subsequent nodes
          const currentAttributes = (contactData as any)?.custom_attributes || {};
          currentRag = ragResult;
          ragEntryNode = node;
          const ragAttributes = {
            ...currentAttributes,
            rag_context: ragResult.context,
            rag_sources: ragResult.sources,
            rag_query: ragResult.query,
          };
          (contactData as any).custom_attributes = ragAttributes;

          console.log(`[Flow Engine] RAG context stored in contact metadata`);
        } catch (error) {
          console.error('[Flow Engine] RAG node failed:', error);
        }
      }

      // Find next node
      const nextEdge = (flow.edges || []).find((e: any) => e.source === currentNodeId);
      if (nextEdge && nextEdge.target && !['interactive', 'capture', 'handoff'].includes(node.type)) {
        console.log(`[Flow Engine] Moving to next node via edge: ${nextEdge.id} -> ${nextEdge.target}`);
        currentNodeId = nextEdge.target;
      } else {
        console.log(`[Flow Engine] Flow execution stopped at node ${currentNodeId} (No valid next edge found or waiting for user input).`);
        currentNodeId = null;
        flowOutcome = 'completed';
      }
    }

    if (flowOutcome) {
      await setBotStatus(flowOutcome);
    }
  };

  // Estrategia de coincidencia de un flujo ('strict' | 'flexible' | 'always').
  const flowStrategy = (f: any): string => {
    const tNode = (f.nodes || []).find((n: any) => n.type === 'trigger') || (f.nodes && f.nodes[0]);
    return f.matching_strategy || f.matchingStrategy || tNode?.data?.matchingStrategy || 'flexible';
  };

  // Resuelve el flow activo paralelizando las consultas de flujo.
  // Order: asignación por conexión (si el flujo está activo) → flujo activo cuyo trigger coincida → flujo "always" → flujo activo por defecto.
  const resolveFlow = async (incomingTextLower?: string): Promise<any> => {
    if (preloadedFlow) {
      return preloadedFlow;
    }

    if (organizationConfig.whatsappConnectionId) {
      const { data: assignments } = await supabase
        .from('flow_assignments')
        .select(`flows!inner(*)`)
        .eq('whatsapp_connection_id', organizationConfig.whatsappConnectionId)
        .eq('is_active', true);
      if (assignments && assignments.length > 0) {
        const assignedFlow = assignments[0].flows as any;
        if (assignedFlow && (assignedFlow.is_active || assignedFlow.status === 'active')) {
          console.log(`[Bot Engine] Specific flow assignment found: ${assignedFlow.name}`);
          return assignedFlow;
        }
        console.log(`[Bot Engine] Assigned flow "${assignedFlow?.name}" is inactive. Falling back to active organization flows.`);
      }
    }

    // Consultar todos los flujos activos de la organización (is_active=true o status='active')
    const { data: activeFlows } = await supabase
      .from('flows')
      .select('*')
      .eq('organization_id', organizationConfig.organizationId)
      .or('is_active.eq.true,status.eq.active')
      .order('is_default', { ascending: false })
      .order('updated_at', { ascending: false });

    if (!activeFlows || activeFlows.length === 0) {
      return null;
    }

    // Si hay texto entrante y múltiples flujos activos, priorizar el flujo cuyo trigger coincida
    if (incomingTextLower && activeFlows.length > 1) {
      const matchingFlow = activeFlows.find((f: any) => {
        const tNode = (f.nodes || []).find((n: any) => n.type === 'trigger') || (f.nodes && f.nodes[0]);
        const kws: string[] = [
          ...(Array.isArray(f.triggers) ? f.triggers : []),
          ...(Array.isArray(tNode?.data?.keywords) ? tNode.data.keywords : []),
        ].filter(Boolean);
        const strat = flowStrategy(f);
        if (strat === 'always') return false; // los flujos "always" se evalúan después de los que tienen keywords
        return kws.some((kw) => {
          const kwLower = String(kw).toLowerCase().trim();
          if (!kwLower) return false;
          return strat === 'strict' ? incomingTextLower === kwLower : incomingTextLower.includes(kwLower);
        });
      });
      if (matchingFlow) {
        console.log(`[Bot Engine] Matched active organization flow by trigger: ${matchingFlow.name}`);
        return matchingFlow;
      }
    }

    // Si ningún keyword coincidió, preferir un flujo en modo "always"
    // (responde a cualquier mensaje) antes de caer al flujo por defecto.
    const alwaysFlow = activeFlows.find((f: any) => flowStrategy(f) === 'always');
    if (alwaysFlow) {
      console.log(`[Bot Engine] No keyword matched. Using always-on flow: ${alwaysFlow.name}`);
      return alwaysFlow;
    }

    const defaultFlow = activeFlows[0];
    console.log(`[Bot Engine] Using active organization flow: ${defaultFlow.name}`);
    return defaultFlow;
  };

  if (message.type === 'text') {
    const rawTextBody = typeof message?.text === 'string'
      ? message.text
      : (message?.text?.body ?? message?.content ?? '');

    if (!rawTextBody || !String(rawTextBody).trim()) {
      console.log(`[Bot Engine] Received text message with no body (maybe empty or unsupported type). Skipping bot processing.`);
      return;
    }

    const textBody = String(rawTextBody).trim();
    const textLower = textBody.toLowerCase();
    console.log(`[Bot Engine] Processing text message: "${textBody}" from ${senderPhone}`);

    // Reutiliza el contacto ya consultado al inicio (evita una query extra).
    const contact = contactData as any;

    // Get active flow
    const flow = await resolveFlow(textLower);

    if (!flow) {
      console.log(`[Bot Engine] No active flow found for sender ${senderPhone} (Connection: ${organizationConfig.whatsappConnectionId})`);
      return;
    } else {
      console.log(`[Bot Engine] Active flow for processing: ${flow.name} (ID: ${flow.id})`);
    }
    activeFlowId = flow?.id || null;

    // Configuración del trigger. Se calcula antes de revisar el estado del bot
    // porque también se usa para decidir si se puede reactivar tras un handoff.
    const triggerNode = (flow.nodes || []).find((n: any) => n.type === 'trigger') || (flow.nodes && flow.nodes[0]);
    const strategy = flow.matching_strategy || flow.matchingStrategy || triggerNode?.data?.matchingStrategy || 'flexible';
    const waitTimeMin = flow.reactivation_time ?? flow.reactivationTime ?? triggerNode?.data?.reactivationTime ?? 30;
    const mergedTriggers: string[] = Array.from(new Set([
      ...(Array.isArray(flow.triggers) ? flow.triggers : []),
      ...(Array.isArray(triggerNode?.data?.keywords) ? triggerNode.data.keywords : []),
    ].map((t: any) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean)));

    // ── AUTO-REACTIVACIÓN ────────────────────────────────────────────────────
    // Si la persona vuelve a escribir después de 24h sin interacción, se reinicia
    // el estado del bot (sale de handoff/captura y limpia el historial de "Volver")
    // para que el flujo arranque de nuevo desde el menú principal.
    // Si está en handoff y vuelve a escribir una palabra clave del flujo después
    // del tiempo de recarga configurado, el bot se reactiva automáticamente.
    const isHandoffState = contact?.bot_state === 'handoff';
    const isPausedState = isHandoffState || (contact?.bot_state && (contact.bot_state.startsWith('capture_') || contact.bot_state.startsWith('confirmation_')));
    const hasFlowHistory = Array.isArray(contact?.custom_attributes?.flow_history) && contact.custom_attributes.flow_history.length > 0;
    if (isPausedState || hasFlowHistory) {
      const { data: recentMsgs } = await supabase
        .from('messages')
        .select('created_at')
        .eq('conversation_id', organizationConfig.conversationId)
        .order('created_at', { ascending: false })
        .limit(2);
      // El mensaje actual ya quedó guardado antes de entrar al bot: la interacción
      // previa real es el elemento [1] de la lista descendente.
      const prevInteraction = recentMsgs && recentMsgs.length > 1
        ? new Date((recentMsgs as any)[1].created_at).getTime()
        : 0;
      const INACTIVITY_RESET_MS = 24 * 60 * 60 * 1000;
      const handoffWaitMs = Math.max(Number(waitTimeMin) || 30, 1) * 60 * 1000;
      const isTriggerMessage = strategy === 'always' || mergedTriggers.length === 0 || mergedTriggers.some((trigger) => {
        const triggerLower = trigger.toLowerCase().trim();
        if (!triggerLower) return false;
        return strategy === 'strict' ? textLower === triggerLower : textLower.includes(triggerLower);
      });
      const shouldReactivateHandoff = isHandoffState && isTriggerMessage && prevInteraction > 0 && Date.now() - prevInteraction >= handoffWaitMs;
      const shouldResetInactive = prevInteraction > 0 && Date.now() - prevInteraction >= INACTIVITY_RESET_MS;

      if (shouldResetInactive || shouldReactivateHandoff) {
        console.log(
          shouldReactivateHandoff
            ? `[Bot Engine] Handoff finalizado para ${senderPhone} tras ${waitTimeMin}m. Reactivando bot por palabra clave "${textBody}".`
            : `[Bot Engine] Contacto ${senderPhone} inactivo >24h. Reiniciando estado del bot (reactivación).`
        );
        const currentAttributes = contact.custom_attributes || {};
        await supabase
          .from('contacts')
          .update({
            bot_state: null,
            custom_attributes: { ...currentAttributes, flow_history: [], bot_status: null, ai_session: null }
          })
          .eq('id', organizationConfig.contactId);
        contact.bot_state = null;
        contact.custom_attributes = { ...currentAttributes, flow_history: [], bot_status: null };
      }
    }

    // Check if still in handoff
    if (contact?.bot_state === 'handoff') {
      console.log(`[Bot Engine] Contact ${senderPhone} is in handoff mode. Bot is paused for connection ${organizationConfig.whatsappConnectionId}.`);
      return; // Bot is silent, human agent is handling
    }

    // Check if waiting for capture input
    if (contact?.bot_state?.startsWith('capture_')) {
      const nodeId = contact.bot_state.replace('capture_', '');
      const node = flow.nodes.find((n: any) => n.id === nodeId);
      
      if (node) {
        console.log(`[Bot Engine] Capture mode active for node: ${nodeId}. Input: "${textBody}"`);
        
        // Validation logic
        const valType = node.data?.validationType || 'any';
        const variableName = node.data?.variableName || `var_${nodeId}`;
        const isPhoneField = isPhoneVariable(variableName);
        let isValid = true;
        let savedValue = textBody;

        if (valType === 'email') {
          isValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(textLower);
        } else if (valType === 'number') {
          isValid = !isNaN(Number(textBody));
        } else if (valType === 'phone' || isPhoneField) {
          const extracted = extractPhoneFromText(textBody);
          isValid = !!extracted;
          if (extracted) savedValue = extracted;
        }

        // Allow Skip logic
        const isSkip = node.data?.allowSkip && (textLower === 'saltar' || textLower === 'skip' || textLower === 'omitir');

        if (isValid || isSkip) {
          console.log(`[Bot Engine] Input valid or skipped. Saving variable: ${variableName}`);
          
          // Persistence: Save to custom_attributes
          const currentAttributes = contact.custom_attributes || {};
          
          if (!isSkip) {
            currentAttributes[variableName] = savedValue;
          }

          // Si la variable capturada es el teléfono, guardarlo también como el número
          // real del contacto (los contactos LID no traen número de WhatsApp).
          const updatePayload: any = {
            custom_attributes: currentAttributes,
            bot_state: null // Clear state
          };
          if (isPhoneField && !isSkip && isValid) {
            updatePayload.phone_number = savedValue;
          }

          await supabase
            .from('contacts')
            .update(updatePayload)
            .eq('id', organizationConfig.contactId)
            .eq('organization_id', organizationConfig.organizationId);

          contact.custom_attributes = currentAttributes;
          contact.bot_state = null;
          // Continue flow
          const nextEdge = flow.edges.find((e: any) => e.source === nodeId);
          if (nextEdge && nextEdge.target) {
            await executeNode(flow, nextEdge.target);
          }
          return;
        } else {
          // Send error message
          const errorMsg = node.data?.errorMessage || 'Ese dato no parece válido. Intenta de nuevo por favor:';
          const res = await waService.sendTextMessage(senderPhone, errorMsg, { jid: contactJid });
          await saveOutgoingMessage('text', errorMsg, res);
          return;
        }
      }
    }

    // ── CONFIRMACIÓN: responder por texto libre "sí"/"no" ───────────────────
    // Cuando el bot espera confirmación (bot_state confirmation_<nodeId>), se
    // acepta texto libre equivalente a sí/no (además del botón rápido). Si la
    // respuesta no es clara, se re-envía la pregunta para reintentar.
    if (contact?.bot_state?.startsWith('confirmation_')) {
      const nodeId = contact.bot_state.replace('confirmation_', '');
      const node = flow.nodes.find((n: any) => n.id === nodeId);

      if (node) {
        const trimmed = textBody.trim();
        const trimmedLower = trimmed.toLowerCase();
        const isYes = /^(s[ií]|yes|ok|okay|dale|acepto|confirmo|siempre)$/.test(trimmedLower) || trimmed === '1';
        const isNo = /^(no|nop|nope)$/.test(trimmedLower) || trimmed === '2';

        if (isYes || isNo) {
          console.log(`[Bot Engine] Confirmation "${isYes ? 'Sí' : 'No'}" received from ${senderPhone}`);
          await supabase
            .from('contacts')
            .update({ bot_state: null })
            .eq('id', organizationConfig.contactId);

          const sourceHandle = isYes ? 'confirm_yes' : 'confirm_no';
          const edge =
            flow.edges.find((e: any) => e.source === nodeId && e.sourceHandle === sourceHandle) ||
            flow.edges.find((e: any) => e.sourceHandle === sourceHandle && e.source === nodeId) ||
            flow.edges.find((e: any) => e.source === nodeId);

          if (edge && edge.target) {
            await executeNode(flow, edge.target);
          } else {
            console.log(`[Bot Engine] No edge found for confirmation handle: ${sourceHandle}`);
          }
          return;
        }

        // Re-intento: mensaje aclaratorio + reenvío de los botones Sí/No.
        const retryMsg = node.data?.retryMessage || 'Por favor responde Sí o No para continuar:';
        const retryRes = await waService.sendTextMessage(senderPhone, retryMsg, { jid: contactJid });
        await saveOutgoingMessage('text', retryMsg, retryRes);

        const yesLabel = node.data?.yesLabel || '✅ Sí';
        const noLabel = node.data?.noLabel || '❌ No';
        const confirmationButtons = [
          { id: 'confirm_yes', title: yesLabel, text: yesLabel },
          { id: 'confirm_no', title: noLabel, text: noLabel },
        ];
        const question = node.data?.bodyText || node.data?.question || '¿Confirmas esta acción?';
        try {
          const res = await waService.sendButtonMessage(senderPhone, question, confirmationButtons, { jid: contactJid });
          await saveOutgoingMessage('text', {
            buttonMapping: res?.buttonMapping,
            bodyText: question,
            isNumericButtons: !!res?.isNumericButtons,
            buttons: confirmationButtons.map((b) => ({ id: b.id, text: b.title })),
          }, res);
        } catch (error) {
          console.error(`[Flow Engine] ERROR re-sending confirmation message:`, error);
        }
        return;
      }
    }

    // PRIORITY 1: Handle Numeric Button replies (Interactive flow continuation)
    if (message.isNumericButtonResponse) {
      const buttonNumber = message.buttonNumber;
      console.log(`[Bot Engine] Processing numeric button response: ${buttonNumber}`);

      // Get the last outbound text messages to find the one with button mapping payload
      const { data: lastMessages } = await supabase
        .from('messages')
        .select('content')
        .eq('conversation_id', organizationConfig.conversationId)
        .eq('direction', 'outbound')
        .order('created_at', { ascending: false })
        .limit(10);

      let interactiveData = null;
      if (lastMessages) {
        for (const msg of lastMessages) {
          try {
            const parsed = JSON.parse(msg.content);
            if (parsed && parsed.buttonMapping) {
              interactiveData = parsed;
              break;
            }
          } catch (e) {}
        }
      }

      if (interactiveData) {
        try {
          console.log(`[Flow Engine] Found interactive data:`, interactiveData);
          
          if (interactiveData.buttonMapping && interactiveData.buttonMapping[buttonNumber]) {
            const buttonId = interactiveData.buttonMapping[buttonNumber];
            console.log(`[Flow Engine] Mapped numeric ${buttonNumber} to button ID: ${buttonId}`);

            // Opción "Volver": re-ejecuta el nodo anterior del historial.
            if (buttonId === 'btn_back') {
              console.log(`[Flow Engine] "Volver" detected, going back in history`);
              await goBack(flow);
              return;
            }

            // Opción "Volver al inicio": reinicia el flujo desde el trigger.
            if (buttonId === 'btn_home') {
              console.log(`[Flow Engine] "Volver al inicio" detected, restarting flow`);
              await goHome(flow);
              return;
            }

            if (flow && flow.edges) {
              // Si el botón seleccionado tiene notificación de agente configurada, disparar alerta
              const matchedBtn = (flow.nodes || [])
                .flatMap((n: any) => (n.type === 'interactive' && Array.isArray(n.data?.buttons)) ? n.data.buttons : [])
                .find((b: any) => b.id === buttonId);
              if (matchedBtn?.notifyAgent) {
                await notifyHumanAgent(
                  matchedBtn.text || matchedBtn.title || 'Opción seleccionada',
                  `El cliente eligió la opción "${matchedBtn.text || matchedBtn.title || buttonId}".`,
                  buttonId
                );
              }

              const edge = flow.edges.find((e: any) => e.sourceHandle === buttonId || e.source === buttonId);
              if (edge && edge.target) {
                console.log(`[Flow Engine] Found edge: ${edge.id}, moving to node: ${edge.target}`);
                await clearConfirmationState();
                await executeNode(flow, edge.target);
                // Mark as completed when flow finishes naturally (or update state)
                await updateFlowExecution(flow.id, 'completed');
                return;
              } else {
                console.log(`[Flow Engine] No edge found for button ID: ${buttonId}`);
              }
            }
          } else {
            console.log(`[Flow Engine] No button mapping found for number: ${buttonNumber}`);
            console.log(`[Flow Engine] Available mappings:`, interactiveData.buttonMapping);
          }
        } catch (parseError) {
          console.log(`[Flow Engine] Error processing button mapping:`, parseError);
        }
      } else {
        console.log(`[Flow Engine] No recent interactive message found for conversation ${organizationConfig.conversationId}`);
      }

      console.log(`[Flow Engine] Could not process numeric response as button, continuing to fallback`);
    }

    // Una conversación IA activa continúa en RAG, sin repetir la captura inicial.
    const aiSession = contact?.custom_attributes?.ai_session;
    if (aiSession?.flowId === flow.id && aiSession?.conversationId === organizationConfig.conversationId &&
        !contact?.bot_state && flow.nodes.some((n: any) => n.id === aiSession.entryNodeId && n.type === 'knowledge_retrieval')) {
      if (aiSession.queryVariable) {
        contact.custom_attributes[aiSession.queryVariable] = textBody;
      }
      await executeNode(flow, aiSession.entryNodeId);
      return;
    }

    // REACTIVATION TIMER CHECK (Applies only to new flow triggers)
    const { data: lastExec } = await supabase
      .from('flow_executions')
      .select('executed_at')
      .eq('contact_id', organizationConfig.contactId)
      .eq('conversation_id', organizationConfig.conversationId)
      .eq('flow_id', flow.id)
      .order('executed_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const conversationalAI = strategy === 'always' && flow.nodes.some((n: any) => n.type === 'llm');
    if (lastExec && !conversationalAI) {
      const lastExecTime = new Date(lastExec.executed_at).getTime();
      const now = new Date().getTime();
      const diffMin = (now - lastExecTime) / (1000 * 60);
      
      if (diffMin < waitTimeMin) {
        console.log(`[Bot Engine] Blocking reactivation for flow "${flow.name}". User ${senderPhone} last executed ${Math.round(diffMin)}m ago (Threshold: ${waitTimeMin}m)`);
        return; 
      }
    }

    // PRIORITY 2: Check if this is a trigger for starting the flow
    let matchedTrigger: string | null = null;

    if (strategy === 'always' || mergedTriggers.length === 0) {
      // Catch-all / modo "always": cualquier mensaje activa el flujo
      matchedTrigger = textBody;
    } else {
      matchedTrigger = mergedTriggers.find((trigger: string) => {
        if (!trigger) return false;
        const triggerLower = trigger.toLowerCase().trim();
        
        if (strategy === 'strict') {
          // Exact match (ignoring only outer spaces)
          return textLower === triggerLower;
        } else {
          // Flexible match (presence in text)
          return textLower.includes(triggerLower);
        }
      }) || null;
    }

    if (matchedTrigger) {
      console.log(`[Bot Engine] Trigger matched (${strategy}): "${matchedTrigger}"`);

      // ── COOLDOWN DE TRIGGER ────────────────────────────────────────────────
      // Si el contacto envía la misma palabra clave repetida dentro de la ventana
      // (p.ej. reenvía "info" o el mismo mensaje llega duplicado), no se re-dispara
      // el flujo de nuevo para evitar mensajes repetidos con todo el protocolo.
      const now = Date.now();
      if (!conversationalAI && isDuplicateTrigger(senderPhone, matchedTrigger.toLowerCase().trim(), now)) {
        console.log(`[Bot Engine] Duplicate trigger "${matchedTrigger}" from ${senderPhone} within cooldown. Skipping to avoid spam.`);
        return;
      }
      rememberTrigger(senderPhone, matchedTrigger.toLowerCase().trim(), now);

      await trackFlowExecution(flow.id, matchedTrigger);
      
      if (triggerNode) {
        await executeNode(flow, triggerNode.id);
        await updateFlowExecution(flow.id, 'completed');
        return;
      }
    }

    // PRIORITY 3: Fallback if no trigger matched and not a valid button response
    if (strategy === 'strict') {
      console.log('[Bot Engine] No trigger matched in Strict mode. Staying quiet.');
      return;
    }
    
    console.log('[Bot Engine] No trigger matched. Sending fallback message.');
    const fallbackText = 'No entendí ese comando. Intenta con otras palabras clave configuradas en tus Flujos.';
    const res = await waService.sendTextMessage(senderPhone, fallbackText, { jid: contactJid });
    await saveOutgoingMessage('text', fallbackText, res);
  }

  // Handle Interactive Button replies (native button_reply or list_reply)
  if (message.type === 'interactive') {
    const buttonId = message.interactive?.button_reply?.id ||
      message.interactive?.list_reply?.id ||
      message.interactive?.id;

    let flow = preloadedFlow;
    if (!flow) {
      flow = await resolveFlow();
    }
    activeFlowId = flow?.id || null;

    // Opción "Volver": re-ejecuta el nodo anterior del historial.
    if (buttonId === 'btn_back' && flow) {
      console.log(`[Flow Engine] "Volver" detected (interactive), going back in history`);
      await goBack(flow);
      return;
    }

    // Opción "Volver al inicio": reinicia el flujo desde el trigger.
    if (buttonId === 'btn_home' && flow) {
      console.log(`[Flow Engine] "Volver al inicio" detected (interactive), restarting flow`);
      await goHome(flow);
      return;
    }

    if (flow && flow.edges) {
      const edge = flow.edges.find((e: any) => e.sourceHandle === buttonId || e.source === buttonId);
      if (edge && edge.target) {
        await clearConfirmationState();
        await executeNode(flow, edge.target);
        // Mark as completed when flow finishes naturally
        await updateFlowExecution(flow.id, 'completed');
        return;
      }
    }

    const fallbackText = 'Opción no reconocida o flujo incompleto.';
    const res = await waService.sendTextMessage(senderPhone, fallbackText, { jid: contactJid });
    await saveOutgoingMessage('text', fallbackText, res);
  }
}
