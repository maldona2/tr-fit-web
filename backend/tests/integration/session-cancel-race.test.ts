import { randomUUID } from 'crypto';
import { resetDatabase, ensureMigrated, closePool } from './helpers/test-db.js';
import { createAdmin, createAthlete } from './helpers/fixtures.js';
import { createPendingSkeleton, approveSkeleton } from '../../src/services/skeleton.service.js';
import { startSession, logSet } from '../../src/services/session.service.js';
import { syncSets } from '../../src/services/sync.service.js';
import pool from '../../src/db/connect.js';

beforeAll(async () => { await ensureMigrated(); });
beforeEach(async () => { await resetDatabase(); });
afterAll(async () => { await closePool(); });

async function setup() {
  const coach = await createAdmin();
  const ath = await createAthlete(coach);
  const p = await pool.query<{ id: number }>(
    `SELECT id FROM exercises WHERE is_principal = TRUE LIMIT 1`,
  );
  const sk = await createPendingSkeleton(
    { athleteId: ath, generationPrompt: {}, generationRationale: '' },
    {
      rationale: 'r',
      days: [1, 2, 3, 4].map((d) => ({
        day_index: d, focus: 'd',
        slots: [{ slot_index: 1, exercise_id: p.rows[0].id, role: 'principal' as const, notes: null, series: null, reps: null, descanso: null }],
      })),
    },
  );
  await approveSkeleton(sk.skeletonId, coach);
  const { sessionId } = await startSession(ath, randomUUID());
  const set = {
    exercise_id: p.rows[0].id, set_index: 1, value: 80, unit: 'kg' as const,
    reps: 8, completed: true, client_id: randomUUID(),
    client_ts: new Date().toISOString(),
  };
  return { ath, sessionId, set };
}

/** Corre `write` mientras una cancelación borró la sesión pero no commiteó:
 *  el write todavía ve la sesión al validar y recién después llega el commit. */
async function duringCancel<T>(sessionId: string, write: () => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM session_logs WHERE id = $1`, [sessionId]);
    const pending = write().then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    await new Promise((r) => setTimeout(r, 300));
    await client.query('COMMIT');
    return await pending;
  } finally {
    client.release();
  }
}

const orphans = async (ath: string) =>
  (await pool.query(`SELECT id FROM set_logs WHERE athlete_id = $1`, [ath])).rowCount;

it('logSet racing a cancel leaves no orphan set', async () => {
  const { ath, sessionId, set } = await setup();
  const { error } = await duringCancel(sessionId, () => logSet(sessionId, ath, set));
  expect(await orphans(ath)).toBe(0);
  expect(error).toMatchObject({ reason: 'not_found' });
});

it('syncSets racing a cancel leaves no orphan set', async () => {
  const { ath, sessionId, set } = await setup();
  const { value } = await duringCancel(sessionId, () => syncSets(ath, sessionId, [set]));
  expect(await orphans(ath)).toBe(0);
  expect(value).toEqual({
    accepted: [],
    conflicts: [{ clientId: set.client_id, reason: 'not_found' }],
  });
});
