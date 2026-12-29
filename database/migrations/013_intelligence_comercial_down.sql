-- ============================================================================
-- REVERSIÓN MIGRACIÓN 013 (solo si no existen datos del módulo que deban conservarse)
-- ============================================================================

DROP TRIGGER IF EXISTS trg_ci_audit_no_delete ON public.ci_audit_entries;
DROP TRIGGER IF EXISTS trg_ci_audit_no_update ON public.ci_audit_entries;
DROP FUNCTION IF EXISTS public.ci_prevent_audit_mutation();

DROP TABLE IF EXISTS public.ci_audit_entries;
DROP TABLE IF EXISTS public.ci_incrementality_runs;
DROP TABLE IF EXISTS public.ci_control_group_members;
DROP TABLE IF EXISTS public.ci_coupon_redemptions;
DROP TABLE IF EXISTS public.ci_coupon_events;
DROP TABLE IF EXISTS public.ci_promotional_campaigns;
DROP TABLE IF EXISTS public.ci_reconciliation_findings;
DROP TABLE IF EXISTS public.ci_reconciliation_runs;
DROP TABLE IF EXISTS public.ci_provider_message_reports;
DROP TABLE IF EXISTS public.ci_message_events;
DROP TABLE IF EXISTS public.ci_message_attempts;
DROP TABLE IF EXISTS public.ci_message_logicals;
DROP TABLE IF EXISTS public.ci_import_batches;
DROP TABLE IF EXISTS public.ci_user_sedes;

DROP INDEX IF EXISTS public.uq_campaigns_org_code;

ALTER TABLE public.sales_operations
  DROP COLUMN IF EXISTS source_batch_id,
  DROP COLUMN IF EXISTS gross_margin,
  DROP COLUMN IF EXISTS product_cost,
  DROP COLUMN IF EXISTS discount_cost,
  DROP COLUMN IF EXISTS final_amount,
  DROP COLUMN IF EXISTS discount_amount,
  DROP COLUMN IF EXISTS original_amount;

ALTER TABLE public.crm_coupons
  DROP COLUMN IF EXISTS message_logical_id,
  DROP COLUMN IF EXISTS max_redemptions,
  DROP COLUMN IF EXISTS discount_value,
  DROP COLUMN IF EXISTS discount_type,
  DROP COLUMN IF EXISTS coupon_status,
  DROP COLUMN IF EXISTS expires_at,
  DROP COLUMN IF EXISTS delivered_at,
  DROP COLUMN IF EXISTS sent_at;

ALTER TABLE public.campaigns
  DROP COLUMN IF EXISTS end_date,
  DROP COLUMN IF EXISTS start_date,
  DROP COLUMN IF EXISTS announcement_date,
  DROP COLUMN IF EXISTS campaign_code;

-- Restaura el CHECK original de crm_coupons si se modificó
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'crm_coupons_status_check' AND conrelid = 'public.crm_coupons'::regclass
  ) THEN
    ALTER TABLE public.crm_coupons DROP CONSTRAINT crm_coupons_status_check;
    ALTER TABLE public.crm_coupons
      ADD CONSTRAINT crm_coupons_status_check
      CHECK (status IN ('issued', 'used', 'expired', 'cancelled'));
  END IF;
END $$;
