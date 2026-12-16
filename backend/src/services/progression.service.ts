import pool from '../db/connect.js';
import { env } from '../config/env.js';
import {
  advanceReps,
  applySchemeIncrement,
  isExcludedFromAutoProgression,
  qualifiesForProgression,
  resolveAccessoryReps,
  weightScheme,
} from './progression-helpers.js';
import { resolveUnit } from './equipment-units.service.js';
import type { SetLogForGate } from './progression-helpers.js';
import type { Exercise } from '../domain/types.js';
import {
  rotateOneExercise,
  type RotationRecord,
} from './exercise-rotation.service.js';
import { notifyUser } from './notification.service.js';
import {
  completeCycle,
  LAST_PROGRAM_WEEK,
  noteLastWeekStarted,
  type CycleEndNotice,
} from './program-cycle.service.js';
import { sendCycleEndEmail } from './email.service.js';
import logger from '../utils/logger.js';

export interface ProgressionResult {
  athleteId: string;
  fromWeek: number;
  toWeek: number;
  compliance: number;
  weightsBumped: BumpRecord[];
  rotation: RotationRecord | null;
  status: 'success' | 'skipped';
}

export interface BumpRecord {
  exercise_id: number;
  scheme: 'normal' | 'dropset';
  from_kg: number | null;
  to_kg: number | null;
  reps_from: string | null;
  reps_to: string;
}

