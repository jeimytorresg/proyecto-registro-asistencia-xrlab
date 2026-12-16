# Plan de implementación: escáner multi-navegador, errores de dispositivo, horarios, alertas semanales y estudiantes a distancia (XRLab)

Raíz del repo: `C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab`. Abajo las rutas son relativas a esa raíz; las rutas absolutas de los archivos existentes que se reutilizan están al final. No implementé nada: solo leí el código y planifiqué.

## Resumen

Se proponen 8 fases, y cada una se puede mergear sola:

1. Fase 0: preparación.
2. Fase 1: registro de errores de dispositivo.
3. Fase 2: arreglo del escáner.
4. Fase 3: notificaciones y cron diario.
5. Fase 4: horarios.
6. Fase 5: entrada fuera de horario con observación.
7. Fase 6: modalidad a distancia y avances.
8. Fase 7: cierre semanal y reportes.

Las fases 1 y 2 van primero porque son urgentes y no dependen del resto. Además, la fase 1 sirve para comprobar en producción que el arreglo de la fase 2 funciona.

---

## 1. Lo que encontré en el código

**Escáner** (`apps/web/src/app/student/pages/student-home/student-home.ts`):
- Llama a `BrowserCodeReader.listVideoInputDevices()` antes de pedir permiso de cámara.
- Elige la cámara buscando `/back|rear|environment/` en el label y luego hace `decodeFromVideoDevice(deviceId)`.
- Revisé la librería (`node_modules/@zxing/browser/esm/readers/BrowserCodeReader.js`):
  - Si `deviceId` llega vacío, usa `facingMode: 'environment'`. Si no, usa `deviceId: { exact }` sin pedir resolución, así que la imagen sale en 640x480.
  - `playVideoOnLoadAsync` rechaza con `false`, que no es un `Error`. Si el video no arranca en 5 s, el usuario ve el mensaje genérico.
  - `prepareVideoElement` pone `muted` con `setAttribute`, y Angular hace lo mismo con el atributo estático. Por eso la propiedad `video.muted` queda en `false`.
- La entrada manual del token solo existe en desarrollo (`showDevTools`). El token mide unos 320 caracteres, así que escribirlo a mano no sirve como respaldo en producción.

**Causas descartadas al leer el código:**
- `vercel.json` y `apps/web/src/index.html` no tienen CSP ni `Permissions-Policy`. Solo `Referrer-Policy` y `nosniff`.
- `helmet()` (`apps/api/src/app.setup.ts`) se aplica solo a las respuestas JSON de la API, no al HTML del frontend.
- Vercel sirve por HTTPS.

**Backend que se reutiliza:**
- `APP_TIMEZONE` ya existe con valor por defecto `America/Guayaquil` (`apps/api/src/config/env.schema.ts`) y se usa en SQL como `at time zone`. **Zona horaria decidida: America/Guayaquil (UTC-5, sin horario de verano).**
- El tutor sale de la consulta privada `loadAssignedTeacher` de `apps/api/src/attendance/attendance.service.ts`: la última asignación activa del periodo.
- El alcance del docente ya está resuelto en `AdminAccessService.teacherIdFor` / `assertTeacherCanAccessStudent` (`apps/api/src/admin/admin-access.service.ts`).
- `MailService` (`apps/api/src/auth/mail.service.ts`) **no está exportado** por `AuthModule`. Sin `RESEND_API_KEY` registra un aviso y no lanza error, así que hoy no hay forma de saber si el correo salió.
- Ya existe un job manual: `POST /admin/jobs/void-incomplete-sessions` (`apps/api/src/admin/audit-logs.service.ts`).
- Las migraciones se corren con `database/scripts/run-sql.mjs`, que ejecuta todo el archivo como un único query, en una transacción implícita. Por eso en las tablas nuevas uso `TEXT + CHECK` y no `ENUM`: un `ALTER TYPE ... ADD VALUE` no se puede usar dentro de la misma transacción.
- Exportación a Excel: `apps/api/src/admin/attendance-export.service.ts`, con una hoja y autofiltro `A1:K1`.
- En el frontend, `ApiClientService` y `api-errors.ts` (`apps/web/src/app/core/...`) **pierden el `code`** del error y solo conservan el mensaje. Los flujos nuevos lo necesitan para reconocer `SCHEDULE_REQUIRED` y `OBSERVATION_REQUIRED`.
- Convenciones de la API:
  - Todas las escrituras son `POST`; el cliente web solo tiene `get`, `post` y `getBlob`.
  - Respuesta `{ ok, data, message, requestId }`.
  - `ZodBodyPipe` también se usa para validar los query params.
  - Los tests mockean `client.query` por regex (`attendance.service.spec.ts`).
  - Hay un umbral de cobertura del 80 % en `apps/api/jest.config.js`.

---

## 2. Supuestos tomados

1. **"El docente también puede fungir como admin".** Lo interpreto así: en estas funciones, el **docente tutor tiene las mismas facultades que el admin, pero solo sobre sus estudiantes asignados en el periodo activo**. Es el mismo patrón que ya usan `StudentsService` y `ManualRecordsService` con `assertTeacherCanAccessStudent`. En concreto puede:
   - revisar avances;
   - cambiar el horario (consume el único cambio del ciclo);
   - marcar la modalidad;
   - ver observaciones y reportes semanales.

   El panel de errores de cámara queda solo para ADMIN. En notificaciones: el tutor recibe un resumen de sus estudiantes y el admin un resumen global.
2. "Fuera de horario" en la entrada significa que **no existe un bloque ese día local con `inicio − 30 min ≤ hora de entrada < fin`**.
3. **La salida no se evalúa contra el horario**, por tres razones:
   - las horas cuentan igual;
   - la falta de horas ya la detecta la alerta semanal;
   - la salida ya exige escribir actividades, y pedir otra observación duplicaría la fricción.
4. **Sin horario declarado no se puede registrar la entrada.** La API responde `409 SCHEDULE_REQUIRED` y la pantalla del estudiante muestra primero el formulario de horario. Después de declararlo, el estudiante vuelve a escanear (el QR dura 15 s).
5. **La observación es obligatoria y se garantiza.** Si el estudiante cierra la app sin escribirla, queda pendiente. Al abrir la app se le pide, y la salida se rechaza (`422 OBSERVATION_REQUIRED`) mientras no la escriba.
6. La modalidad (`IN_PERSON` | `REMOTE`) se guarda en `students` y la cambian el ADMIN o el tutor. Un estudiante a distancia también puede escanear QR si va al laboratorio, y también declara horario, que es la base de sus horas esperadas.
7. Semana ISO de lunes a domingo, en America/Guayaquil. **Horas que cuentan:**
   - `duration_minutes` de las sesiones `COMPLETED`, `MANUAL_CREATED` y `MANUAL_CORRECTED`, según la fecha local de entrada;
   - más `approved_minutes` de los avances `APPROVED`, según su `work_date`.
8. **Horas esperadas de una semana:** suma de los bloques de cada día que cae dentro del periodo y que es igual o posterior a la fecha local en que se declaró el horario. Esto prorratea la semana de inicio y la de cierre. **Feriados: fuera de alcance.**
9. El reporte semanal es una **foto** tomada al cerrar. Si un avance se aprueba después, no se vuelve a notificar.
10. **Notificaciones:**
    - el estudiante recibe una notificación individual;
    - el tutor recibe un resumen por semana;
    - el admin recibe un resumen global.

    Esto cuida el límite del plan gratis de Resend: unos 100 correos al día.

---

## 3. Preguntas abiertas para confirmar con el cliente

Solo las que cambian el diseño:

1. ¿Llegar tarde dentro de un bloque cuenta como "fuera de horario"? Por ejemplo, entrar 9:50 en un bloque de 8:00 a 10:00. Si la respuesta es sí, la regla pasa a ser `|entrada − inicio| ≤ 30 min`. Es un cambio de una función pura.
2. ¿Hay un mínimo de horas semanales por tipo de práctica? Si lo hay, se agrega `practice_types.required_weekly_minutes` y se valida al declarar el horario. Sin ese mínimo, un estudiante puede declarar 1 hora y nunca recibir alertas.
3. Confirmar el supuesto 1: si el tutor puede aprobar avances y usar el único cambio de horario. Y si el ADMIN puede saltarse el límite de un cambio por ciclo en casos excepcionales.
4. Estudiantes a distancia: ¿declaran horario (propuesta) o solo una meta de horas por semana? ¿Existe la modalidad híbrida?
5. Cierre semanal: ¿lunes de madrugada, o un día de gracia (martes) para que el docente alcance a revisar los avances del fin de semana? Propuesta: 1 día de gracia.
6. Correo: ¿hay un dominio propio que se pueda verificar en Resend? Con `onboarding@resend.dev` Resend **solo envía al correo del dueño de la cuenta**. Sin dominio verificado, solo funcionan las notificaciones dentro de la app.
7. ¿El cron diario debe también anular automáticamente las entradas abiertas de días anteriores? Hoy se hace con un botón manual (`void-incomplete-sessions`).

---

## 4. Modelo de datos (migraciones nuevas)

