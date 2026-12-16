import { jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';

jest.unstable_mockModule('../../src/services/mailer/index.js', () => {
  const send = jest.fn();
  return { sendMail: send, __mockSend: send };
});

type Mail = { to: string; subject: string; html: string };
const { __mockSend: sendMock } =
  (await import('../../src/services/mailer/index.js')) as unknown as {
    __mockSend: jest.Mock<(m: Mail) => Promise<unknown>>;
  };

const { resetDatabase, ensureMigrated, closePool } =
  await import('./helpers/test-db.js');
const { createAdmin, createAthlete } = await import('./helpers/fixtures.js');
const { createPendingSkeleton, approveSkeleton } =
  await import('../../src/services/skeleton.service.js');
const { startSession, logSet, finishSession } =
  await import('../../src/services/session.service.js');
const { listPendingDays } =
  await import('../../src/services/engine.service.js');
const { buildPlan } = await import('../../src/services/plan.service.js');
const { default: pool } = await import('../../src/db/connect.js');

beforeAll(async () => {
  await ensureMigrated();
});
beforeEach(async () => {
  await resetDatabase();
  sendMock.mockReset();
  sendMock.mockResolvedValue({ messageId: 'm' });
});
afterAll(async () => {
  await closePool();
});

/** Rutina de dos días, el mismo principal en ambos. */
async function pendingRoutine(athleteId: string) {
  const p = await pool.query<{ id: number }>(
    `SELECT id FROM exercises WHERE is_principal = TRUE ORDER BY id LIMIT 1`
  );
  const { skeletonId } = await createPendingSkeleton(
    { athleteId, generationPrompt: {}, generationRationale: 'r' },
    {
      rationale: 'r',
      days: [1, 2].map((d) => ({
        day_index: d,
        focus: `Day${d}`,
        slots: [
          {
            slot_index: 1,
            exercise_id: p.rows[0].id,
            role: 'principal' as const,
            notes: null,
            series: null,
            reps: null,
            descanso: null,
          },
        ],
      })),
    }
  );
  return { skeletonId, exerciseId: p.rows[0].id };
}

async function setup(week: number) {
  const coach = await createAdmin();
  const ath = await createAthlete(coach, { days_per_week: 2 });
  const { skeletonId, exerciseId } = await pendingRoutine(ath);
  await approveSkeleton(skeletonId, coach);
  await pool.query(
    `UPDATE athlete_program_state SET current_week = $2 WHERE athlete_id = $1`,
    [ath, week]
  );
  return { coach, ath, exerciseId };
}

async function trainDay(ath: string, exerciseId: number, completed = true) {
  const { sessionId } = await startSession(ath, randomUUID(), { force: true });
  await logSet(sessionId, ath, {
    exercise_id: exerciseId,
    set_index: 1,
    unit: 'kg',
    value: 80,
    reps: 1,
    completed,
    rpe: 8,
    client_id: randomUUID(),
    client_ts: new Date().toISOString(),
  });
  await finishSession(sessionId, ath, 'normal');
}

/** Entrena la semana entera (los dos días). */
async function trainWeek(ath: string, exerciseId: number, completed = true) {
  await trainDay(ath, exerciseId, completed);
  await trainDay(ath, exerciseId, completed);
}

async function snapshot(ath: string) {
  const alerts = await pool.query<{
    payload: { completed: boolean };
    resolved_at: Date | null;
  }>(
    `SELECT payload, resolved_at FROM coach_alerts
      WHERE athlete_id = $1 AND type = 'program_cycle_end' ORDER BY created_at`,
    [ath]
  );
  const jobs = await pool.query(
    `SELECT 1 FROM skeleton_regen_jobs WHERE athlete_id = $1`,
    [ath]
  );
  const state = await pool.query<{ current_week: number }>(
    `SELECT current_week FROM athlete_program_state WHERE athlete_id = $1`,
    [ath]
  );
  return {
    open: alerts.rows
      .filter((a) => !a.resolved_at)
      .map((a) => a.payload.completed),
    total: alerts.rows.length,
    jobs: jobs.rows.length,
    week: state.rows[0].current_week,
  };
}

it('al entrar a la semana 30 avisa al coach, sin generar rutina', async () => {
  const { ath, exerciseId } = await setup(29);
  await trainWeek(ath, exerciseId);
  expect(await snapshot(ath)).toEqual({
    open: [false],
    total: 1,
    jobs: 0,
    week: 30,
  });
  expect(sendMock).toHaveBeenCalledTimes(1);
});

it('al terminar la semana 30 encola una sola rutina y avisa una sola vez', async () => {
  const { ath, exerciseId } = await setup(29);
  await trainWeek(ath, exerciseId);
  await trainWeek(ath, exerciseId);
  const done = { open: [true], total: 2, jobs: 1, week: 30 };
  expect(await snapshot(ath)).toEqual(done);
  expect(sendMock).toHaveBeenCalledTimes(2);

  // Repite la semana mientras espera al coach: nada se duplica.
  await trainWeek(ath, exerciseId);
  expect(await snapshot(ath)).toEqual(done);
  expect(sendMock).toHaveBeenCalledTimes(2);
});

it('con la semana 30 floja no termina el ciclo', async () => {
  const { ath, exerciseId } = await setup(30);
  await trainWeek(ath, exerciseId, false);
  expect(await snapshot(ath)).toMatchObject({ total: 0, jobs: 0, week: 30 });
});

it('un mail caído no frena el cierre del ciclo', async () => {
  sendMock.mockRejectedValue(new Error('smtp down'));
  const { ath, exerciseId } = await setup(30);
  await trainWeek(ath, exerciseId);
  expect(await snapshot(ath)).toMatchObject({ open: [true], jobs: 1 });
});

it('aprobar tras terminar el ciclo vuelve a semana 1 con la semana limpia', async () => {
  const { coach, ath, exerciseId } = await setup(1);
  await trainWeek(ath, exerciseId); // semana 1 del ciclo viejo
  await pool.query(
    `UPDATE athlete_program_state SET current_week = 30 WHERE athlete_id = $1`,
    [ath]
  );
  await pool.query(
    `INSERT INTO rm_tests (athlete_id, exercise_id, program_week, value_kg)
     VALUES ($1, $2, 30, 120)`,
    [ath, exerciseId]
  );
  await trainWeek(ath, exerciseId);

  const { skeletonId } = await pendingRoutine(ath);
  await approveSkeleton(skeletonId, coach);

  expect(await snapshot(ath)).toMatchObject({ open: [], week: 1 });
  expect(await listPendingDays(ath)).toEqual([1, 2]);
  const rm = await pool.query(`SELECT 1 FROM rm_tests WHERE athlete_id = $1`, [
    ath,
  ]);
  expect(rm.rowCount).toBe(1);
  const plan = await buildPlan(ath);
  const done = plan.blocks
    .flatMap((b) => b.weeks)
    .flatMap((w) => w.sessions)
    .filter((s) => s.done);
  expect(done).toHaveLength(0);

  // El ciclo nuevo avanza normal.
  await trainWeek(ath, exerciseId);
  expect((await snapshot(ath)).week).toBe(2);
});

it('aprobar una rutina antes de terminar la semana 30 no reinicia', async () => {
  const { coach, ath } = await setup(30);
  const { skeletonId } = await pendingRoutine(ath);
  await approveSkeleton(skeletonId, coach);
  expect((await snapshot(ath)).week).toBe(30);
});