export async function runWeeklyProgressionForAthlete(
  athleteId: string
): Promise<ProgressionResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      athleteId,
    ]);

    const stateR = await client.query<{
      current_week: number;
      active_skeleton_id: string | null;
      cycle_completed_at: Date | null;
    }>(
      `SELECT current_week, active_skeleton_id, cycle_completed_at
         FROM athlete_program_state WHERE athlete_id = $1
         FOR UPDATE`,
      [athleteId]
    );
    const state = stateR.rows[0];
    // Ciclo terminado: espera que el coach apruebe la rutina nueva. Puede
    // repetir la semana 30, pero sin subir cargas ni volver a avisar.
    if (!state || !state.active_skeleton_id || state.cycle_completed_at) {
      await client.query('COMMIT');
      const week = state?.active_skeleton_id ? state.current_week : 0;
      return {
        athleteId,
        fromWeek: week,
        toWeek: week,
        compliance: 0,
        weightsBumped: [],
        rotation: null,
        status: 'skipped',
      };
    }
    const genderR = await client.query<{ gender: string }>(
      `SELECT gender FROM athlete_profiles WHERE user_id = $1`,
      [athleteId]
    );
    const resetReps = genderR.rows[0]?.gender === 'female' ? 4 : 6;
    const fromWeek = state.current_week;

    const accR = await client.query<
      Exercise & {
        slot_role: string;
        slot_reps: string | null;
      }
    >(
      `SELECT e.*, s.role AS slot_role, s.reps AS slot_reps
         FROM skeleton_slots s
         JOIN exercises e ON e.id = s.exercise_id
        WHERE s.skeleton_id = $1
        ORDER BY e.id, (s.reps IS NULL), s.day_of_week, s.slot_index`,
      [state.active_skeleton_id]
    );
    // Un ejercicio puede aparecer con dos esquemas (10x10x10 y 3x10): cada uno
    // lleva su propia carga y su propia escalera, así que se procesan por
    // separado. Dentro de cada bucket sigue ganando el primer slot del ORDER BY
    // (el que tiene reps explícitas, del día más temprano).
    const seen = new Set<string>();
    const accesorios = accR.rows
      .filter((r) => r.slot_role === 'accesorio')
      .map((r) => ({ ...r, scheme: weightScheme(r.slot_reps) }))
      .filter((r) => {
        const key = `${r.id}:${r.scheme}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

    const logsR = await client.query<{
      exercise_id: number;
      completed: boolean;
      reps: number | null;
      rpe: string | null;
      drop_index: number | null;
    }>(
      `SELECT exercise_id, completed, reps, rpe::float8::text AS rpe, drop_index
         FROM set_logs
        WHERE athlete_id = $1 AND week = $2
          AND logged_at >= COALESCE(
            (SELECT program_reset_at FROM athlete_program_state
              WHERE athlete_id = $1), '-infinity')`,
      [athleteId, fromWeek]
    );
    // Cada bucket de carga lleva su propia escalera, así que también sus
    // propias series: un drop_index NULL es serie recta, uno numerado es
    // dropset/superserie.
    const logsByKey = new Map<string, SetLogForGate[]>();
    for (const l of logsR.rows) {
      const scheme = l.drop_index == null ? 'normal' : 'dropset';
      const key = `${l.exercise_id}:${scheme}`;
      const arr = logsByKey.get(key) ?? [];
      arr.push({
        completed: l.completed,
        reps: l.reps,
        rpe: l.rpe === null ? null : Number(l.rpe),
        drop_index: l.drop_index,
      });
      logsByKey.set(key, arr);
    }

    const totalSets = logsR.rows.length;
    const completedSets = logsR.rows.filter((r) => r.completed).length;
    const compliance = totalSets === 0 ? 0 : completedSets / totalSets;

    const bumped: BumpRecord[] = [];
    for (const ex of accesorios) {
      if (isExcludedFromAutoProgression(ex.name, ex.muscle_group)) continue;
      const arr = logsByKey.get(`${ex.id}:${ex.scheme}`);
      if (!arr || arr.length === 0 || !arr.every((l) => l.completed)) continue;

      const wR = await client.query<{
        current_value: string | null;
        unit: string | null;
        current_reps_text: string | null;
      }>(
        `SELECT COALESCE(current_value, current_weight_kg)::text AS current_value,
                unit, current_reps_text
           FROM athlete_exercise_weights
          WHERE athlete_id = $1 AND exercise_id = $2 AND scheme = $3`,
        [athleteId, ex.id, ex.scheme]
      );
      const w = wR.rows[0];
      if (!w) continue;

      const threshold = ex.rep_cycle_threshold ?? 12;
      const currentReps = resolveAccessoryReps(
        ex.slot_reps,
        w.current_reps_text,
        '8'
      );
      // No alcanza con marcar las series como hechas: el contador de reps de
      // cada serie tiene que llegar al objetivo y el RPE caer en [6, 8].
      if (!qualifiesForProgression(arr, currentReps)) continue;

      const adv = advanceReps(currentReps, { threshold, resetReps });

      // Resolve unit before the bump: dropset kg uses a 2.5 plate, ladrillos +1.
      const unit = w.unit ?? (await resolveUnit(athleteId, ex.equipment, ex.id));

      let newWeight: number | null =
        w.current_value === null ? null : Number(w.current_value);
      if (adv.bumpWeight && newWeight !== null) {
        newWeight = applySchemeIncrement(newWeight, ex, ex.scheme, unit);
      }

      await client.query(
        `UPDATE athlete_exercise_weights
            SET current_weight_kg = $1,
                current_value = $1,
                unit = $2,
                current_reps_text = $3,
                updated_at = NOW(),
                updated_by = 'progression_cron'
          WHERE athlete_id = $4 AND exercise_id = $5 AND scheme = $6`,
        [newWeight, unit, adv.newReps, athleteId, ex.id, ex.scheme]
      );

      bumped.push({
        exercise_id: ex.id,
        scheme: ex.scheme,
        from_kg: w.current_value === null ? null : Number(w.current_value),
        to_kg: newWeight,
        reps_from: currentReps,
        reps_to: adv.newReps,
      });
    }

    let toWeek = fromWeek;
    let cycleNotice: CycleEndNotice | null = null;
    const weekDone = compliance >= env.COMPLIANCE_THRESHOLD;
    if (weekDone && fromWeek === LAST_PROGRAM_WEEK) {
      cycleNotice = await completeCycle(client, athleteId);
    } else if (weekDone) {
      toWeek = fromWeek + 1;
      const nextCfg = await client.query<{
        is_rm_test: boolean;
        is_amrap: boolean;
      }>(
        `SELECT is_rm_test, is_amrap FROM periodization_config WHERE week_number = $1`,
        [toWeek]
      );
      const blocking = !!(
        nextCfg.rows[0]?.is_rm_test || nextCfg.rows[0]?.is_amrap
      );
      await client.query(
        `UPDATE athlete_program_state
            SET current_week = $1,
                last_week_advanced_at = NOW(),
                rm_test_blocking = $2
          WHERE athlete_id = $3`,
        [toWeek, blocking, athleteId]
      );
      if (toWeek === LAST_PROGRAM_WEEK) {
        cycleNotice = await noteLastWeekStarted(client, athleteId);
      }
    }

    // Variación cada 2 semanas de programa: al entrar a la semana 3, 5, 7…
    // Savepoint: un fallo de rotación no puede abortar la progresión.
    let rotation: RotationRecord | null = null;
    if (toWeek > fromWeek && toWeek >= 3 && toWeek % 2 === 1) {
      await client.query('SAVEPOINT exercise_rotation');
      try {
        rotation = await rotateOneExercise(
          client,
          athleteId,
          state.active_skeleton_id,
          toWeek
        );
        await client.query('RELEASE SAVEPOINT exercise_rotation');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT exercise_rotation');
        logger.error(
          { err, athleteId },
          'exercise rotation failed; progression continues'
        );
        rotation = null;
      }
    }

    await client.query(
      `INSERT INTO progression_runs
         (athlete_id, from_week, to_week, compliance, weights_bumped, status)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'success')`,
      [athleteId, fromWeek, toWeek, compliance, JSON.stringify(bumped)]
    );

    await client.query('COMMIT');
    if (cycleNotice) {
      void sendCycleEndEmail(cycleNotice).catch((err) =>
        logger.error({ err, athleteId }, 'cycle end email failed')
      );
    }
    if (rotation) {
      void notifyUser(athleteId, 'exercise_rotated', {
        from: rotation.from_name,
        to: rotation.to_name,
      }).catch((err) =>
        logger.warn({ err, athleteId }, 'exercise_rotated push failed')
      );
    }
    return {
      athleteId,
      fromWeek,
      toWeek,
      compliance,
      weightsBumped: bumped,
      rotation,
      status: 'success',
    };
  } catch (e) {
    await client.query('ROLLBACK');
    logger.error({ err: e, athleteId }, 'progression failed for athlete');
    throw e;
  } finally {
    client.release();
  }
}

export async function runWeeklyProgressionForAll(): Promise<void> {
  // Saltea a quien ya cerró la semana entrenándola completa (finishSession
  // corre esta misma progresión). Sin este filtro el cron del domingo le subía
  // una segunda semana contando el compliance de los días que ya lleva de la
  // semana nueva, y se le comía días de programa.
  const { rows } = await pool.query<{ athlete_id: string }>(
    `SELECT athlete_id FROM athlete_program_state
      WHERE active_skeleton_id IS NOT NULL
        AND (last_week_advanced_at IS NULL
             OR last_week_advanced_at < NOW() - INTERVAL '6 days')`
  );
  for (const r of rows) {
    try {
      await runWeeklyProgressionForAthlete(r.athlete_id);
    } catch (e) {
      logger.error(
        { err: e, athleteId: r.athlete_id },
        'progression cron error'
      );
    }
  }
}