Cada migración agrega su script en `database/package.json` (por ejemplo `"migrate:device-errors": "node scripts/run-sql.mjs migrations/0008_client_device_errors.sql"`), su alias en el `package.json` de la raíz (`database:migrate:device-errors`) y se suma a `database:migrate:all`. Los `ADD CONSTRAINT` sobre tablas existentes van dentro de bloques `DO $$ ... IF NOT EXISTS (select 1 from pg_constraint where conname = ...)` para que la migración se pueda volver a correr sin error.

### 0008_client_device_errors.sql (Fase 1)

Decisión: **tabla nueva, no `audit_logs`**. Razones:
- `audit_logs` registra acciones sobre entidades (`entity_id`); el listado del docente filtra por `attendance_sessions`.
- Los errores de dispositivo son telemetría con mucho volumen, columnas propias (user agent, plataforma, navegador) y un tiempo de retención propio.
- Mezclarlos ensuciaría la bitácora y haría más lentos sus filtros `ilike`.

```sql
CREATE TABLE IF NOT EXISTS client_device_errors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_profile_id UUID NOT NULL REFERENCES users_profiles(id),
  student_id UUID REFERENCES students(id),
  context TEXT NOT NULL,
  error_name TEXT NOT NULL,
  error_message TEXT,
  browser_family TEXT NOT NULL,
  user_agent TEXT,
  platform TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_device_error_context CHECK (context IN
    ('CAMERA_START','CAMERA_PLAY','CAMERA_SWITCH','QR_DECODER','QR_DECODE_TIMEOUT','IMAGE_DECODE','UNSUPPORTED_BROWSER')),
  CONSTRAINT ck_device_error_name CHECK (length(error_name) BETWEEN 1 AND 100),
  CONSTRAINT ck_device_error_message CHECK (error_message IS NULL OR length(error_message) <= 1000),
  CONSTRAINT ck_device_error_browser CHECK (length(browser_family) BETWEEN 1 AND 40),
  CONSTRAINT ck_device_error_ua CHECK (user_agent IS NULL OR length(user_agent) <= 500),
  CONSTRAINT ck_device_error_platform CHECK (platform IS NULL OR length(platform) <= 100),
  CONSTRAINT ck_device_error_details_size CHECK (pg_column_size(details) <= 4096)
);
CREATE INDEX IF NOT EXISTS ix_device_errors_created ON client_device_errors (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_device_errors_user_created ON client_device_errors (user_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_device_errors_name_created ON client_device_errors (error_name, created_at DESC);
```

### 0009_notifications_outbox_jobs.sql (Fase 3)

```sql
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES users_profiles(id),
  type TEXT NOT NULL CHECK (type IN (
    'SCHEDULE_OUT_OF_RANGE_OBSERVATION','WEEKLY_HOURS_DEFICIT','WEEKLY_HOURS_DEFICIT_DIGEST',
    'REMOTE_PROGRESS_SUBMITTED','REMOTE_PROGRESS_REVIEWED','SCHEDULE_CHANGED')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  link_path TEXT CHECK (link_path IS NULL OR (link_path LIKE '/%' AND length(link_path) <= 300)),
  entity_type TEXT,
  entity_id UUID,
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) <= 300),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ux_notifications_recipient_dedupe UNIQUE (recipient_user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS ix_notifications_unread ON notifications (recipient_user_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_notifications_recipient ON notifications (recipient_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_email CITEXT NOT NULL,
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  body_text TEXT NOT NULL CHECK (length(body_text) BETWEEN 1 AND 20000),
  template TEXT NOT NULL CHECK (length(template) <= 60),
  dedupe_key TEXT NOT NULL UNIQUE CHECK (length(dedupe_key) <= 300),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','FAILED','SKIPPED')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 500),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_email_outbox_due ON email_outbox (next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS ix_email_outbox_sent ON email_outbox (sent_at) WHERE status = 'SENT';

CREATE TABLE IF NOT EXISTS job_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('CRON','ADMIN')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','SUCCEEDED','FAILED')),
  summary JSONB,
  error TEXT CHECK (error IS NULL OR length(error) <= 1000)
);
CREATE INDEX IF NOT EXISTS ix_job_runs_name_started ON job_runs (job_name, started_at DESC);
-- Candado del job compatible con el pooler de Neon (PgBouncer en modo transacción, donde los advisory locks de sesión no son seguros):
CREATE UNIQUE INDEX IF NOT EXISTS ux_job_runs_one_running ON job_runs (job_name) WHERE status = 'RUNNING';
```

### 0010_student_schedules.sql (Fase 4)

```sql
CREATE TABLE IF NOT EXISTS student_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_period_id UUID NOT NULL REFERENCES academic_periods(id),
  weekly_minutes INTEGER NOT NULL CHECK (weekly_minutes BETWEEN 30 AND 4200),
  declared_by_user_id UUID NOT NULL REFERENCES users_profiles(id),
  declared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  change_count SMALLINT NOT NULL DEFAULT 0 CHECK (change_count BETWEEN 0 AND 1),
  last_changed_by_user_id UUID REFERENCES users_profiles(id),
  last_changed_at TIMESTAMPTZ,
  last_change_reason TEXT CHECK (last_change_reason IS NULL OR length(trim(last_change_reason)) BETWEEN 5 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ux_student_schedule_period UNIQUE (student_id, academic_period_id),
  CONSTRAINT ck_schedule_change_consistency CHECK ((change_count = 0) = (last_changed_at IS NULL))
);

CREATE TABLE IF NOT EXISTS student_schedule_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES student_schedules(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7), -- ISO: 1 = lunes
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  CONSTRAINT ck_block_order CHECK (end_time > start_time),
  CONSTRAINT ck_block_min_length CHECK (end_time - start_time >= interval '30 minutes'),
  CONSTRAINT ux_block_start UNIQUE (schedule_id, day_of_week, start_time)
);
CREATE INDEX IF NOT EXISTS ix_schedule_blocks_schedule_day ON student_schedule_blocks (schedule_id, day_of_week, start_time);

DROP TRIGGER IF EXISTS trg_student_schedules_updated_at ON student_schedules;
CREATE TRIGGER trg_student_schedules_updated_at BEFORE UPDATE ON student_schedules
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

- El solapamiento de bloques se valida en el servicio.
- Opcional, como segunda defensa: `CREATE EXTENSION btree_gist` + `EXCLUDE USING gist (schedule_id WITH =, day_of_week WITH =, tsrange(date '2000-01-01' + start_time, date '2000-01-01' + end_time) WITH &&)`. Neon soporta `btree_gist`.
- Los bloques no pueden cruzar la medianoche.

### 0011_attendance_schedule_check.sql (Fase 5)

```sql
ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS entry_within_schedule BOOLEAN,      -- NULL = no evaluada (manual, histórica)
  ADD COLUMN IF NOT EXISTS schedule_observation TEXT,
  ADD COLUMN IF NOT EXISTS schedule_observation_at TIMESTAMPTZ;
-- (dentro de bloques DO para que se pueda volver a correr)
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_len
  CHECK (schedule_observation IS NULL OR length(trim(schedule_observation)) BETWEEN 10 AND 2000);
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_only_outside
  CHECK (schedule_observation IS NULL OR entry_within_schedule = false);
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_at
  CHECK ((schedule_observation IS NULL) = (schedule_observation_at IS NULL));
CREATE INDEX IF NOT EXISTS ix_attendance_pending_observation ON attendance_sessions (student_id)
  WHERE entry_within_schedule = false AND schedule_observation IS NULL;
CREATE INDEX IF NOT EXISTS ix_attendance_outside_schedule ON attendance_sessions (academic_period_id, entry_at DESC)
  WHERE entry_within_schedule = false;
```

### 0012_remote_progress.sql (Fase 6)

```sql
ALTER TABLE students ADD COLUMN IF NOT EXISTS attendance_modality TEXT NOT NULL DEFAULT 'IN_PERSON';
ALTER TABLE students ADD CONSTRAINT ck_students_modality CHECK (attendance_modality IN ('IN_PERSON','REMOTE')); -- en bloque DO

