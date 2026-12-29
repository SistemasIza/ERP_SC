-- ============================================================================
-- MIGRACIÓN 013: Inteligencia Comercial, Conciliación de Mensajería,
-- Control de Cupones y Trazabilidad de Ventas
-- ============================================================================
-- Aditiva y reversible (ver 013_intelligence_comercial_down.sql).
-- NO reemplaza tablas existentes: extiende campaigns, crm_coupons y
-- sales_operations, e introduce registros inmutables de eventos y auditoría.
-- Todas las tablas llevan organization_id para aislamiento multitenant.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ----------------------------------------------------------------------------
-- 0. Roles empresariales requeridos por el módulo (compatible con roles previos)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_check' AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users DROP CONSTRAINT users_role_check;
  END IF;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_role_check
      CHECK (role IN (
        'super_admin', 'admin', 'staff', 'empresa', 'agent',
        'gerencia', 'comercial', 'contabilidad', 'supervisor_sede', 'auditor'
      ));
  END IF;
END $$;

-- Alcance de sede para supervisores de sede
CREATE TABLE IF NOT EXISTS public.ci_user_sedes (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sede_id uuid NOT NULL REFERENCES public.sedes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, sede_id)
);

-- ----------------------------------------------------------------------------
-- 1. Lotes de importación (trazabilidad de origen: CSV/Excel, proveedor, ventas)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ci_import_batches (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('provider_report', 'sales', 'control_group', 'coupons')),
  source_name text NOT NULL,
  source_format text NOT NULL CHECK (source_format IN ('csv', 'xlsx', 'api', 'webhook', 'manual')),
  source_system text,
  row_count integer NOT NULL DEFAULT 0,
  checksum_sha256 text,
  imported_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ci_import_batches_org_kind
  ON public.ci_import_batches(organization_id, kind, imported_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Control de mensajes: mensaje lógico, intento, evento e informe del proveedor
--    Un mensaje lógico puede tener N intentos; cada intento N eventos inmutables.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ci_message_logicals (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  logical_key text NOT NULL,
  campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  source_campaign_id uuid,
  source_type text NOT NULL DEFAULT 'campaign'
    CHECK (source_type IN ('campaign', 'reminder', 'direct', 'bot', 'import')),
  source_record_id text,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone text NOT NULL,
  plate text,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  expected_sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  provider text,
  current_status text NOT NULL DEFAULT 'pending'
    CHECK (current_status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying')),
  final_status text
    CHECK (final_status IN ('delivered', 'read', 'failed', 'cancelled')),
  first_sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failure_reason text,
  import_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, logical_key)
);

CREATE TABLE IF NOT EXISTS public.ci_message_attempts (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  logical_id uuid NOT NULL REFERENCES public.ci_message_logicals(id) ON DELETE CASCADE,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  provider text,
  provider_message_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying')),
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failure_reason text,
  source_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL,
  source_record_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, logical_id, attempt_number)
);

