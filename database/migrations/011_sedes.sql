-- ============================================================================
-- MIGRACIÓN 011: Sedes (sedes/sucursales) + integración con clientes e ITV
-- ============================================================================
-- Permite asignar cada cliente/contacto y cada registro de los tableros ITV
-- a una sede de la empresa, para filtrar los contadores por sede.
-- ============================================================================

-- 1. Catálogo de sedes por organización
CREATE TABLE IF NOT EXISTS public.sedes (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  code text,
  address text,
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_sedes_org ON public.sedes(organization_id);

-- 2. Asignación de sede al contacto/cliente
ALTER TABLE IF EXISTS public.contacts
  ADD COLUMN IF NOT EXISTS sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_sede ON public.contacts(sede_id);

-- 3. Asignación de sede al registro de tableros ITV
ALTER TABLE IF EXISTS public.itv_validations
  ADD COLUMN IF NOT EXISTS sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_itv_validations_sede ON public.itv_validations(sede_id);
