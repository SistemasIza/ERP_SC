-- ============================================================================
-- MIGRACIÓN: TABLEROS ITV (Inspección Técnica Vehicular)
-- ============================================================================
-- Almacena ÚNICAMENTE números válidos (descarta los números fake), registra
-- qué clientes respondieron al mensaje recibido (excluyendo a quienes dicen
-- que no son la persona de contacto) y qué clientes pasaron su ITV (alimentado
-- por el counter / cupón del CRM).
-- ============================================================================

-- 1. Tabla principal de validaciones por cliente/número
CREATE TABLE IF NOT EXISTS public.itv_validations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone_number text NOT NULL,
  profile_name text,

  -- Número válido (no fake)
  is_valid_number boolean NOT NULL DEFAULT false,
  number_invalid_reason text,

  -- Cliente que interactuó (respondió al mensaje recibido)
  has_interacted boolean NOT NULL DEFAULT false,
  interaction_excluded boolean NOT NULL DEFAULT false,
  interaction_excluded_reason text,
  interacted_at timestamptz,

  -- Cliente que pasó su ITV (counter / cupón CRM)
  itv_status text NOT NULL DEFAULT 'pending'
    CHECK (itv_status IN ('pending', 'passed', 'failed')),
  itv_source text
    CHECK (itv_source IN ('counter', 'coupon', 'flow', 'manual')),
  itv_coupon_code text,
  itv_origin_answer text,
  itv_validated_by uuid,
  itv_validated_at timestamptz,

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),

  CONSTRAINT unique_itv_org_phone UNIQUE (organization_id, phone_number)
);

CREATE INDEX IF NOT EXISTS idx_itv_validations_org ON public.itv_validations(organization_id);
CREATE INDEX IF NOT EXISTS idx_itv_validations_valid ON public.itv_validations(organization_id, is_valid_number) WHERE is_valid_number = true;
CREATE INDEX IF NOT EXISTS idx_itv_validations_interacted ON public.itv_validations(organization_id, has_interacted) WHERE has_interacted = true;
CREATE INDEX IF NOT EXISTS idx_itv_validations_itv_status ON public.itv_validations(organization_id, itv_status);
CREATE INDEX IF NOT EXISTS idx_itv_validations_contact ON public.itv_validations(contact_id);

COMMENT ON TABLE public.itv_validations IS
  'Tableros ITV: números válidos, clientes que interactúan y clientes que pasaron su ITV';
COMMENT ON COLUMN public.itv_validations.is_valid_number IS 'true = número real válido; false = número fake/invalido';
COMMENT ON COLUMN public.itv_validations.has_interacted IS 'true = respondió al mensaje recibido';
COMMENT ON COLUMN public.itv_validations.interaction_excluded IS 'true = dijo que no es la persona de contacto (no cuenta como interacción)';
COMMENT ON COLUMN public.itv_validations.itv_status IS 'pending | passed | failed — alimentado por counter o cupón del CRM';

-- 2. Enlaces públicos para que usuarios externos validen con un listado
CREATE TABLE IF NOT EXISTS public.itv_public_links (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  name text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT unique_itv_public_link_org UNIQUE (organization_id)
);

CREATE INDEX IF NOT EXISTS idx_itv_public_links_token ON public.itv_public_links(token) WHERE is_active = true;

COMMENT ON TABLE public.itv_public_links IS
  'Enlaces públicos (token) para que usuarios externos consulten el listado ITV';

-- 3. Row Level Security (el backend usa service_role; se habilita por seguridad)
ALTER TABLE public.itv_validations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itv_public_links ENABLE ROW LEVEL SECURITY;

-- Fin de migración
