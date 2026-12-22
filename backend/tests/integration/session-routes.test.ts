import { jest } from '@jest/globals';

jest.unstable_mockModule('../../src/services/mailer/index.js', () => {
  const send = jest.fn();
  return { sendMail: send, __mockSend: send };
});

const { resetDatabase, ensureMigrated, closePool } = await import('./helpers/test-db.js');
const { createAdmin, createAthlete } = await import('./helpers/fixtures.js');
const { createPendingSkeleton, approveSkeleton } = await import('../../src/services/skeleton.service.js');
const { signToken } = await import('../../src/middleware/auth.js');
const { getLoggedSessions } = await import('../../src/services/logged-sessions.service.js');
const poolMod = await import('../../src/db/connect.js');
const pool = poolMod.default;
const requestMod = await import('supertest');
const request = requestMod.default;
const { default: app } = await import('../../src/app.js');
const { randomUUID } = await import('crypto');

beforeAll(async () => { await ensureMigrated(); });
beforeEach(async () => { await resetDatabase(); });
afterAll(async () => { await closePool(); });

async function setup() {
  const coach = await createAdmin();
  const ath = await createAthlete(coach);
  const p = await pool.query<{ id: number }>(
    `SELECT id FROM exercises WHERE is_principal = TRUE LIMIT 1`,
  );
  const ai = {
    rationale: 'r',
    days: [1, 2, 3, 4].map((d) => ({
      day_index: d, focus: 'd',
      slots: [{ slot_index: 1, exercise_id: p.rows[0].id, role: 'principal' as const, notes: null, series: null, reps: null, descanso: null }],
    })),
  };
  const sk = await createPendingSkeleton(
    { athleteId: ath, generationPrompt: {}, generationRationale: '' }, ai,
  );
  await approveSkeleton(sk.skeletonId, coach);
  await pool.query(
    `UPDATE athlete_program_state SET current_week = 3 WHERE athlete_id = $1`,
    [ath],
  );
  return { ath, principalId: p.rows[0].id, tok: signToken({ id: ath, role: 'athlete' }) };
}

it('POST /api/sessions 201 + GET /active returns it', async () => {
  const { tok } = await setup();
  const r = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 1, client_id: randomUUID() });
  expect(r.status).toBe(201);
  expect(r.body.sessionId).toBeTruthy();

  const g = await request(app).get('/api/sessions/active')
    .set('Authorization', `Bearer ${tok}`);
  expect(g.body.session.id).toBe(r.body.sessionId);
});

it('POST /api/sessions/:id/sets 201 + idempotent 200 on dup client_id', async () => {
  const { tok, principalId } = await setup();
  const sess = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 1, client_id: randomUUID() });
  const cid = randomUUID();
  const r1 = await request(app).post(`/api/sessions/${sess.body.sessionId}/sets`)
    .set('Authorization', `Bearer ${tok}`)
    .send({
      exercise_id: principalId, set_index: 1, value: 80, unit: 'kg', reps: 8,
      completed: true, rpe: 7, client_id: cid,
      client_ts: new Date().toISOString(),
    });
  expect(r1.status).toBe(201);
  const r2 = await request(app).post(`/api/sessions/${sess.body.sessionId}/sets`)
    .set('Authorization', `Bearer ${tok}`)
    .send({
      exercise_id: principalId, set_index: 1, value: 80, unit: 'kg', reps: 8,
      completed: true, rpe: 7, client_id: cid,
      client_ts: new Date().toISOString(),
    });
  expect(r2.status).toBe(200);
});

it('PATCH /api/sessions/:id/finish returns summary', async () => {
  const { tok, principalId } = await setup();
  const sess = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 1, client_id: randomUUID() });
  await request(app).post(`/api/sessions/${sess.body.sessionId}/sets`)
    .set('Authorization', `Bearer ${tok}`)
    .send({
      exercise_id: principalId, set_index: 1, value: 80, unit: 'kg', reps: 8,
      completed: true, client_id: randomUUID(),
      client_ts: new Date().toISOString(),
    });
  const fin = await request(app).patch(`/api/sessions/${sess.body.sessionId}/finish`)
    .set('Authorization', `Bearer ${tok}`)
    .send({ fatigue_rating: 'normal' });
  expect(fin.status).toBe(200);
  expect(fin.body.summary.setsCompleted).toBe(1);
});

it('PATCH /finish stores the athlete note and serves it back to the coach', async () => {
  const { ath, tok, principalId } = await setup();
  const sess = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 1, client_id: randomUUID() });
  await request(app).post(`/api/sessions/${sess.body.sessionId}/sets`)
    .set('Authorization', `Bearer ${tok}`)
    .send({
      exercise_id: principalId, set_index: 1, value: 80, unit: 'kg', reps: 8,
      completed: true, client_id: randomUUID(),
      client_ts: new Date().toISOString(),
    });
  const fin = await request(app).patch(`/api/sessions/${sess.body.sessionId}/finish`)
    .set('Authorization', `Bearer ${tok}`)
    .send({ fatigue_rating: 'normal', note: '  No me animé a tirar el RM  ' });
  expect(fin.status).toBe(200);

  const logged = await getLoggedSessions(ath, 5);
  expect(logged[0].note).toBe('No me animé a tirar el RM');
});