CREATE TABLE IF NOT EXISTS remote_progress_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_period_id UUID NOT NULL REFERENCES academic_periods(id),
  teacher_id UUID REFERENCES teachers(id),                  -- tutor al momento de enviarlo
  work_date DATE NOT NULL,                                  -- fecha local del trabajo
  declared_minutes INTEGER NOT NULL CHECK (declared_minutes BETWEEN 15 AND 720),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 10 AND 4000),
  evidence_url TEXT CHECK (evidence_url IS NULL OR (evidence_url ~ '^https://' AND length(evidence_url) <= 500)),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN')),
  approved_minutes INTEGER CHECK (approved_minutes IS NULL OR approved_minutes BETWEEN 0 AND declared_minutes),
  reviewed_by_user_id UUID REFERENCES users_profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_comment TEXT CHECK (review_comment IS NULL OR length(trim(review_comment)) BETWEEN 5 AND 2000),
  created_by_user_id UUID NOT NULL REFERENCES users_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_remote_progress_state CHECK (
    (status IN ('PENDING','WITHDRAWN') AND reviewed_at IS NULL AND approved_minutes IS NULL)
    OR (status = 'APPROVED' AND reviewed_at IS NOT NULL AND approved_minutes IS NOT NULL)
    OR (status = 'REJECTED' AND reviewed_at IS NOT NULL AND approved_minutes IS NULL AND review_comment IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_remote_progress_student_date ON remote_progress_entries (student_id, work_date);
CREATE INDEX IF NOT EXISTS ix_remote_progress_teacher_status ON remote_progress_entries (teacher_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_remote_progress_period_status ON remote_progress_entries (academic_period_id, status, work_date);
-- trigger set_updated_at como en 0001
```

### 0013_weekly_hour_reports.sql (Fase 7)

```sql
CREATE TABLE IF NOT EXISTS weekly_hour_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_period_id UUID NOT NULL REFERENCES academic_periods(id),
  teacher_id UUID REFERENCES teachers(id),
  week_start DATE NOT NULL,
  expected_minutes INTEGER NOT NULL CHECK (expected_minutes > 0),
  attended_minutes INTEGER NOT NULL CHECK (attended_minutes >= 0),
  remote_approved_minutes INTEGER NOT NULL DEFAULT 0 CHECK (remote_approved_minutes >= 0),
  remote_pending_minutes INTEGER NOT NULL DEFAULT 0 CHECK (remote_pending_minutes >= 0),
  deficit_minutes INTEGER GENERATED ALWAYS AS
    (GREATEST(expected_minutes - attended_minutes - remote_approved_minutes, 0)) STORED,
  job_run_id UUID REFERENCES job_runs(id),
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_week_start_monday CHECK (extract(isodow FROM week_start) = 1),
  CONSTRAINT ux_weekly_report_student_week UNIQUE (student_id, week_start)   -- idempotencia del cierre
);
CREATE INDEX IF NOT EXISTS ix_weekly_reports_period_week ON weekly_hour_reports (academic_period_id, week_start DESC);
CREATE INDEX IF NOT EXISTS ix_weekly_reports_teacher_week ON weekly_hour_reports (teacher_id, week_start DESC);
CREATE INDEX IF NOT EXISTS ix_weekly_reports_deficit ON weekly_hour_reports (week_start DESC) WHERE deficit_minutes > 0;
```

---

## 5. Fases de implementación

Cada fase va en su propio PR desde una rama nueva (por ejemplo `feat/horarios-y-avances`, con sub-ramas por fase). Se trabaja con TDD (RED → GREEN → refactor), cobertura de 80 % o más y revisión con `code-reviewer` y `security-reviewer` al final de cada fase. Commits conventional en español.

### Fase 0 — Preparación (complejidad S, riesgo bajo)

1. **El código de error llega al frontend** (`apps/web/src/app/core/http/api-errors.ts`, `apps/web/src/app/core/services/api-client.service.ts`)
   - Agregar `export class ApiRequestError extends Error { constructor(message, readonly code: string | null, readonly status: number) }` y `apiErrorCode(error)`, que lee `error.error.code`.
   - `ApiClientService.get/post/getBlob` lanzan `ApiRequestError`.
   - Sigue siendo un `Error`, así que los `catch` que ya existen siguen funcionando.
   - Tests: ampliar `auth.interceptor.spec.ts` y agregar `api-errors.spec.ts`.
2. **`MailModule` exportado** (`apps/api/src/mail/mail.module.ts`, mover `mail.service.ts` y crear su spec, que ya figuraba como pendiente)
   - `AuthModule` importa `MailModule`.
   - Agregar `isConfigured(): boolean`.
   - `send()` devuelve `Promise<'SENT' | 'SKIPPED_NO_PROVIDER'>` en vez de `void`, para que el outbox sepa si el correo salió.
3. **Contexto académico compartido** (`apps/api/src/common/academic-context.repository.ts`)
   - Sacar de `AttendanceService` `loadActivePeriod` y `loadAssignedTeacher`, y agregar `findTutor(client, studentId, periodId)` (devuelve `teacherId`, `userProfileId`, `email` y nombre) y `findActiveAdmins(client)`.
   - Lo usan attendance, horarios, avances y notificaciones.
   - Los tests actuales de attendance deben seguir verdes sin cambiarlos.
4. **Separar `AttendanceService`** (`apps/api/src/attendance/attendance-context.repository.ts`): mover `loadQrContext`, `loadStudent`, `insertQrUsage` y `assertExpiredQrHasRecentExitIntent` para que el servicio quede chico antes de agregarle lógica.
- Commit: `refactor: código de error en el cliente web, MailModule y contexto académico compartido`.

### Fase 1 — Registro de errores de dispositivo (complejidad S-M, riesgo bajo)

**Backend** (`apps/api/src/device-errors/`):
- `device-errors.schemas.ts`. Esquema Zod `deviceErrorSchema`:
  ```
  { context: enum(CONTEXTS), errorName: string.trim 1..100, errorMessage?: string ≤1000,
    occurredAt: z.iso.datetime({ offset: true }),
    client: { userAgent ≤500, platform? ≤100, language? ≤35, timezone? ≤100, secureContext: boolean,
              standalone: boolean, hasMediaDevices: boolean, hasBarcodeDetector: boolean,
              inAppBrowser: boolean, permissionState?: enum('granted','denied','prompt','unknown'),
              cameraLabel? ≤200, cameraCount?: int 0..20,
              videoSettings?: { width?: int, height?: int, facingMode? ≤20, frameRate?: number } } }
  ```
  Se usa `.strict()` para rechazar campos extra.
- `browser-family.ts`: función pura `browserFamily(userAgent)`. Devuelve `Chrome Android | Chrome desktop | Safari iOS | Chrome iOS | Safari macOS | Firefox | Edge | Samsung Internet | In-app (WhatsApp/Instagram/Facebook) | Otro`.
- `device-errors.repository.ts`:
  - `countRecent(userProfileId, sinceMinutes)`;
  - `insert(...)`;
  - `list(filters)` con paginación y el mismo patrón `add()`/`tz()` de `audit-logs.service.ts`;
  - `summary(filters)`: `group by error_name, context, browser_family`;
  - `deleteOlderThan(days)`.
- `device-errors.service.ts`:
  - Busca el estudiante por `user_profile_id`.
  - Tope en base: 30 registros por usuario por hora. Si se supera, responde `{ stored: false }` sin dar error, para no romper la pantalla.
  - Registra `request_id`.
- `device-errors.controller.ts`: `POST /api/telemetry/device-errors`.
  - `@Auth('STUDENT')`, `@Throttle({ default: { limit: 10, ttl: 60_000 } })`, `@HttpCode(202)`.
  - Responde `{ stored: boolean }`.
- `device-errors-admin.controller.ts`, ambos con `@Auth('ADMIN')`:
  - `GET /api/admin/device-errors` con query `{ errorName?, context?, browserFamily?, studentEmail?, dateFrom?, dateTo?, limit≤100, offset }`. Responde `PageResult<DeviceErrorRow>` (`PageResult` está en `admin/admin.types.ts`).
  - `GET /api/admin/device-errors/summary` con query `{ dateFrom?, dateTo? }`. Responde `[{ errorName, context, browserFamily, count, lastAt }]`.
- `device-errors.module.ts`, registrado en `app.module.ts`.

**Frontend:**
- `apps/web/src/app/core/services/device-error-reporter.service.ts`
  - `report(context, error, extras)`: no espera la respuesta.
  - Evita duplicados en la misma página (mismo `context` + `errorName`, máximo 5 por sesión).
  - Si el envío falla, se descarta a propósito y se deja comentado por qué: es telemetría y no debe bloquear al estudiante.
- `apps/web/src/app/core/models/device-error.models.ts`.
- `apps/web/src/app/core/services/admin-device-errors.service.ts`.
- `apps/web/src/app/admin/pages/admin-device-errors/` (`.ts` y `.html`):
  - tabla resumen por navegador y error, y listado con filtros;
  - ruta `/admin/device-errors` con `roleGuard(['ADMIN'])` en `app.routes.ts`;
  - ítem en `NAV` de `admin-shell.ts` ("Errores de cámara", `adminOnly`).
- Conectar el reporter al escáner actual, en el `catch` de `startScanner`. Así la telemetría junta datos aunque la Fase 2 todavía no esté.

**Tests:**
- Specs de schemas (tamaños, `strict`), de `browserFamily` (tabla de user agents reales), de servicio (tope, `stored:false`), de controladores y del repositorio (SQL por regex).
- Web: spec del reporter con `HttpTestingController` y spec de la página.

**Riesgos:**
- El user agent es un dato personal liviano: retención de 90 días (lo borra el cron de la Fase 3) y visible solo para ADMIN.
- Abuso del endpoint: lo frenan el throttle, el tope en base y los CHECK de tamaño.

- Commit: `feat: registro de errores de cámara del estudiante y vista en el panel`.

### Fase 2 — Escáner compatible con todos los navegadores (complejidad M, riesgo medio)

**Hipótesis ordenadas, con cómo confirmarlas.** El primer paso es depurar en un dispositivo real: `chrome://inspect` en Android y Web Inspector de Safari en iOS; para iOS se necesita una Mac.

| # | Hipótesis | Navegadores | Cómo confirmarla |
|---|---|---|---|
| H1 | `enumerateDevices()` antes del permiso devuelve una lista vacía o sin labels, y el código lanza "No encontramos una cámara" **sin llegar a pedir permiso** | Safari iOS y Chrome iOS (WebKit) | El mensaje aparece y nunca sale el aviso de permiso |
| H2 | Con el permiso ya concedido, el regex `back` elige la **primera** cámara trasera, que en teléfonos con varias cámaras puede ser la gran angular, el tele o la de profundidad (foco fijo). Además `deviceId: exact` sin resolución da 640x480. La cámara abre pero **nunca decodifica y no muestra error** | Chrome Android | Se ve la imagen pero no lee el QR; el `cameraLabel` en la telemetría |
| H3 | `video.muted` queda en `false` (el atributo se pone con `setAttribute`) y el gesto del usuario se pierde tras el aviso de permiso. `play()` se bloquea, zxing espera 5 s y rechaza con `false`, y el usuario ve el mensaje genérico | Safari iOS y macOS | Error con nombre `PLAY_BLOCKED` en la telemetría |
| H4 | El permiso quedó bloqueado en la configuración del sitio | Chrome | `NotAllowedError`; es configuración, no código |
| H5 | Navegadores dentro de apps (WhatsApp, Instagram) sin `getUserMedia` | Todos | `hasMediaDevices: false`, `inAppBrowser: true` |

**Cambios** (carpeta nueva `apps/web/src/app/student/scanner/`):
1. `browser-support.ts` (función pura y testeable): `detectScannerSupport(nav, win)` devuelve `{ secureContext, hasGetUserMedia, inAppBrowser, hasBarcodeDetector, isIOS }`. Si falta algo, la pantalla muestra un mensaje específico, por ejemplo: "Abre XRLAB en Chrome o Safari, no dentro de WhatsApp".
2. `camera-errors.ts` (función pura): `classifyCameraError(error: unknown): { code, name, userMessage }`.
   - `NotAllowedError`/`PermissionDeniedError` → `PERMISSION_DENIED`, con instrucciones por navegador.
   - `NotFoundError`/`DevicesNotFoundError` → `NO_CAMERA`.
   - `NotReadableError`/`TrackStartError` → `CAMERA_BUSY` ("cierra otras apps que usen la cámara").
   - `OverconstrainedError`/`ConstraintNotSatisfiedError` → `CONSTRAINTS`.
   - `SecurityError` → `INSECURE_CONTEXT`.
   - `AbortError` → `ABORTED`.
   - `TypeError` → `UNSUPPORTED`.
   - `false` o rechazo de `play()` → `PLAY_BLOCKED`.
   - Cualquier otro → `UNKNOWN`.
3. `barcode-detector.d.ts`: declaración mínima de `BarcodeDetector`, que no está en `lib.dom` de TypeScript 5.9.
4. `qr-camera-scanner.ts`, servicio con alcance de componente (`providers: [QrCameraScanner]`):
   - `start(video, onToken)`:
     1. Revisa el soporte.
     2. Pide la cámara **primero**, sin enumerar antes: `getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })`. Si falla con `OverconstrainedError`, reintenta con `{ video: true }`.
     3. Prepara el video: `video.muted = true; video.playsInline = true; video.setAttribute('playsinline', ''); video.srcObject = stream; await video.play()`.
     4. Decodificador: si existe `BarcodeDetector` y `getSupportedFormats()` incluye `qr_code` (Chrome Android, Chrome en macOS y ChromeOS), usa un bucle `requestVideoFrameCallback`/`setTimeout` de 200 ms con `detector.detect(video)`. Si no, `new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 150 }).decodeFromStream(stream, video, cb)`.
     5. Ya con permiso, `enumerateDevices()` trae los labels y se expone `cameras()`. "Cambiar cámara" usa `{ deviceId: { exact } }`.
     6. Si se puede, `track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] })`, y si falla no pasa nada.
   - `stop()`: detiene las pistas, limpia `srcObject` y cancela el bucle.
   - Watchdog: si a los 20 s con cámara activa no leyó nada, muestra una ayuda ("acerca o aleja el teléfono", botón "Cambiar cámara") y reporta `QR_DECODE_TIMEOUT` una vez, con `cameraLabel` y `videoSettings`.
   - `visibilitychange` oculto → `stop()`. iOS corta el stream al cambiar de app.
5. Respaldo para producción: **leer el QR desde una foto** con `<input type="file" accept="image/*" capture="environment">`. Se decodifica con `BarcodeDetector` sobre un `ImageBitmap` o con zxing `decodeFromImageUrl`. Funciona aun sin `getUserMedia`, por ejemplo en navegadores dentro de apps.
   - Aviso en la pantalla: el QR dura unos 15 s. Si vence, la API ya responde `QR_EXPIRED` y se vuelve a intentar.
   - El campo de token manual sigue solo en desarrollo.
6. Componente `apps/web/src/app/student/components/qr-scanner-panel/` (`.ts`, `.html`, `.scss`): cámara, visor, "Cambiar cámara", "Leer desde una foto" y mensajes. Emite `tokenScanned`. `student-home.ts` pierde toda la lógica de cámara y queda como orquestador.
7. `vercel.json`: agregar el header `Permissions-Policy: camera=(self), microphone=(), geolocation=()` en `"/(.*)"`. Así un cambio futuro de headers, como la plantilla `camera=()`, no rompe la cámara sin que nadie lo note.
8. Kiosko (opcional, `kiosk/pages/kiosk-home/kiosk-home.html`): texto de ayuda bajo el QR: "Usa Chrome o Safari; si la cámara falla, toca 'Leer desde una foto'".

**Tests:**
- Specs de `camera-errors` (todas las ramas), `browser-support` (tabla de user agents) y `qr-camera-scanner`, con `navigator.mediaDevices` simulado: reintento ante `Overconstrained`, ruta `BarcodeDetector` frente a zxing, watchdog con timers falsos y `stop`.
- Spec del panel en sus estados idle, activo, error y sin soporte.
- Matriz manual en dispositivos reales:
  - Chrome Android en un Samsung o Xiaomi con varias cámaras;
  - Samsung Internet;
  - Safari iOS 16, 17 y 18;
  - Chrome iOS;
  - Firefox Android;
  - Chrome y Edge en escritorio con webcam;
  - Safari macOS;
  - WhatsApp e Instagram (deben mostrar el mensaje y el respaldo por foto).
- E2E opcional (Fase 2b): Playwright con Chrome `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=qr.y4m`. Implica agregar Playwright al repo, que hoy no lo tiene.

**Riesgos:**
- Sin un iPhone y una Mac no se puede depurar iOS de verdad. Mitigación: la telemetría de la Fase 1.
- `BarcodeDetector` se comporta distinto según el navegador. Mitigación: zxing queda siempre como respaldo.

- Commit: `fix(web): escáner QR compatible con Chrome, Safari e iOS y lectura desde foto`.

### Fase 3 — Notificaciones en la app, cola de correo y cron diario (complejidad M, riesgo medio)

**Backend `apps/api/src/notifications/`:**
- `notifications.repository.ts`:
  - `insertMany(client, rows)` con `insert ... select from unnest(...) on conflict (recipient_user_id, dedupe_key) do nothing returning id`;
  - `listFor(userId, {unreadOnly, limit, offset})`;
  - `unreadCount`, `markRead(id, userId)` y `markAllRead(userId)`.
- `email-outbox.repository.ts`:
  - `enqueue(client, rows)` con `on conflict (dedupe_key) do nothing`.
  - `claimDue(limit)`: un `UPDATE ... SET status='SENDING', claimed_at=now() WHERE id IN (select id ... where status='PENDING' and next_attempt_at<=now() order by created_at limit $1 for update skip locked) RETURNING *`, en su propia transacción corta.
  - `markSent`, `markRetry` (backoff de 15 min, 1 h, 6 h y `FAILED` al cuarto intento), `markSkipped`, `releaseStale` (`SENDING` con más de 10 min vuelve a `PENDING`) y `countSentToday(tz)`.
- `email-outbox.processor.ts`:
  - `processDue({ limit, dailyLimit })`. Envía **fuera de transacción**, de a uno; con un pool de 2 no se puede retener una conexión durante el HTTP.
  - Sin proveedor configurado (`mail.isConfigured()` falso): marca `SKIPPED` con `last_error='RESEND_API_KEY no configurada'`. Las notificaciones en la app siguen siendo el canal principal.
  - `trySendNow(ids)`: envío inmediato, con su error capturado. Si falla, el correo queda `PENDING` para el cron.
  - Antes de enviar, quita los saltos de línea del asunto, porque viene con nombres de estudiantes.
- `notifications.service.ts`: fachada usada por los otros módulos, con `notify(client, { recipients, type, title, body, linkPath, entity, dedupeKey, email?: { template, subject, text } })`. Escribe la notificación en la app y el correo en la cola en la misma transacción del llamador.
- `templates/`: funciones puras de texto plano en español, cada una con su spec. Contenido mínimo: sin tokens ni datos innecesarios; los enlaces usan `APP_BASE_URL`.
  - `out-of-schedule-observation.template.ts`
  - `weekly-deficit-student.template.ts`
  - `weekly-deficit-digest.template.ts`
- `notifications.controller.ts`, con `@Auth()` para cualquier rol y siempre filtrado por `user.profile.id`:
  - `GET /api/notifications`, query `{ unreadOnly?: 'true'|'false', limit≤50, offset }`. Responde `{ rows, total, unread }`.
  - `GET /api/notifications/unread-count`. Responde `{ unread }`.
  - `POST /api/notifications/:id/read`. Responde `{ id, readAt }`; `404` si no pertenece al usuario.
  - `POST /api/notifications/read-all`. Responde `{ updated }`.

**Backend `apps/api/src/jobs/`:**
- `cron-secret.guard.ts`:
  - Exige `Authorization: Bearer <CRON_SECRET>`, comparado con `timingSafeEqual` sobre los hashes.
  - Sin `CRON_SECRET` configurada, responde `503 JOBS_DISABLED`.
  - Nunca registra el valor en los logs.
- `job-runs.repository.ts`:
  - `start(jobName, trigger)` inserta. Si choca con `ux_job_runs_one_running`, antes marca `FAILED` las corridas `RUNNING` de más de 15 min y reintenta una vez; si sigue ocupado, responde "ya en curso".
  - `finish(id, status, summary, error)`.
- `daily-job.service.ts`, orquestador. Cada paso va en su propio try/catch y queda en el `summary`:
  1. (Fase 7) `weeklyClose.closePendingWeeks()`.
  2. `outbox.releaseStale()` y luego `outbox.processDue({ limit: 50, dailyLimit: MAIL_DAILY_LIMIT })`.
  3. Limpieza: `client_device_errors` de más de 90 días, `auth_attempts` de más de 1 día (deuda anotada en `docs/MIGRACION-NEST.md`) y `notifications` leídas de más de 180 días.
  4. (Opcional, si se confirma la pregunta 7) `auditLogs.voidIncompleteSessions` con un actor de sistema.
- `jobs.controller.ts`:
  - `GET /api/jobs/daily` con `@UseGuards(CronSecretGuard)`. Vercel Cron envía GET con ese header. Responde `{ jobRunId, summary }`.
  - `POST /api/admin/jobs/daily` con `@Auth('ADMIN')`: disparo manual con el mismo servicio, para reprocesar o probar.
  - `GET /api/admin/jobs/last-runs` con `@Auth('ADMIN')`: lo usa el dashboard para mostrar "último cierre".
- `vercel.json`: `"crons": [{ "path": "/api/jobs/daily", "schedule": "0 6 * * *" }]`. Las 06:00 UTC son la 01:00 en Guayaquil.
  - En Hobby el cron corre como máximo una vez al día y Vercel no garantiza el minuto: puede correr en cualquier momento de esa hora.
  - Solo se ejecuta sobre el deploy de **producción**.
  - El `maxDuration: 60` que ya está alcanza.
- `env.schema.ts`: agregar `CRON_SECRET: z.string().min(32).optional()` y `MAIL_DAILY_LIMIT: z.coerce.number().int().min(1).max(10000).default(90)`, con sus tests en `env.schema.spec.ts`.

**Frontend:**
- `apps/web/src/app/core/models/notification.models.ts`.
- `apps/web/src/app/core/services/notifications.service.ts`:
  - signal `unread`;
  - `refresh()` en cada `NavigationEnd` y cada 120 s solo con la pestaña visible (`document.visibilityState`);
  - se detiene al hacer logout.
- `apps/web/src/app/shared/ui/notification-bell.ts`: campana con contador y lista desplegable; usa `cdkTrapFocus` como la hoja "Más" del shell. Va en `app.html` (barra superior) y en `admin-shell.html` (lateral y barra inferior).
- `apps/web/src/app/core/pages/notifications-page/`: ruta `/notifications` con `roleGuard(['ADMIN','TEACHER','STUDENT'])`, lista y "marcar todo como leído". Los enlaces usan `link_path`, que es una ruta interna validada; nunca se arma un href desde texto del usuario.

**Tests:**
- Repositorios: SQL y `on conflict`.
- Processor: con proveedor, sin proveedor, falla con backoff, tope diario y stale.
- Guard: sin secreto, secreto incorrecto, correcto, longitudes distintas.
- Job: un paso falla y el resto sigue; candado ocupado.
- Plantillas.
- Web: servicio con timers falsos y visibilidad, campana y página.
- Integración contra Postgres real: ver la sección 7.

**Riesgos:**
- Remitente de Resend sin verificar: ver la pregunta 6.
- Plan gratis de Resend: unos 100 correos por día y 3000 por mes. Mitigación: resúmenes semanales y `MAIL_DAILY_LIMIT`.
- Si el cron no corre, el último cierre queda visible en el dashboard y se puede disparar a mano.

- Commit: `feat: notificaciones en la app, cola de correo y job diario con Vercel Cron`.

### Fase 4 — Horario semanal del estudiante (complejidad M, riesgo medio)

**Backend `apps/api/src/schedules/`:**
- `schedule.types.ts`: `ScheduleBlock { dayOfWeek: 1..7; startTime: 'HH:MM'; endTime: 'HH:MM' }` y `StudentSchedule { id, periodId, weeklyMinutes, blocks, declaredAt, declaredBy, changeCount, changesRemaining, lastChangedAt, lastChangeReason }`.
- `schedule.schemas.ts`:
  - `blockSchema = { dayOfWeek: z.number().int().min(1).max(7), startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), endTime: idem }`.
  - `declareScheduleSchema = { blocks: z.array(blockSchema).min(1).max(21) }`, con `superRefine` que valida: fin > inicio, al menos 30 min por bloque, sin solapamientos el mismo día y total semanal entre 30 min y 70 h.
  - `changeScheduleSchema = declareScheduleSchema.extend({ reason: z.string().trim().min(5).max(500) })`.
  - `scheduleListQuerySchema = { periodId?, missingOnly?, studentEmail?, limit, offset }`.
- `schedule-rules.ts`, funciones puras y el núcleo de los tests:
  - `toMinutes('HH:MM')`, `weeklyMinutes(blocks)` y `findOverlaps(blocks)`;
  - `toLocalParts(date, tz)` con `Intl.DateTimeFormat('en-CA', { timeZone, hour12: false, weekday, ... })`, que devuelve `{ isoDow, minutesOfDay, localDate }`;
  - `evaluateEntry(blocks, entryAt, tz, toleranceMinutes = SCHEDULE_TOLERANCE_MINUTES /*30*/)`, que devuelve `{ withinSchedule, matchedBlock | null, nearestBlockToday | null }`;
  - `SCHEDULE_TOLERANCE_MINUTES = 30` es una constante con nombre, no una variable de entorno: es una regla de negocio fija.
- `schedules.repository.ts`: `findForStudentPeriod(client, studentId, periodId)` (cabecera y bloques en una sola consulta con `json_agg`), `insertSchedule` (cabecera y bloques con `unnest`), `replaceBlocks`, `incrementChange(id, actor, reason)` con `WHERE change_count = 0 RETURNING` y `listWithStatus(filters, teacherId)`.
- `schedules.service.ts`:
  - `getOwn(userProfileId)`.
  - `declareOwn(userProfileId, dto, requestId)`:
    - transacción con periodo activo;
    - `select ... for update` del estudiante;
    - si ya existe → `409 SCHEDULE_ALREADY_DECLARED` ("Tu horario ya fue registrado; solo el administrador puede cambiarlo");
    - registra en auditoría `SCHEDULE_DECLARED`.
  - `getForStudent(user, studentId, periodId?)` con alcance de docente.
  - `changeByStaff(user, studentId, dto, actor)`:
    - si no existe, el staff lo crea como declaración y no consume el cambio;
    - si existe y `change_count = 1` → `409 SCHEDULE_CHANGE_LIMIT_REACHED`;
    - registra en auditoría `SCHEDULE_CHANGED` con los bloques anteriores y nuevos, y el motivo en `reason`;
    - avisa al estudiante con `SCHEDULE_CHANGED` en la app.
  - `listStatus(user, filters)`.
- `student-schedule.controller.ts` (`@Auth('STUDENT')`):
  - `GET /api/student/schedule`. Responde `StudentSchedule | null`.
  - `POST /api/student/schedule`, body `declareScheduleSchema`. Responde `StudentSchedule`. Throttle de 5 por minuto.
- `schedules-admin.controller.ts` (`@Auth('ADMIN','TEACHER')`):
  - `GET /api/admin/students/:id/schedule?periodId=`. Responde `StudentSchedule | null`.
  - `POST /api/admin/students/:id/schedule`, body `changeScheduleSchema`. Responde `StudentSchedule`.
  - `GET /api/admin/schedules`. Responde `PageResult<{ studentId, studentName, email, hasSchedule, weeklyMinutes, changeCount, declaredAt }>`.

**Backend `apps/api/src/student/`:**
- `student-home.controller.ts`: `GET /api/student/me` (`@Auth('STUDENT')`). Responde:
  ```
  { student: { id, firstName, lastName, modality }, activePeriod: { id, name } | null,
    schedule: StudentSchedule | null, scheduleRequired: boolean,
    pendingObservation: { attendanceSessionId, entryAt } | null,   // Fase 5
    currentWeek: { weekStart, expectedMinutes, attendedMinutes, remoteApprovedMinutes, remotePendingMinutes } | null } // Fase 7
  ```
  Los campos de las fases 5 y 7 se agregan cuando llegan esas fases; el contrato es aditivo.

**Attendance:** en `scan()`, después de `loadAssignedTeacher`, `schedules.findForStudentPeriod(...)`. Si no hay horario → `ApiError(409, 'SCHEDULE_REQUIRED', 'Antes de registrar tu entrada debes declarar tu horario de este ciclo.')`. El chequeo va solo en la entrada; una sesión ya abierta puede salir igual.

**Frontend:**
- `apps/web/src/app/core/models/schedule.models.ts`, `apps/web/src/app/core/services/student.service.ts` (`me()`, `getSchedule()`, `declareSchedule()`) y `apps/web/src/app/core/services/admin-schedules.service.ts`.
- `apps/web/src/app/shared/schedule/schedule-form/` (`.ts`, `.html`, `.scss`): componente compartido entre estudiante y admin.
  - Usa `FormArray` de bloques, con `input` `mode: 'declare' | 'change'` y `initialBlocks`, y emite `submitted`.
  - Validación en el cliente igual a la del servidor (`shared/schedule/schedule-validation.ts`, función pura con spec).
  - Resumen "Total semanal: X h".
  - En modo `declare`, pide confirmación con `Confirm`: "Después solo el administrador podrá cambiarlo, una vez por ciclo".
- `apps/web/src/app/shared/schedule/schedule-view.ts`: vista de solo lectura por día.
- `student-home`:
  - al iniciar llama `student.me()`;
  - si `scheduleRequired`, muestra el formulario de horario en lugar del escáner;
  - si `scanQr` falla con `ApiRequestError.code === 'SCHEDULE_REQUIRED'`, cambia a ese formulario;
  - muestra el horario en el panel lateral `hello`.
- Admin:
  - `apps/web/src/app/admin/pages/admin-student-detail/`, ruta `/admin/students/:id`: horario (vista y cambio con motivo, "Cambios disponibles: 1/0"), modalidad (Fase 6), semanas (Fase 7) y avances (Fase 6).
  - En `admin-students.html`, botón "Horario / detalle" por fila y una columna o insignia "Sin horario". Los datos salen de `/admin/schedules?missingOnly`.

**Tests:**
- `schedule-rules.spec.ts`: tabla de casos con límites exactos de tolerancia (inicio−30 entra, inicio−31 no, fin−1 entra, fin no), cambio de día local en UTC (23:30 local = 04:30 UTC del día siguiente), solapamientos y `weeklyMinutes`.
- Servicio: declarar dos veces, límite de cambio, alcance del docente, carrera entre dos cambios (`WHERE change_count = 0` sin filas → 409).
- Attendance: `SCHEDULE_REQUIRED`.
- Web: validación, componente de formulario y flujo de gate en `student-home`.

**Riesgos:**
- El día del deploy, cada estudiante tendrá que declarar su horario antes de su primera entrada. Mitigación: avisar antes al curso; el formulario está en la misma pantalla y toma 1 o 2 minutos.
- Horarios falsos o mínimos: ver la pregunta 2.

- Commit: `feat: horario semanal del estudiante por ciclo y cambio único desde el panel`.

### Fase 5 — Entrada fuera de horario con observación al tutor (complejidad M, riesgo medio)

**Backend:**
- `attendance.service.ts` → `scan()`:
  - Para usar exactamente la misma hora que `entry_at`, `loadActivePeriod` pasa a `select id, now() as tx_now from academic_periods where is_active = true limit 1`. `now()` es la hora de inicio de la transacción, igual a la del `insert`, y no agrega ningún viaje a la base.
  - Se calcula `evaluateEntry(blocks, txNow, tz)` y el `insert` agrega `entry_within_schedule`.
  - La respuesta `AttendanceScanResult` agrega `schedule?: { withinSchedule: boolean; observationRequired: boolean; toleranceMinutes: number; nearestBlockToday: ScheduleBlock | null }`.
  - Para la salida (`EXIT_REQUIRES_ACTIVITIES`) se agrega `observationPending: boolean` si la sesión abierta tiene `entry_within_schedule = false` y no tiene observación.
  - La auditoría guarda `withinSchedule` en `newData`.
- `attendance-observation.service.ts`:
  - `submit(userProfileId, attendanceSessionId, text, requestId)`:
    - transacción y `select ... for update` de la sesión del propio estudiante;
    - `404` si no es suya;
    - `409 OBSERVATION_NOT_REQUIRED` si `entry_within_schedule` no es `false`;
    - `409 OBSERVATION_ALREADY_SUBMITTED`;
    - `update` y auditoría `ATTENDANCE_SCHEDULE_OBSERVATION`;
    - `notifications.notify(...)` al tutor (`findTutor`): notificación `SCHEDULE_OUT_OF_RANGE_OBSERVATION` en la app, solo si el tutor tiene `user_profile_id`, más el correo con plantilla `out-of-schedule-observation` a `institutional_email`; `dedupeKey = OBS:<attendanceSessionId>`.
  - Después del commit, `outbox.trySendNow(ids)` con un timeout de 5 s, capturado y registrado en el log.
  - Responde `{ attendanceSessionId, observation, tutorNotified: 'EMAIL_QUEUED' | 'IN_APP_ONLY' | 'NO_TUTOR' }`.
- `attendance.controller.ts`: `POST /api/attendance/:id/observation` (`@Auth('STUDENT')`, `ParseUUIDPipe`), body `{ observation: z.string().trim().min(10).max(2000) }`, throttle de 10 por minuto.
- `attendance.schemas.ts`: `attendanceExitSchema` agrega `observation: z.string().trim().min(10).max(2000).optional()`.
  - En `completeExit`, si la sesión tiene la observación pendiente y no llega `observation` → `422 OBSERVATION_REQUIRED`.
  - Si llega, se guarda en la misma transacción y se notifica después del commit, igual que en `submit`.
- `student/me`: `pendingObservation`, la sesión más reciente del estudiante con el índice `ix_attendance_pending_observation`.
- Admin:
  - `attendanceQuerySchema` agrega `scheduleFlag: z.enum(['OUTSIDE','PENDING_OBSERVATION']).optional()`.
  - `AdminAttendanceService.buildWhere` agrega la condición.
  - `AdminAttendanceRow` y `mapRow` agregan `entryWithinSchedule: boolean | null`, `scheduleObservation: string | null` y `scheduleObservationAt: string | null`; hay que sumarlos al `select` y al `group by`.
  - Excel: columnas "En horario" (Sí / No / —) y "Observación de horario"; autofiltro hasta `M1`.

**Frontend:**
- Modelos `attendance.models.ts`: `schedule`, `observationPending`, `AttendanceObservationResponse`. `attendance.service.ts` agrega `submitObservation()` y `registerExit({..., observation?})`.
- `apps/web/src/app/student/components/schedule-observation-form/`:
  - aviso "Registraste tu entrada fuera de tu horario (tolerancia 30 min). Tu horario de hoy: ..." y un textarea obligatorio;
  - después de enviar, mensaje "Se notificó a tu tutor" y logout como hoy.
- `student-home.ts`:
  - si `ENTRY_REGISTERED` llega con `observationRequired`, **no** hace logout automático y muestra el formulario;
  - si `me().pendingObservation`, lo muestra al abrir;
  - si en la salida llega `observationPending`, el formulario de actividades suma el campo de observación.
- `admin-attendance`: filtro "Fuera de horario / Observación pendiente", insignia "Fuera de horario" y la observación en el detalle de la fila.

**Tests:**
- Scan dentro y fuera de horario, usando `tx_now` del mock.
- Observación: dueño, ya enviada, no requerida, sin tutor, tutor sin cuenta (solo correo).
- Salida con la observación pendiente: 422 sin el campo, OK con el campo.
- Filtro admin y columnas del Excel.
- Web: estados de `student-home` y el formulario.

**Riesgos:**
- La transacción SERIALIZABLE del scan suma lecturas de horario, pero es una tabla que casi no se escribe, así que el riesgo de conflicto es bajo.
- La espera del envío inmediato (hasta 5 s) alarga la respuesta. Mitigación: el timeout corto y el reintento del cron.

- Commit: `feat: aviso y observación al registrar entrada fuera de horario, con correo al tutor`.

### Fase 6 — Modalidad a distancia y avances (complejidad M-L, riesgo medio)

**Backend:**
- Modalidad:
  - `admin.schemas.ts` → `saveStudentSchema` agrega `modality: z.enum(['IN_PERSON','REMOTE']).optional()`.
  - `StudentsService` incluye `attendance_modality` en `STUDENT_RETURNING`, `updateStudent` e `insertStudent` (por defecto conserva el valor actual: `coalesce($n, attendance_modality)` en el update).
  - `CatalogStudent` y `CatalogsService` (`STUDENT_COLUMNS`) agregan `modality`.
  - La auditoría ya registra `STUDENT_UPDATED` con `newData`.
- `apps/api/src/remote-progress/`:
  - `remote-progress.schemas.ts`:
    - `createRemoteProgressSchema = { workDate: isoDate, minutes: z.number().int().min(15).max(720), description: z.string().trim().min(10).max(4000), evidenceUrl: z.string().trim().url().max(500).refine(u => u.startsWith('https://')).optional() }`.
    - `reviewSchema = { decision: z.enum(['APPROVED','REJECTED']), approvedMinutes: z.number().int().min(0).optional(), comment: z.string().trim().min(5).max(2000).optional() }`, con `superRefine`: si es `REJECTED` exige `comment`.
    - Consulta admin `{ status?, studentEmail?, periodId?, dateFrom?, dateTo?, limit≤100, offset }`.
  - `remote-progress.repository.ts`: `insert`, `sumDeclaredForDay(studentId, workDate)` (sin contar `REJECTED` ni `WITHDRAWN`), `listOwn`, `listForStaff(filters, teacherId)`, `review(id, ...) WHERE status='PENDING' RETURNING`, `withdraw(id, studentId) WHERE status='PENDING'`.
  - `remote-progress.service.ts`:
    - `create`:
      - el estudiante debe estar activo y ser `REMOTE` (si no, `403 REMOTE_MODALITY_REQUIRED`);
      - hay periodo activo y `workDate` está dentro del periodo;
      - `workDate` no es futura ni anterior a hoy menos 7 días en hora local (si no, `422 WORK_DATE_OUT_OF_RANGE`, con constante `REMOTE_PROGRESS_MAX_BACKDATE_DAYS = 7`);
      - la suma del día no pasa de 720 min (si no, `422 DAILY_LIMIT_EXCEEDED`);
      - `teacher_id` = tutor;
      - auditoría `REMOTE_PROGRESS_SUBMITTED`;
      - notificación en la app al tutor `REMOTE_PROGRESS_SUBMITTED`, sin correo para cuidar la cuota; dedupe `RP:<id>`.
    - `withdraw`.
    - `review(user, id, dto, actor)`:
      - alcance del docente con `assertTeacherCanAccessStudent`;
      - `approvedMinutes` por defecto igual a `declared_minutes` y no mayor que ese valor (si no, `422 APPROVED_MINUTES_INVALID`);
      - `409 ALREADY_REVIEWED` si la actualización no afecta filas;
      - auditoría `REMOTE_PROGRESS_REVIEWED`;
      - notificación al estudiante `REMOTE_PROGRESS_REVIEWED`.
  - `student-remote-progress.controller.ts` (`@Auth('STUDENT')`):
    - `GET /api/student/remote-progress?limit&offset` → `PageResult<RemoteProgressRow>`;
    - `POST /api/student/remote-progress` → `RemoteProgressRow`, throttle de 20 por minuto;
    - `POST /api/student/remote-progress/:id/withdraw` → `{ id, status }`.
  - `remote-progress-admin.controller.ts` (`@Auth('ADMIN','TEACHER')`):
    - `GET /api/admin/remote-progress` → `PageResult<RemoteProgressRow & { studentName, studentEmail }>`;
    - `POST /api/admin/remote-progress/:id/review` → `RemoteProgressRow`.
- Exportación: `apps/api/src/admin/export/remote-progress-sheet.ts`, hoja "Avances remotos" con las columnas estudiante, correo, fecha, minutos declarados, minutos aprobados, estado, descripción, revisor, fecha de revisión y comentario. Usa los mismos filtros de periodo y fechas. `AttendanceExportService` solo compone las hojas.
- Dashboard (`DashboardSummary`): `pendingRemoteReviews` con el alcance del docente.

**Frontend:**
- `apps/web/src/app/core/models/remote-progress.models.ts`, `apps/web/src/app/core/services/student-remote-progress.service.ts` y `apps/web/src/app/core/services/admin-remote-progress.service.ts`.
- `apps/web/src/app/student/pages/student-remote/` (`.ts`, `.html`):
  - ruta `/student/avances` con `roleGuard(['STUDENT'])`; es el enlace que está activo siempre;
  - formulario con fecha (por defecto hoy, mínimo hoy−7), horas y minutos, descripción y enlace de evidencia opcional;
  - lista con el estado (Pendiente, Aprobado X h, Rechazado con el comentario) y "Retirar" mientras está pendiente.
- `student-home`: si `modality === 'REMOTE'`, muestra pestañas "Registrar avance" | "Escanear QR" y el enlace a `/student/avances`.
- `apps/web/src/app/admin/pages/admin-remote-progress/`:
  - ruta `/admin/remote-progress` (ADMIN y TEACHER);
  - cola filtrable por estado, con aprobar (con minutos editables) o rechazar (con comentario obligatorio);
  - ítem "Avances" en `NAV` con el contador de pendientes.
- `admin-students`: selector de modalidad en el formulario e insignia "A distancia". `admin-student-detail` agrega la pestaña de avances.
- El `evidenceUrl` se muestra como `<a [href]>` solo si empieza con `https://` (validación en el cliente además de la del servidor), con `rel="noopener noreferrer"`.

**Tests:**
- Servicio: modalidad, fechas límite (hoy, hoy−7, hoy−8, futura, fuera del periodo), tope diario, revisión doble, alcance del docente, minutos parciales y withdraw.
- Schemas: URL `javascript:` rechazada.
- Hoja del Excel.
- Web: página del estudiante, cola de revisión y servicios.

**Riesgos:**
- Horas infladas: las controla la revisión obligatoria y los minutos aprobados editables.
- Cuando el estudiante no tiene tutor, el avance queda visible solo para el ADMIN.

- Commit: `feat: modalidad a distancia y avances con horas revisadas por el docente`.

### Fase 7 — Cierre semanal, alertas y reportes (complejidad L, riesgo alto por SQL y correo)

**Backend `apps/api/src/weekly-hours/`:**
- `week-math.ts` (funciones puras):
  - `weekStartOf(localDate)` devuelve el lunes;
  - `closableWeeks(todayLocal, graceDays = WEEKLY_CLOSE_GRACE_DAYS /*1*/, lookback = 2)` devuelve los lunes de las semanas que ya se pueden cerrar, para recuperar corridas perdidas.
- `weekly-hours.repository.ts`, con SQL por conjuntos (una sola consulta por semana, apta para un pool de 2):
  - `computeWeek(client, weekStart, tz)`: CTE sobre los periodos que se solapan con la semana (por fechas, **no** `is_active`, para no perder la última semana de un periodo ya cerrado):
    - `days` con `generate_series(week_start, week_start+6)` y `isodow`;
    - `expected`: bloques × días dentro del periodo con `day >= (declared_at at time zone tz)::date`;
    - `attended`: `sum(duration_minutes)` de `COMPLETED`, `MANUAL_CREATED` y `MANUAL_CORRECTED` por fecha local de entrada;
    - `remote`: aprobados y pendientes por `work_date`;
    - `tutor`: con `lateral` sobre la última asignación activa;
    - solo estudiantes activos con `expected > 0`.
  - `insertReports(...)`: `INSERT INTO weekly_hour_reports ... SELECT ... ON CONFLICT (student_id, week_start) DO NOTHING RETURNING *`. Solo las filas recién insertadas generan notificaciones; esa es la **idempotencia**.
  - `liveWeek(studentId, weekStart)`: la misma lógica sin insertar, para `student/me.currentWeek`.
  - `list(filters, teacherId)`.
- `weekly-close.service.ts`, `closePendingWeeks(jobRunId)`. Por cada semana que se puede cerrar, **en una transacción**:
  1. inserta los reportes con `returning`;
  2. por cada fila con `deficit_minutes > 0`, notifica al estudiante `WEEKLY_HOURS_DEFICIT` (en la app y por correo) con dedupe `WEEK:<studentId>:<weekStart>`;
  3. agrupa por `teacher_id` y manda un resumen al tutor (en la app si tiene cuenta, y por correo) con dedupe `WEEK_DIGEST:<weekStart>:<teacherId>`;
  4. manda un resumen global a cada ADMIN activo con dedupe `WEEK_DIGEST:<weekStart>:ADMIN`.

  Después del commit, el envío lo hace el paso de cola del mismo job. Devuelve `{ weeks: [{ weekStart, reports, belowExpected }] }`.
  - Los resúmenes incluyen "X h pendientes de revisión" para no confundir a quien revisa avances.
- `weekly-reports.controller.ts`:
  - `GET /api/admin/weekly-reports?weekStart&periodId&belowOnly&studentEmail&limit&offset` (ADMIN y TEACHER, con alcance por `teacher_id`) → `PageResult<WeeklyReportRow>`;
  - `GET /api/student/weekly-reports` (STUDENT) → el historial propio;
  - `POST /api/admin/jobs/weekly-close` (ADMIN), body `{ weekStart?: isoDate }`. Recalcula una semana concreta; idempotente, no reenvía.
- `DailyJobService` llama a `closePendingWeeks` en el primer paso.
- Exportación: hoja "Resumen semanal" (estudiante, semana, esperadas, asistidas, remotas aprobadas, total, déficit) en `apps/api/src/admin/export/weekly-summary-sheet.ts`.
- Dashboard: `lastWeekBelowExpected`, `studentsWithoutSchedule` y `lastDailyJob: { startedAt, status }`.
- `student/me.currentWeek` con `liveWeek`.

**Frontend:**
- `apps/web/src/app/core/models/weekly-report.models.ts` y `apps/web/src/app/core/services/admin-weekly-reports.service.ts`.
- `apps/web/src/app/admin/pages/admin-weekly-reports/`: ruta `/admin/weekly-reports` (ADMIN y TEACHER), selector de semana, filtro "solo bajo lo esperado" y totales.
- `apps/web/src/app/student/components/week-progress/`: "Esta semana: 6 h de 10 h", con barra y horas pendientes de revisión; va en `student-home` y en `student-remote`.
- `admin-dashboard`: nuevas tarjetas y "Último cierre: fecha, estado", con botón "Ejecutar ahora" para ADMIN.
- `admin-student-detail`: pestaña "Semanas".

**Tests:**
- `week-math.spec.ts`: lunes y domingo, cambio de año e ISO, gracia y recuperación.
- Servicio: solo las filas nuevas notifican, resúmenes por tutor, sin tutor, segunda corrida sin efectos.
- **Integración con Postgres real**, obligatoria por la complejidad del SQL: escenarios de semana parcial al inicio y al cierre del periodo, horario declarado a mitad de semana, sesión manual corregida, avance pendiente frente a aprobado, estudiante inactivo, dos periodos.
- Web: página y componente.

**Riesgos:**
- Errores sutiles en el SQL de horas esperadas. Mitigación: tests contra base real y validación manual con el cliente sobre una semana conocida.
- Falsos positivos por avances sin revisar. Mitigación: el día de gracia (pregunta 5) y mostrar las horas pendientes.
- La cuota de correo. Mitigación: resúmenes y cola con tope.

- Commit: `feat: cierre semanal idempotente con alertas de horas faltantes por correo y en el panel`.

---

## 6. Variables de entorno y despliegue

**Variables nuevas** (en `apps/api/src/config/env.schema.ts`, con sus tests):

| Variable | Obligatoria | Uso |
|---|---|---|
| `CRON_SECRET` | En producción, para que el job funcione (mínimo 32 caracteres) | Vercel Cron la envía como `Authorization: Bearer`. Sin ella, `/api/jobs/daily` responde 503 |
| `MAIL_DAILY_LIMIT` | No (por defecto 90) | Tope diario de envíos, según el plan de Resend |

**Variables que ya existen y pasan a importar:**
- `APP_TIMEZONE=America/Guayaquil` (confirmar).
- `APP_BASE_URL`: los enlaces de los correos la usan.
- `RESEND_API_KEY` y `MAIL_FROM`: el remitente debe ser de un **dominio verificado** en Resend.

**Constantes en código, no en `.env`:** `SCHEDULE_TOLERANCE_MINUTES=30`, `WEEKLY_CLOSE_GRACE_DAYS=1`, `REMOTE_PROGRESS_MAX_BACKDATE_DAYS=7` y retención de 90 días para los errores de dispositivo.

**Pasos de despliegue, por fase:**
1. Migraciones en Neon (cadena `-pooler`), en orden: `database:migrate:device-errors` (0008), `:notifications` (0009), `:schedules` (0010), `:schedule-check` (0011), `:remote-progress` (0012), `:weekly-reports` (0013). Todas solo agregan, así que se pueden correr antes del deploy.
2. Fase 2: el header `Permissions-Policy` va en `vercel.json`.
3. Fase 3:
   - generar `CRON_SECRET` con `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` y cargarlo en Vercel (Production);
   - agregar `crons` en `vercel.json`;
   - verificar el dominio en Resend;
   - después del deploy, probar con `POST /api/admin/jobs/daily` desde el panel y revisar el registro en `job_runs`.
4. Fase 4: avisar al curso que al entrar se pedirá el horario.
5. Actualizar `docs/MIGRACION-NEST.md` ("Para pasar a producción" y "Probar en local") con las migraciones y variables nuevas. Propongo además un documento funcional `docs/HORARIOS-Y-AVANCES.md`; confirmar si se quiere uno aparte.
6. Seeds de desarrollo opcionales: `database/seeds/0006_seed_schedules_dev.sql` (horarios, un estudiante `REMOTE`, avances de ejemplo).

---

## 7. Estrategia de pruebas

- **Unitarias en la API** (Jest, mocks por regex como en `attendance.service.spec.ts`): reglas puras (`schedule-rules`, `week-math`, `browser-family`, plantillas), schemas, servicios, controladores, guards y repositorios. Umbral de 80 % (hoy está en ~98 %).
- **Integración en la API contra Postgres real.** Es nuevo y lo necesitan las fases 3 y 7.
  - Helper `apps/api/test/db/test-db.ts`: aplica las migraciones 0001 a 0013 sobre el Postgres de `docker compose` (`npm run db:up`) y limpia entre casos.
  - Specs `apps/api/test/db/*.e2e-spec.ts`, que se saltan si no existe `TEST_DATABASE_URL`.
  - Cubren: cierre semanal, `on conflict` de notificaciones y cola, candado de `job_runs`, CHECK de las tablas nuevas.
  - Además, scripts de humo como los existentes: `apps/api/scripts/verify/pc5-verify-schedules.mjs` (declarar → scan fuera de horario → observación → salida) y `pc6-verify-remote.mjs`.
- **Unitarias web** (Vitest con `ng test`): servicios con `HttpTestingController`, funciones puras del escáner y de validación de horario, componentes en sus estados clave.
- **E2E:** matriz manual de dispositivos (Fase 2) y recorrido manual completo por rol. Playwright es opcional porque hoy no está en el repo.

---

## 8. Riesgos transversales

- **Correo:**
  - Sin dominio verificado, Resend solo envía al dueño de la cuenta.
  - Plan gratis de unos 100 correos al día.
  - Mitigación: la notificación en la app es el canal principal; correo con cola, resúmenes y `MAIL_DAILY_LIMIT`; estado `SKIPPED` visible.
- **Vercel Hobby:**
  - Cron diario sin minuto garantizado y solo en producción.
  - Mitigación: recuperación de 2 semanas, idempotencia por `UNIQUE`, botón manual y "último cierre" en el dashboard.
- **Neon con `PG_POOL_MAX=2` y PgBouncer en modo transacción:**
  - Nada de advisory locks de sesión: el candado es el índice parcial de `job_runs`.
  - SQL por conjuntos.
  - Nunca se retiene una conexión durante un HTTP a Resend.
- **Bloqueo de entradas por falta de horario el día del lanzamiento:** declararlo en la misma pantalla y avisar antes.
- **Tamaño de archivos:** `student-home.ts` y `AttendanceService` se parten antes de crecer (Fase 0 y componentes de las fases 2, 4 y 5). `AdminController` (260 líneas) no crece: cada dominio trae su propio controlador bajo `/admin/...`.
- **Seguridad:**
  - Cada endpoint de estudiante resuelve el estudiante desde `user.profile.id` (sin IDOR).
  - Las revisiones y cambios de horario pasan por `assertTeacherCanAccessStudent`.
  - Zod `.strict()` con tamaños acotados y throttle en los endpoints de escritura del estudiante.
  - `evidenceUrl` solo `https`.
  - Correos sin tokens.
  - Secreto del cron comparado en tiempo constante.

## 9. Criterios de éxito

- [ ] El QR se lee en Chrome Android (incluidos teléfonos con varias cámaras), Safari iOS, Chrome iOS, Samsung Internet, Firefox y los navegadores de escritorio. En navegadores dentro de apps se muestra un mensaje útil y funciona la lectura desde foto.
- [ ] Cada falla de cámara queda en `client_device_errors` y el admin la ve agrupada por navegador.
- [ ] Sin horario no se registra la entrada. El estudiante lo declara una vez por ciclo y el staff lo cambia como máximo una vez.
- [ ] Una entrada fuera de horario (tolerancia de 30 min) se registra, exige observación (también al salir si quedó pendiente) y el tutor recibe correo y notificación en la app.
- [ ] Un estudiante a distancia registra avances a cualquier hora; solo los aprobados suman horas; todo aparece en el Excel.
- [ ] El cierre semanal se ejecuta una sola vez por semana y por estudiante aunque el cron corra dos veces; el estudiante, el tutor y los admins reciben el aviso en la app y por correo.
- [ ] Cobertura de 80 % o más en API y web, sin hallazgos críticos ni altos en las revisiones.

---

## Archivos existentes citados o reutilizados (rutas absolutas)

- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\student\pages\student-home\student-home.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\student\pages\student-home\student-home.html
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\node_modules\@zxing\browser\esm\readers\BrowserCodeReader.js
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\kiosk\pages\kiosk-home\kiosk-home.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\core\services\api-client.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\core\http\api-errors.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\core\services\attendance.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\core\models\attendance.models.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\core\services\admin-pc4.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\admin\layouts\admin-shell\admin-shell.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\admin\pages\admin-students\admin-students.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\app.routes.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\app\app.html
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\web\src\index.html
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\vercel.json
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\package.json
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\database\package.json
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\database\scripts\run-sql.mjs
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\database\migrations\0001_init.sql
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\database\migrations\0003_pc4_admin_manual_audit.sql
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\database\migrations\0007_auth_attempts.sql
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\attendance\attendance.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\attendance\attendance.controller.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\attendance\attendance.schemas.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\attendance\attendance.service.spec.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\admin.controller.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\admin-access.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\admin-attendance.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\attendance-export.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\audit-logs.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\students.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\catalogs.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\admin.schemas.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\admin\admin.types.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\auth\mail.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\auth\auth.module.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\auth\auth.decorators.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\audit\audit.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\config\env.schema.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\database\database.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\app.module.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\app.setup.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\src\qr\qr-token.service.ts
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\apps\api\jest.config.js
- C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab\docs\MIGRACION-NEST.md