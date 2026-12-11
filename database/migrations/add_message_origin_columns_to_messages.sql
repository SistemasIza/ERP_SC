-- =============================================================================
-- MIGRACIÓN: origen de mensajes en messages
-- =============================================================================
-- sender_type: quién originó el mensaje saliente:
--   'agent'  -> respuesta manual de un agente humano
--   'bot'    -> mensaje automático del flujo/chatbot
--   'system' -> envíos del sistema (recordatorios, campañas, automatizaciones)
--   NULL     -> mensajes históricos o entrantes (inbound)
--
-- flow_id: flujo que originó el mensaje cuando sender_type = 'bot'.
--   NULL en mensajes de agente/sistema, históricos o flujos ya eliminados.
--
-- Se usa en /api/billing/usage para medir el consumo del bot (y por flujo).
-- =============================================================================

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS sender_type text,
  ADD COLUMN IF NOT EXISTS flow_id uuid;

CREATE INDEX IF NOT EXISTS idx_messages_org_sender_type
  ON public.messages(organization_id, sender_type);

CREATE INDEX IF NOT EXISTS idx_messages_flow_id
  ON public.messages(flow_id);

COMMENT ON COLUMN public.messages.sender_type IS
  'Origen del mensaje saliente: agent | bot | system. NULL para inbound e históricos.';
COMMENT ON COLUMN public.messages.flow_id IS
  'Flujo del bot que originó el mensaje (solo sender_type = bot).';
