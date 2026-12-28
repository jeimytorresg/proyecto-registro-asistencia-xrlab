-- Avisos de inasistencia: un aviso por estudiante que faltó a un día de su horario (para el estudiante)
-- y un resumen para su docente asignado y para los administradores.
-- Solo amplía el CHECK de `notifications.type`: se puede correr antes del deploy sin afectar lo que ya funciona.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
  'WEEKLY_HOURS_DEFICIT',
  'WEEKLY_HOURS_DEFICIT_DIGEST',
  'REMOTE_PROGRESS_SUBMITTED',
  'REMOTE_PROGRESS_REVIEWED',
  'SCHEDULE_CHANGED',
  'DAILY_ABSENCE',
  'DAILY_ABSENCE_DIGEST'
));
