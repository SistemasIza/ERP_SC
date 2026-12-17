-- Migration: deduplicar conversaciones y prevenir nuevas duplicaciones
--
-- Problema: los lookups de "conversación existente" usaban .single()/.maybeSingle(),
-- que fallan cuando el contacto ya tiene >1 conversación => se insertaba una
-- nueva en cada mensaje entrante (efecto bola de nieve).
--
-- Este script:
--   1) Reasigna los mensajes/notas de las conversaciones duplicadas a la
--      conversación canónica (la más reciente por contacto+plataforma+conexión).
--   2) Elimina las conversaciones duplicadas.
--   3) Crea un índice único que impide duplicados futuros a nivel DB.
--
-- La clave incluye whatsapp_connection_id y platform_connection_id para no
-- fusionar conversaciones de un mismo contacto en líneas/números distintos.

BEGIN;

-- 1) Identificar la conversación canónica por (org, contacto, plataforma, conexiones)
CREATE TEMP TABLE _conv_canonical ON COMMIT DROP AS
SELECT DISTINCT ON (
    organization_id,
    contact_id,
    COALESCE(platform_type, 'whatsapp'),
    COALESCE(whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  id AS keep_id,
  organization_id,
  contact_id,
  COALESCE(platform_type, 'whatsapp') AS ptype,
  COALESCE(whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid) AS wa_conn,
  COALESCE(platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid) AS platform_conn
FROM public.conversations
ORDER BY organization_id, contact_id,
         COALESCE(platform_type, 'whatsapp'),
         COALESCE(whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid),
         COALESCE(platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid),
         last_message_at DESC NULLS LAST,
         created_at DESC;

-- 2) Reasignar mensajes de duplicados a la canónica
UPDATE public.messages m
SET conversation_id = c.keep_id
FROM public.conversations cv
JOIN _conv_canonical c
  ON c.organization_id = cv.organization_id
 AND c.contact_id = cv.contact_id
 AND c.ptype = COALESCE(cv.platform_type, 'whatsapp')
 AND c.wa_conn = COALESCE(cv.whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
 AND c.platform_conn = COALESCE(cv.platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
WHERE m.conversation_id = cv.id
  AND cv.id <> c.keep_id;

-- 3) Reasignar notas internas si la tabla existe
DO $$
BEGIN
  IF to_regclass('public.internal_notes') IS NOT NULL THEN
    UPDATE public.internal_notes n
    SET conversation_id = c.keep_id
    FROM public.conversations cv
    JOIN _conv_canonical c
      ON c.organization_id = cv.organization_id
     AND c.contact_id = cv.contact_id
     AND c.ptype = COALESCE(cv.platform_type, 'whatsapp')
     AND c.wa_conn = COALESCE(cv.whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
     AND c.platform_conn = COALESCE(cv.platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
    WHERE n.conversation_id = cv.id
      AND cv.id <> c.keep_id;
  END IF;
END $$;

-- 4) Eliminar las conversaciones duplicadas
DELETE FROM public.conversations cv
USING _conv_canonical c
WHERE cv.organization_id = c.organization_id
  AND cv.contact_id = c.contact_id
  AND COALESCE(cv.platform_type, 'whatsapp') = c.ptype
  AND COALESCE(cv.whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid) = c.wa_conn
  AND COALESCE(cv.platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid) = c.platform_conn
  AND cv.id <> c.keep_id;

-- 5) Índice único: una conversación por (org, contacto, plataforma, conexiones)
CREATE UNIQUE INDEX IF NOT EXISTS conversations_org_contact_channel_uidx
ON public.conversations (
  organization_id,
  contact_id,
  COALESCE(platform_type, 'whatsapp'),
  COALESCE(whatsapp_connection_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(platform_connection_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

COMMIT;
