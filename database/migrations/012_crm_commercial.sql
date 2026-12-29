-- ============================================================================
-- MIGRACIÓN 012: CRM Comercial CITV — validación de contactos, cupones y ventas
-- ============================================================================
-- 1) Estado de validación del teléfono en contacts (7 estados del prompt)
-- 2) Historial de cambios de clasificación (contact_phone_events)
-- 3) Cupones CRM identificables (crm_coupons)
-- 4) Operaciones/ventas confirmadas con atribución (sales_operations)
-- 5) Intención comercial detectada en interacciones (contacts.commercial_intent)
-- ============================================================================

-- ─── 1. Campos de validación en contacts ─────────────────────────────────────
-- phone_status:
--   pending              -> aún no evaluado
--   valid_format         -> formato correcto, pendiente de confirmación
--   valid_confirmed      -> confirmado (respondió o entrega exitosa)
--   invalid_confirmed    -> inválido confirmado (formato malo o fake)
--   wrong_number         -> el número no corresponde al cliente
--   duplicate            -> duplicado de otro contacto
--   excluded_optout      -> pidió no recibir mensajes
ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS phone_status text NOT NULL DEFAULT 'pending';

ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS phone_status_reason text;

ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS phone_status_source text;

ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS phone_status_updated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_contacts_phone_status
  ON public.contacts(organization_id, phone_status);

-- Intención comercial detectada en mensajes entrantes
-- (interested | info_request | price_request | location_request |
--  schedule_request | not_interested | wrong_number | opt_out | null)
ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS commercial_intent text;

ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS commercial_intent_updated_at timestamptz;

-- ─── 2. Historial de clasificaciones telefónicas ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.contact_phone_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE CASCADE,
  phone_number text,
  status text NOT NULL,
  reason text,
  source text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contact_phone_events_contact
  ON public.contact_phone_events(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_phone_events_org
  ON public.contact_phone_events(organization_id, created_at DESC);

-- ─── 3. Cupones CRM ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.crm_coupons (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  code text NOT NULL,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  campaign_id uuid,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  plate text,
  -- issued | used | expired | cancelled
  status text NOT NULL DEFAULT 'issued',
  issued_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  used_by uuid,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_crm_coupons_org ON public.crm_coupons(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_coupons_contact ON public.crm_coupons(contact_id);

-- ─── 4. Operaciones / ventas confirmadas ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.sales_operations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  coupon_id uuid REFERENCES public.crm_coupons(id) ON DELETE SET NULL,
  itv_validation_id uuid REFERENCES public.itv_validations(id) ON DELETE SET NULL,
  campaign_id uuid,
  plate text,
  inspection_type text,
  amount numeric(12,2),
  -- paid | pending | refunded | cancelled
  payment_status text NOT NULL DEFAULT 'paid',
  -- counter | coupon | import | manual
  source text NOT NULL DEFAULT 'counter',
  source_ref text,
  performed_at timestamptz NOT NULL DEFAULT now(),
  -- Clave de deduplicación: evita doble conteo cuando una atención tiene
  -- procedencia + cupón + itv_validation apuntando a la misma operación.
  dedupe_key text,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_operations_dedupe
  ON public.sales_operations(organization_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_operations_org_date
  ON public.sales_operations(organization_id, performed_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_operations_sede
  ON public.sales_operations(sede_id);
CREATE INDEX IF NOT EXISTS idx_sales_operations_contact
  ON public.sales_operations(contact_id);

-- ─── 5. Estado ITV: permitir marcar operación confirmada desde el counter ────
ALTER TABLE IF EXISTS public.itv_validations
  ADD COLUMN IF NOT EXISTS sale_confirmed boolean NOT NULL DEFAULT false;

ALTER TABLE IF EXISTS public.itv_validations
  ADD COLUMN IF NOT EXISTS sale_operation_id uuid REFERENCES public.sales_operations(id) ON DELETE SET NULL;
