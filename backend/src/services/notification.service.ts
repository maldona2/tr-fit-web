import pool from '../db/connect.js';
import { sendApnsAlert } from './apns.service.js';
import { sendPush } from './push.service.js';
import { TEMPLATES } from './notification-templates.js';
import type { NotificationType, NotificationPrefs } from '../domain/types.js';
import logger from '../utils/logger.js';

const DEDUP_WINDOW_HOURS: Record<NotificationType, number> = {
  session_reminder: 12,
  session_missed: 24,
  week_start: 24,
  skeleton_approved: 1,
  sos_resolved: 0, // each alert is its own event; never drop the second one
  rm_test_week: 24 * 7,
  membership_expiring: 24 * 7,
  membership_expired: 24,
  community_announcement: 0,
  community_event: 0,
  community_comment: 0,
  community_report: 0,
  community_revision: 0,
  exercise_rotated: 1,
};

// Routes fire notifyUser without awaiting it so the response is not blocked by
// a push round-trip. That background work still writes to the DB when it lands,
// which makes it observable — tests reset the database between cases and would
// otherwise have a straggler delete rows belonging to the next test. Tracking
// in-flight calls lets a caller wait for the tail without changing behaviour.
const inFlight = new Set<Promise<void>>();

export function pendingNotifications(): Promise<void> {
  return Promise.allSettled([...inFlight]).then(() => undefined);
}

export async function notifyUser(
  userId: string,
  type: NotificationType,
  vars: Record<string, string> = {}
): Promise<void> {
  const p = deliver(userId, type, vars);
  inFlight.add(p);
  try {
    await p;
  } finally {
    inFlight.delete(p);
  }
}

async function deliver(
  userId: string,
  type: NotificationType,
  vars: Record<string, string>
): Promise<void> {
  // 1. Check prefs
  const u = await pool.query<{ notification_prefs: NotificationPrefs }>(
    `SELECT notification_prefs FROM users WHERE id = $1`,
    [userId]
  );
  if (!u.rows[0]) return;
  if (!u.rows[0].notification_prefs[type]) return;

  // 2. Dedup check
  const dup = await pool.query(
    `SELECT 1 FROM notification_log
      WHERE user_id = $1 AND type = $2
        AND sent_at > now() - ($3 || ' hours')::interval
      LIMIT 1`,
    [userId, type, String(DEDUP_WINDOW_HOURS[type])]
  );
  if ((dup.rowCount ?? 0) > 0) return;

  // 3. Load tokens
  const tokens = await pool.query<{ token: string; platform: string }>(
    `SELECT token, platform FROM push_tokens WHERE user_id = $1`,
    [userId]
  );
  if (tokens.rowCount === 0) return;

  // 4. Render
  const rendered = TEMPLATES[type](vars);
  const data = { ...vars, route: rendered.route, type };

  // 5. Send + cleanup.
  // iOS registers the APNs device token (64 hex). FCM rejects it, so the
  // alert has to go through APNs. Android tokens are FCM registration tokens.
  let overall: 'sent' | 'failed' | 'token_invalid' = 'failed';
  for (const { token, platform } of tokens.rows) {
    const message = { title: rendered.title, body: rendered.body, data };
    const status =
      platform === 'ios'
        ? await sendApnsAlert(token, message)
        : await sendPush(token, message);
    if (status === 'token_invalid') {
      await pool
        .query(`DELETE FROM push_tokens WHERE token = $1`, [token])
        .catch((e) =>
          logger.error({ err: e, token }, 'failed to delete invalid token')
        );
    }
    if (status === 'sent') overall = 'sent';
    else if (status === 'token_invalid' && overall !== 'sent')
      overall = 'token_invalid';
  }

  // 6. Log
  await pool.query(
    `INSERT INTO notification_log (user_id, type, payload, delivery_status)
     VALUES ($1, $2, $3, $4)`,
    [userId, type, JSON.stringify(vars), overall]
  );
}