CREATE TABLE IF NOT EXISTS public.ci_message_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  logical_id uuid REFERENCES public.ci_message_logicals(id) ON DELETE CASCADE,
  attempt_id uuid REFERENCES public.ci_message_attempts(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('crm', 'provider', 'webhook', 'import', 'manual')),
  status text NOT NULL
    CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying')),
  status_from text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  reason text,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  source_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ci_provider_message_reports (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_batch_id uuid NOT NULL REFERENCES public.ci_import_batches(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_message_id text,
  logical_key text,
  phone text,
  campaign_id uuid,
  sede_id uuid,
  reported_status text NOT NULL
    CHECK (reported_status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'retrying')),
  reported_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  failure_reason text,
  raw_row jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ci_logicals_org_period ON public.ci_message_logicals(organization_id, first_sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_ci_logicals_org_campaign ON public.ci_message_logicals(organization_id, campaign_id);
CREATE INDEX IF NOT EXISTS idx_ci_logicals_org_sede ON public.ci_message_logicals(organization_id, sede_id);
CREATE INDEX IF NOT EXISTS idx_ci_logicals_phone ON public.ci_message_logicals(organization_id, phone);
CREATE INDEX IF NOT EXISTS idx_ci_logicals_plate ON public.ci_message_logicals(organization_id, plate);
CREATE INDEX IF NOT EXISTS idx_ci_attempts_logical ON public.ci_message_attempts(logical_id, attempt_number);
CREATE INDEX IF NOT EXISTS idx_ci_attempts_wamid ON public.ci_message_attempts(organization_id, provider_message_id);
CREATE INDEX IF NOT EXISTS idx_ci_events_logical ON public.ci_message_events(logical_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ci_events_attempt ON public.ci_message_events(attempt_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ci_provider_reports_batch ON public.ci_provider_message_reports(source_batch_id);
CREATE INDEX IF NOT EXISTS idx_ci_provider_reports_wamid ON public.ci_provider_message_reports(organization_id, provider_message_id);

-- ----------------------------------------------------------------------------
-- 3. Ejecuciones de conciliación y hallazgos (instantáneas reproducibles)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ci_reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  reported_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_checksum_sha256 text NOT NULL,
  engine_version text NOT NULL DEFAULT '1.0.0',
  indicators jsonb NOT NULL DEFAULT '{}'::jsonb,
  formulas jsonb NOT NULL DEFAULT '{}'::jsonb,
  exclusive_partition jsonb NOT NULL DEFAULT '{}'::jsonb,
  by_sede jsonb NOT NULL DEFAULT '[]'::jsonb,
  findings_count integer NOT NULL DEFAULT 0,
  is_reconciled boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ci_reconciliation_findings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.ci_reconciliation_runs(id) ON DELETE CASCADE,
  finding_type text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  logical_id uuid,
  attempt_id uuid,
  provider_message_id text,
  phone text,
  sede_id uuid,
  description text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ci_runs_org_created ON public.ci_reconciliation_runs(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ci_findings_run ON public.ci_reconciliation_findings(run_id, finding_type);

-- ----------------------------------------------------------------------------
-- 4. Campañas promocionales (extiende public.campaigns sin duplicar)
-- ----------------------------------------------------------------------------
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS campaign_code text,
  ADD COLUMN IF NOT EXISTS announcement_date timestamptz,
  ADD COLUMN IF NOT EXISTS start_date timestamptz,
  ADD COLUMN IF NOT EXISTS end_date timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS uq_campaigns_org_code
  ON public.campaigns(organization_id, campaign_code)
  WHERE campaign_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ci_promotional_campaigns (
  campaign_id uuid PRIMARY KEY REFERENCES public.campaigns(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  promotion_type text NOT NULL DEFAULT 'discount'
    CHECK (promotion_type IN ('discount', 'free_service', 'bundle', 'loyalty', 'other')),
  description text,
  target_audience text,
  commercial_owner_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  budget numeric(14,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  currency text NOT NULL DEFAULT 'PEN',
  participating_sede_ids uuid[] NOT NULL DEFAULT '{}',
  allow_multiple_redemptions boolean NOT NULL DEFAULT false,
  one_coupon_per_plate boolean NOT NULL DEFAULT true,
  promo_status text NOT NULL DEFAULT 'planned'
    CHECK (promo_status IN ('planned', 'active', 'paused', 'finished', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ci_promo_campaigns_org
  ON public.ci_promotional_campaigns(organization_id, promo_status);

-- ----------------------------------------------------------------------------
-- 5. Cupones (extiende public.crm_coupons) + historial inmutable + canjes
-- ----------------------------------------------------------------------------
ALTER TABLE public.crm_coupons
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS coupon_status text
    CHECK (coupon_status IN ('generated', 'sent', 'delivered', 'available', 'redeemed', 'expired', 'cancelled')),
  ADD COLUMN IF NOT EXISTS discount_type text CHECK (discount_type IN ('amount', 'percentage')),
  ADD COLUMN IF NOT EXISTS discount_value numeric(12,2),
  ADD COLUMN IF NOT EXISTS max_redemptions integer NOT NULL DEFAULT 1 CHECK (max_redemptions > 0),
  ADD COLUMN IF NOT EXISTS message_logical_id uuid REFERENCES public.ci_message_logicals(id) ON DELETE SET NULL;

ALTER TABLE public.crm_coupons
  DROP CONSTRAINT IF EXISTS crm_coupons_status_check;

ALTER TABLE public.crm_coupons
  ADD CONSTRAINT crm_coupons_status_check
  CHECK (status IN ('issued', 'used', 'expired', 'cancelled', 'generated', 'sent', 'delivered', 'available', 'redeemed'));

CREATE TABLE IF NOT EXISTS public.ci_coupon_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  coupon_id uuid NOT NULL REFERENCES public.crm_coupons(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'generated', 'sent', 'delivered', 'available', 'redeemed', 'expired', 'cancelled', 'adjustment', 'exception'
  )),
  previous_status text,
  new_status text,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reason text,
  sale_operation_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ci_coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  coupon_id uuid NOT NULL REFERENCES public.crm_coupons(id) ON DELETE CASCADE,
  sale_operation_id uuid NOT NULL REFERENCES public.sales_operations(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  plate text,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  redeemed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  is_exception boolean NOT NULL DEFAULT false,
  exception_authorized_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  exception_reason text,
  original_amount numeric(14,2) NOT NULL DEFAULT 0,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  final_amount numeric(14,2) NOT NULL DEFAULT 0,
  discount_cost numeric(14,2) NOT NULL DEFAULT 0,
  product_cost numeric(14,2),
  gross_margin numeric(14,2),
  source_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL,
  UNIQUE (organization_id, coupon_id, sale_operation_id)
);

CREATE INDEX IF NOT EXISTS idx_ci_coupon_events_coupon ON public.ci_coupon_events(coupon_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_ci_coupon_redemptions_coupon ON public.ci_coupon_redemptions(coupon_id);
CREATE INDEX IF NOT EXISTS idx_ci_coupon_redemptions_sale ON public.ci_coupon_redemptions(sale_operation_id);

-- ----------------------------------------------------------------------------
-- 6. Detalle económico de ventas (extiende sales_operations, sin inventar datos)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sales_operations
  ADD COLUMN IF NOT EXISTS original_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS discount_cost numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_cost numeric(14,2),
  ADD COLUMN IF NOT EXISTS gross_margin numeric(14,2),
  ADD COLUMN IF NOT EXISTS source_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sales_operations_batch ON public.sales_operations(source_batch_id);

-- ----------------------------------------------------------------------------
-- 7. Grupos de control y análisis de incrementalidad
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ci_control_group_members (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone text NOT NULL,
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  group_type text NOT NULL CHECK (group_type IN ('treated', 'control')),
  matched_criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_batch_id uuid REFERENCES public.ci_import_batches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, campaign_id, phone, group_type)
);

CREATE TABLE IF NOT EXISTS public.ci_incrementality_runs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  pre_start timestamptz NOT NULL,
  pre_end timestamptz NOT NULL,
  during_start timestamptz NOT NULL,
  during_end timestamptz NOT NULL,
  available boolean NOT NULL DEFAULT false,
  unavailable_reason text,
  methodology text,
  sample_sizes jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  limitations jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ci_control_group_campaign ON public.ci_control_group_members(campaign_id, group_type);
CREATE INDEX IF NOT EXISTS idx_ci_incrementality_campaign ON public.ci_incrementality_runs(campaign_id, computed_at DESC);

-- ----------------------------------------------------------------------------
-- 8. Auditoría inmutable del módulo (complementa public.audit_logs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ci_audit_entries (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_email text,
  actor_role text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  sede_id uuid REFERENCES public.sedes(id) ON DELETE SET NULL,
  operation text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  previous_value jsonb,
  new_value jsonb,
  reason text,
  related_run_id uuid REFERENCES public.ci_reconciliation_runs(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ci_audit_org_time ON public.ci_audit_entries(organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_ci_audit_entity ON public.ci_audit_entries(organization_id, entity_type, entity_id);

CREATE OR REPLACE FUNCTION public.ci_prevent_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Los registros de auditoría de inteligencia comercial son inmutables';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ci_audit_no_update ON public.ci_audit_entries;
CREATE TRIGGER trg_ci_audit_no_update BEFORE UPDATE ON public.ci_audit_entries
  FOR EACH ROW EXECUTE FUNCTION public.ci_prevent_audit_mutation();

DROP TRIGGER IF EXISTS trg_ci_audit_no_delete ON public.ci_audit_entries;
CREATE TRIGGER trg_ci_audit_no_delete BEFORE DELETE ON public.ci_audit_entries
  FOR EACH ROW EXECUTE FUNCTION public.ci_prevent_audit_mutation();

-- ----------------------------------------------------------------------------
-- 9. Aislamiento por organización (RLS; backend usa service_role)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ci_user_sedes', 'ci_import_batches', 'ci_message_logicals', 'ci_message_attempts',
    'ci_message_events', 'ci_provider_message_reports', 'ci_reconciliation_runs',
    'ci_reconciliation_findings', 'ci_promotional_campaigns', 'ci_coupon_events',
    'ci_coupon_redemptions', 'ci_control_group_members', 'ci_incrementality_runs',
    'ci_audit_entries'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

COMMENT ON TABLE public.ci_message_logicals IS
  'Mensaje lógico único: identidad del mensaje independiente de reintentos y eventos del proveedor.';
COMMENT ON TABLE public.ci_message_attempts IS
  'Cada intento de envío de un mensaje lógico; no se contabiliza como mensaje único.';
COMMENT ON TABLE public.ci_message_events IS
  'Historial inmutable de eventos de CRM, proveedor, webhook, importación o ajuste manual.';
COMMENT ON TABLE public.ci_audit_entries IS
  'Historial inmutable de auditoría: actor, sede, valores anterior/nuevo, motivo y operación.';