it('PATCH /finish leaves the note null when it is omitted or blank', async () => {
  const { ath, tok } = await setup();
  const sess = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 1, client_id: randomUUID() });
  const fin = await request(app).patch(`/api/sessions/${sess.body.sessionId}/finish`)
    .set('Authorization', `Bearer ${tok}`)
    .send({ fatigue_rating: 'suave', note: '   ' });
  expect(fin.status).toBe(200);

  const logged = await getLoggedSessions(ath, 5);
  expect(logged[0].note).toBeNull();
});

it('POST /api/sessions ignores the client day and starts the pending one', async () => {
  // Regression (bug: día repetido): a stale home screen used to send an
  // already-finished day and the server duplicated it. The day sent by the
  // client is now ignored — the server always starts its own next pending day.
  const { tok } = await setup();
  const r = await request(app).post('/api/sessions')
    .set('Authorization', `Bearer ${tok}`)
    .send({ day_of_week: 3, client_id: randomUUID() });
  expect(r.status).toBe(201);
  expect(r.body.expectedDay).toBe(1);
});

describe('DELETE /api/sessions/:id', () => {
  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });
  const start = (tok: string) =>
    request(app).post('/api/sessions').set(auth(tok))
      .send({ day_of_week: 1, client_id: randomUUID() });
  const cancel = (tok: string, id: string) =>
    request(app).delete(`/api/sessions/${id}`).set(auth(tok));
  const logOne = (tok: string, id: string, exerciseId: number) =>
    request(app).post(`/api/sessions/${id}/sets`).set(auth(tok)).send({
      exercise_id: exerciseId, set_index: 1, value: 80, unit: 'kg', reps: 8,
      completed: true, client_id: randomUUID(),
      client_ts: new Date().toISOString(),
    });
  const counts = async (id: string) => {
    const r = await pool.query<{ sessions: number; sets: number }>(
      `SELECT (SELECT COUNT(*)::int FROM session_logs WHERE id = $1) AS sessions,
              (SELECT COUNT(*)::int FROM set_logs WHERE session_log_id = $1) AS sets`,
      [id],
    );
    return r.rows[0];
  };

  it('frees the day: drops session and sets, same day can start again', async () => {
    const { tok, principalId } = await setup();
    const s = await start(tok);
    expect((await logOne(tok, s.body.sessionId, principalId)).status).toBe(201);

    expect((await cancel(tok, s.body.sessionId)).status).toBe(204);
    expect(await counts(s.body.sessionId)).toEqual({ sessions: 0, sets: 0 });

    const active = await request(app).get('/api/sessions/active').set(auth(tok));
    expect(active.body.session).toBeNull();

    const again = await start(tok);
    expect(again.status).toBe(201);
    expect(again.body.expectedDay).toBe(s.body.expectedDay);
  });

  it('keeps a coach alert raised during the session', async () => {
    const { ath, tok } = await setup();
    const s = await start(tok);
    await pool.query(
      `INSERT INTO coach_alerts (athlete_id, coach_id, type, severity, session_log_id)
       SELECT $1, coach_id, 'sos_pain', 'red', $2
         FROM athlete_profiles WHERE user_id = $1`,
      [ath, s.body.sessionId],
    );
    expect((await cancel(tok, s.body.sessionId)).status).toBe(204);
    const a = await pool.query(
      `SELECT session_log_id FROM coach_alerts WHERE athlete_id = $1`, [ath],
    );
    expect(a.rows).toEqual([{ session_log_id: null }]);
  });

  it('rejects a set that arrives after the cancel', async () => {
    const { tok, principalId } = await setup();
    const s = await start(tok);
    expect((await cancel(tok, s.body.sessionId)).status).toBe(204);
    expect((await logOne(tok, s.body.sessionId, principalId)).status).toBe(404);
    expect((await counts(s.body.sessionId)).sets).toBe(0);
  });

  it('409 on a finished session, which stays', async () => {
    const { tok } = await setup();
    const s = await start(tok);
    await request(app).patch(`/api/sessions/${s.body.sessionId}/finish`)
      .set(auth(tok)).send({ fatigue_rating: 'normal' });
    const d = await cancel(tok, s.body.sessionId);
    expect(d.status).toBe(409);
    expect(d.body).toEqual({ error: 'already_finished' });
    expect((await counts(s.body.sessionId)).sessions).toBe(1);
  });

  it("404 on another athlete's session, which stays", async () => {
    const { tok } = await setup();
    const s = await start(tok);
    const other = signToken({
      id: await createAthlete(await createAdmin()), role: 'athlete',
    });
    const d = await cancel(other, s.body.sessionId);
    expect(d.status).toBe(404);
    expect(d.body).toEqual({ error: 'not_found' });
    expect((await counts(s.body.sessionId)).sessions).toBe(1);
  });
});
