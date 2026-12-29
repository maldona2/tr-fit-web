-- 081 — Regularize the October 2026 adjustment, which was applied by hand
-- (base fee edited directly, reference dollar left at the original quote).
-- Agreed values (addendum sent to the coach, September 2026): dollar
-- 1420 -> 1530, base fee 115.000 -> 124.000 from the October invoice, next
-- adjustment computed on 1530.
-- Guarded so it only touches a config still on the original 1420 reference
-- with a base fee in the hand-edited range; anywhere else it is a no-op.

WITH fixed AS (
  UPDATE platform_fee_config
     SET base_fee_ars = 124000,
         reference_usd = 1530,
         current_usd = 1530,
         next_adjustment_date = GREATEST(next_adjustment_date, DATE '2027-01-01'),
         updated_at = now()
   WHERE id = 1
     AND reference_usd = 1420
     AND base_fee_ars BETWEEN 115000 AND 125000
  RETURNING id
)
INSERT INTO admin_audit_log (type, actor, target, meta, created_at)
SELECT 'platform_fee_adjusted', 'backfill', 'platform_fee',
       jsonb_build_object('from_usd', 1420, 'to_usd', 1530),
       TIMESTAMPTZ '2026-10-01 12:00:00+00'
  FROM fixed;
