import type { PoolClient } from 'pg';
import { insertRegenJobIfIdle } from './skeleton-regen.service.js';

/** Última semana del plan. Al terminarla, el ciclo vuelve a la 1. */
export const LAST_PROGRAM_WEEK = 30;

export interface CycleEndNotice {
  coachEmail: string;
  athleteName: string;
  completed: boolean;
}

/**
 * Deja UNA alerta abierta de fin de ciclo para el coach: primero "entró a la
 * semana 30", después "la terminó". Corre en la transacción de la progresión y
 * devuelve los datos del mail, que se manda después del commit. Sin coach
 * asignado devuelve null.
 */
async function openCycleEndAlert(
  client: PoolClient,
  athleteId: string,
  completed: boolean
): Promise<CycleEndNotice | null> {
  const r = await client.query<{
    name: string;
    coach_id: string;
    email: string;
  }>(
    `SELECT ap.name, ap.coach_id, u.email
       FROM athlete_profiles ap
       JOIN users u ON u.id = ap.coach_id
      WHERE ap.user_id = $1`,
    [athleteId]
  );
  const row = r.rows[0];
  if (!row) return null;
  await resolveCycleEndAlerts(client, athleteId);
  await client.query(
    `INSERT INTO coach_alerts (athlete_id, coach_id, type, severity, payload)
     VALUES ($1, $2, 'program_cycle_end', 'yellow', $3::jsonb)`,
    [athleteId, row.coach_id, JSON.stringify({ completed })]
  );
  return { coachEmail: row.email, athleteName: row.name, completed };
}

async function resolveCycleEndAlerts(
  client: PoolClient,
  athleteId: string
): Promise<void> {
  await client.query(
    `UPDATE coach_alerts SET resolved_at = NOW()
      WHERE athlete_id = $1 AND type = 'program_cycle_end'
        AND resolved_at IS NULL`,
    [athleteId]
  );
}

export function noteLastWeekStarted(
  client: PoolClient,
  athleteId: string
): Promise<CycleEndNotice | null> {
  return openCycleEndAlert(client, athleteId, false);
}

/**
 * El atleta terminó la semana 30: marca el ciclo como completo y encola la
 * rutina nueva, que aparece en Pendientes para que el coach la revise. Si ya
 * había una pendiente, esa es la que va a reiniciar el ciclo.
 */
export async function completeCycle(
  client: PoolClient,
  athleteId: string
): Promise<CycleEndNotice | null> {
  await client.query(
    `UPDATE athlete_program_state SET cycle_completed_at = NOW()
      WHERE athlete_id = $1`,
    [athleteId]
  );
  await insertRegenJobIfIdle(client, athleteId);
  return openCycleEndAlert(client, athleteId, true);
}

/**
 * Al aprobar una rutina: si el ciclo anterior estaba completo, arranca el nuevo
 * en la semana 1. Conserva RM, cargas e historial. Los overrides semanales se
 * borran porque van por número de semana y reaparecerían en el ciclo nuevo.
 */
export async function restartCycleIfCompleted(
  client: PoolClient,
  athleteId: string,
  startDate: string
): Promise<void> {
  const r = await client.query(
    `UPDATE athlete_program_state
        SET current_week = 1,
            start_date = $2::date,
            rm_test_blocking = FALSE,
            last_week_advanced_at = NULL,
            program_reset_at = NOW(),
            cycle_completed_at = NULL
      WHERE athlete_id = $1 AND cycle_completed_at IS NOT NULL`,
    [athleteId, startDate]
  );
  if (!r.rowCount) return;
  await client.query(`DELETE FROM weekly_overrides WHERE athlete_id = $1`, [
    athleteId,
  ]);
  await resolveCycleEndAlerts(client, athleteId);
}
