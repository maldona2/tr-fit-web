-- 080 — Backfill the dollar-adjustment log (admin_audit_log rows of type
-- 'platform_fee_adjusted') for adjustments applied before they were recorded.
-- Month M is snapshotted on the 1st of M+1 with the reference dollar of that
-- moment, so a change between two consecutive snapshots happened during the
-- later month. Only the month is reliable, hence meta.estimated = true.

INSERT INTO admin_audit_log (type, actor, target, meta, created_at)
SELECT 'platform_fee_adjusted', 'backfill', 'platform_fee',
       jsonb_build_object('from_usd', prev_usd, 'to_usd', usd_at_snapshot,
                          'estimated', true),
       period
  FROM (
    SELECT period, usd_at_snapshot,
           lag(usd_at_snapshot) OVER (ORDER BY period) AS prev_usd
      FROM platform_fee_history
  ) h
 WHERE prev_usd IS NOT NULL AND prev_usd <> usd_at_snapshot;

-- Adjustment applied after the latest snapshot: not in history yet.
INSERT INTO admin_audit_log (type, actor, target, meta, created_at)
SELECT 'platform_fee_adjusted', 'backfill', 'platform_fee',
       jsonb_build_object('from_usd', h.usd_at_snapshot,
                          'to_usd', c.reference_usd, 'estimated', true),
       c.updated_at
  FROM platform_fee_config c
  JOIN LATERAL (
    SELECT usd_at_snapshot FROM platform_fee_history
     ORDER BY period DESC LIMIT 1
  ) h ON true
 WHERE c.id = 1 AND c.reference_usd <> h.usd_at_snapshot;
