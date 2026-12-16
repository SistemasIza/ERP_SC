-- Índices compuestos para las queries más frecuentes.
-- El free tier de Supabase tiene un presupuesto de Disk IO limitado; sin estos
-- índices cada request de la app (conversations, messages, reminders) hace
-- scans completos y agota el presupuesto.

-- Conversaciones: listado ordenado por última actividad (polling del inbox)
CREATE INDEX IF NOT EXISTS idx_conversations_org_lastmsg
  ON public.conversations(organization_id, last_message_at DESC NULLS LAST);

-- Mensajes: historial de una conversación ordenado por fecha
CREATE INDEX IF NOT EXISTS idx_messages_org_conv_created
  ON public.messages(organization_id, conversation_id, created_at DESC);

-- Mensajes: consultas por dirección dentro de una ventana de tiempo
-- (enriquecimiento de entrega de recordatorios, no-leídos, etc.)
CREATE INDEX IF NOT EXISTS idx_messages_org_direction_created
  ON public.messages(organization_id, direction, created_at DESC);

-- Contactos de recordatorios: conteos y filtrado por estado por recordatorio
CREATE INDEX IF NOT EXISTS idx_reminder_contacts_reminder_status
  ON public.reminder_contacts(reminder_id, status);

-- Webhooks de estado: lookup por whatsapp_message_id (wamid)
CREATE INDEX IF NOT EXISTS idx_messages_whatsapp_msg_id
  ON public.messages(whatsapp_message_id)
  WHERE whatsapp_message_id IS NOT NULL;

-- Contactos de campañas: filtrado por campaña + estado
CREATE INDEX IF NOT EXISTS idx_campaign_contacts_campaign_status
  ON public.campaign_contacts(campaign_id, status);
