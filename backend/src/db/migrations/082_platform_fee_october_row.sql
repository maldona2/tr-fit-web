-- 082 — Finish regularizing the October 2026 adjustment. Production already had
-- reference dollar 1530 and base fee 124.000 (set by hand in September, ahead
-- of the October invoice), so 081 was a no-op there and two things were left:
--   1. next_adjustment_date still on 2026-10-01, showing the October
--      adjustment as pending although it is done.
--   2. 080 backfilled it as an estimated "September" row; the agreed effective
--      date is the October invoice.
-- Both statements are guarded and do nothing on any other state.

UPDATE platform_fee_config
   SET next_adjustment_date = DATE '2027-01-01', updated_at = now()
 WHERE id = 1
   AND reference_usd = 1530
   AND next_adjustment_date = DATE '2026-10-01';

UPDATE admin_audit_log
   SET created_at = TIMESTAMPTZ '2026-10-01 12:00:00+00',
       meta = meta - 'estimated'
 WHERE type = 'platform_fee_adjusted'
   AND actor = 'backfill'
   AND meta->>'estimated' = 'true'
   AND (meta->>'from_usd')::numeric = 1420
   AND (meta->>'to_usd')::numeric = 1530;
