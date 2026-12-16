-- 079_program_cycle_end.sql
-- Fin del ciclo de 30 semanas: alerta al coach y reinicio a la semana 1 al
-- aprobar la rutina nueva.

-- Cuándo terminó el atleta la semana 30. NULL = ciclo en curso. Mientras está
-- seteado, la próxima rutina que se apruebe arranca en la semana 1.
ALTER TABLE athlete_program_state
  ADD COLUMN IF NOT EXISTS cycle_completed_at TIMESTAMPTZ;

ALTER TABLE coach_alerts DROP CONSTRAINT IF EXISTS coach_alerts_type_check;
ALTER TABLE coach_alerts ADD CONSTRAINT coach_alerts_type_check
  CHECK (type IN (
    'sos_pain','sos_machine','rpe_flag','rm_skipped','rm_week_starting',
    'membership_expiring','membership_overdue',
    'sos_no_machine','program_reset','program_cycle_end'
  ));
