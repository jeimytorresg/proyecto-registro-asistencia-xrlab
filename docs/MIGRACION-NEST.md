# Migración de Firebase Functions a un backend NestJS

Estado (2026-12-01): **el código de la migración está completo** en la rama `feat/migracion-nest` (sin push).
Fases 0 a 7 hechas. Solo falta probar en el navegador y el paso a producción, que necesita acciones del equipo con
acceso a Firebase, Neon y Vercel: ver "Para pasar a producción".

> **Desde el 2026-12-29 la guía vigente de producción es [DESPLIEGUE.md](DESPLIEGUE.md).** Los pasos de abajo son los del
> corte a Vercel del 2026-12-16 y quedan como historial.

## Para pasar a producción (pasos del equipo, en este orden)

Decisión del 2026-12-15: **no se importan los usuarios de Firebase**. Cada persona crea su contraseña en el login
(primer ingreso). Como el primer ingreso solo pide el correo, se habilita por rol: los estudiantes en bloque
(migración 0011), el admin a mano con su correo exacto y los docentes desde el panel. Así nadie puede adelantarse y
reclamar una cuenta de admin o docente. Las migraciones 0004 a 0010 solo **agregan** columnas y tablas, así que se
pueden correr antes del corte; la 0011 va después del deploy.

1. **Migraciones en Neon** (cadena `-pooler`). Antes, `npm run database:install`. Después, con
   `DATABASE_URL=<neon>`, en orden: `npm run database:migrate:auth`, `database:migrate:first-access`,
   `database:migrate:firebase-hash`, `database:migrate:auth-attempts`, `database:migrate:device-errors` (0008),
   `database:migrate:notifications` (0009), `database:migrate:schedules` (0010) y
   `database:migrate:absence-notifications` (0012, avisos de inasistencia; solo amplía un CHECK, va antes del deploy) y
   `database:migrate:schedule-check` (0013, motivo de las entradas fuera de horario; agrega tres columnas a
   `attendance_sessions` y **va antes del deploy**: sin ella fallan el escaneo, la salida y la lista de registros).
2. **Variables de entorno en Vercel** (Production). Generar los secretos con
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`:
   - `NODE_ENV=production`, `DATABASE_URL` (Neon `-pooler`), `PG_POOL_MAX=2`.
   - `CORS_ORIGINS=https://<dominio de Vercel>` y `APP_BASE_URL=https://<dominio de Vercel>`.
   - `JWT_ACCESS_SECRET`, `QR_SIGNING_KEY` y `CRON_SECRET` (mínimo 32 caracteres cada uno, distintos).
     `CRON_SECRET` lo manda Vercel Cron al llamar a `/api/jobs/daily` todos los días a las 06:00 UTC; sin él, el
     job responde 503. Para probarlo sin esperar: `POST /api/admin/jobs/daily` con sesión de admin.
   - Opcionales: `RESEND_API_KEY` y `MAIL_FROM` (dominio verificado en Resend) para los avisos por correo; sin ellos
     los correos quedan `SKIPPED` y los avisos del panel funcionan igual. `MAIL_DAILY_LIMIT` (por defecto 90).
     `QR_TOKEN_TTL_SECONDS` (por defecto 30) si los teléfonos tardan en abrir el enlace del QR.
     `ABSENCE_NOTICE_FREQUENCY` (`WEEKLY` por defecto: el job diario avisa una vez por semana de la última semana
     completa; `DAILY` solo para pruebas).
   - Quitar `FIREBASE_SERVICE_ACCOUNT_KEY` y cualquier otra variable de Firebase.
3. **Merge de la rama a `main`** (PR #1, `feat/horarios-y-avances`; `origin` es el repo de jeimytorresg). El
   merge no despliega: el repositorio no está conectado a Vercel y se publicó a mano con su CLI.
4. **Justo después del deploy**, en este orden:
   - En la consola SQL de Neon, habilitar solo la cuenta del admin y entrar **en seguida** a crear su contraseña:
     `update users_profiles set first_access_enabled = true where email = '<correo del admin>' and role = 'ADMIN' and password_hash is null;`
   - `DATABASE_URL=<neon> npm run database:migrate:first-access-existing` (0011): primer ingreso para los
     estudiantes que aún no tienen contraseña. Avisar al curso que la primera vez cada quien crea su contraseña.
   - Docentes: desde el panel, **Restablecer acceso** a cada docente cuando vaya a entrar, y que entre en seguida.
5. **Probar en producción**: primer ingreso, kiosko (abrir, QR, salir con contraseña), registro escaneando el QR
   con la cámara del teléfono, restablecer acceso y exportar Excel.
6. Cuando todo funcione: desactivar Firebase Authentication y borrar la Function `xrlabApi` en la consola.

## Sesión, QR como enlace y bloqueo del kiosko (2026-12-15)

- **Sesión larga:** el refresh token vive en una cookie `xrlab_refresh` (HttpOnly, SameSite=Lax,
  Path=/api/auth, Secure en producción) que dura `REFRESH_TTL_DAYS` (30) días y se renueva con cada uso. El
  frontend no guarda tokens en el storage: al abrir la app pide `/api/auth/refresh` y la cookie hace el resto.
  Funciona igual en Safari de iPhone, que borra el storage accesible por script tras días sin uso.
- **QR como enlace:** el kiosko muestra `<origen>/registrar#t=<token>`. El token va en el fragmento, que no llega a
  los logs del servidor. Con la cámara del teléfono se abre el navegador y, si hay sesión, se registra la entrada
  sin más pasos; si no, se inicia sesión y el registro sigue solo. El escáner de la app acepta el enlace o el token
  suelto. La pantalla del estudiante ya no cierra la sesión después de registrar. El QR vence a los 30 s: si el
  estudiante tiene que iniciar sesión primero, puede que deba escanear otra vez (después la sesión dura 30 días).
  Varias pestañas renuevan la sesión de a una (Web Locks), para que no se pisen la cookie.
- **Bloqueo del kiosko:** al abrir el kiosko, el dispositivo queda bloqueado (`localStorage`): cualquier ruta del
  panel devuelve a `/kiosk` hasta que alguien escriba la contraseña de la cuenta que lo abrió
  (`POST /api/auth/verify-password`, cuenta en el límite de intentos del login). Cerrar el kiosko o salir de él
  pide la contraseña.

## Probar en local (navegador)

1. Docker Desktop abierto y `npm run db:up`. Con la base local que ya existe, aplicar solo las migraciones nuevas:
   `DATABASE_URL=postgresql://xrlab:xrlab_dev@127.0.0.1:5433/xrlab npm run database:migrate:first-access`, luego
   `database:migrate:firebase-hash`, `database:migrate:auth-attempts`, `database:migrate:device-errors`,
   `database:migrate:notifications` y `database:migrate:schedules` (con la misma variable).
   Base nueva: `npm run database:install`, `database:migrate:all`, `database:seed`, `database:seed:users` y
   `database:seed:passwords`, todos con esa `DATABASE_URL`.
2. Cerrar cualquier API o frontend que haya quedado abierto de antes (puertos 3000 y 4300).
3. `npm --prefix apps/web install` (el rediseño trajo dependencias nuevas), `npm run api:start` y `npm run web:start`.
   Abrir `http://127.0.0.1:4300`.
4. Qué probar:
   - Login con los botones de usuarios de desarrollo (admin, docente, estudiante). Recargar la página: la sesión sigue.
   - Panel → Estudiantes → crear uno con un correo nuevo. Salir, escribir ese correo en el login: debe pedir crear la
     contraseña (mínimo 8 caracteres, letras y números) y luego entrar a la pantalla del estudiante.
   - Como admin, **Restablecer acceso** de ese estudiante: su sesión se cierra y en el login vuelve a crear contraseña.
   - **Desactivar** al estudiante: ya no puede entrar. Reactivarlo (Editar → Guardar): vuelve a entrar.
   - Kiosko (admin o docente): el QR se genera y rota. Registros → Exportar Excel descarga el archivo.
   - Escribir 11 veces mal la contraseña de un correo: aparece el aviso de demasiados intentos.

## Lo hecho el 2026-12-01

- **Fase 4 cerrada:** frontend sin Firebase, revisado por `code-reviewer` y `security-reviewer` (sin hallazgos
  críticos ni altos; los medios se corrigieron: carreras de sesión, guard ante fallas de red, credenciales demo
  fuera del bundle, token fuera de la URL en `/set-password`).
- **Merge de `origin/main`** (17 commits de jeimytorresg: rediseño completo del frontend, primer ingreso, restablecer
  acceso y despliegue en Vercel). Se conservó el rediseño y se cambió Firebase por el auth de Nest.
- **Primer ingreso y restablecer acceso en Nest** (`/auth/access-status`, `/auth/first-access`,
  `/admin/{students,teachers}/:id/reset-access`), con dos mejoras sobre la versión de Firebase:
  `first_access_enabled` (solo las cuentas habilitadas desde el panel se pueden "reclamar"; las existentes no) y
  `sessions_revoked_at` (restablecer acceso invalida también los access tokens ya emitidos).
- **Fase 5:** importación de las contraseñas de Firebase (scrypt de Firebase validado con su vector oficial): nadie
  tiene que cambiar su contraseña; en el primer login se reemplaza por argon2id.
- **Fase 6:** la API corre como función de Vercel (`api/index.mjs` → `apps/api/dist/serverless.js`); se eliminaron
  `functions/`, `firebase.json` y `.firebaserc`; los `pcN-verify` viven en `apps/api/scripts/verify/`.
- **Verificación local:** smoke de auth y del flujo de primer ingreso contra Postgres real; `pc1`-`pc4` pasan contra
  la API (pc1-pc3 a través del handler de Vercel simulado); builds de prod y dev del frontend.
- **Fase 7:** cobertura de la API 98/94/99/98 % (sentencias/ramas/funciones/líneas, 363 tests; web 60 tests) y
  revisión de seguridad del backend (sin críticos). Corregido: desactivar a un estudiante o docente ahora corta su
  acceso; límite de intentos fallidos por cuenta en Postgres (10 en 15 min, migración 0007) y límite por IP más
  holgado (30/min) para que un aula no se bloquee; argon2 fuera de la transacción del primer ingreso; la importación
  no revierte un "restablecer acceso" y solo cruza por correo verificado.
- `/forgot-password` se quitó del frontend (en main la recuperación la hace el admin). La API conserva
  `forgot-password` y `set-password` por si más adelante se configura correo.

## Pendiente

- **Prueba en el navegador** del flujo completo: ver "Probar en local (navegador)".
- **Junior A:** specs de `TokenService` y `ZodBodyPipe`, y el Dockerfile (opcional). Lo demás ya está.
- **Deuda conocida (riesgo bajo, aceptada por ahora):**
  - El refresh rotativo no tiene ventana de gracia: si se pierde la respuesta de un refresh, se cierra la sesión.
  - `forgot-password` tarda más si la cuenta existe; las cuentas importadas de Firebase tardan distinto en el login
    hasta su primer ingreso (se puede deducir cuáles son migradas).
  - Un refresh exactamente simultáneo con "restablecer acceso" puede dejar una sesión viva (ventana de ms).
  - El primer ingreso no vence ni avisa por correo al dueño de la cuenta (decisión de producto heredada de main).
  - El límite por IP es en memoria por instancia; el freno real a la fuerza bruta es el límite por cuenta.
  - Periodos y kioskos no se auditan y un código de kiosko repetido devuelve 500 en vez de 409 (vienen de Express).
  - Limpiar de vez en cuando `auth_attempts` viejos y, tras el corte, borrar la columna `firebase_uid`.

## Historial

### Fase 4 (2026-11-25 y 2026-12-01)

**Decisión del usuario:** el refresh token se guarda en **sessionStorage** (sobrevive a recargar la pestaña y se borra
al cerrarla). El access token queda solo en memoria. Se puede pasar a cookie httpOnly en la Fase 6, cuando se decida
el hosting del frontend.

**Hecho (sin commit), en `apps/web/src`:**
- `app/core/services/token-store.service.ts`: access token en memoria (se da por vencido 30 s antes) y refresh token
  en sessionStorage con respaldo en memoria.
- `app/core/services/auth.service.ts` reescrito sin Firebase: login, logout (revoca en la API sin bloquear),
  `refreshSession()` (session-check, lo usa el guard), `getAccessToken()` con renovación compartida (el refresh token
  rota y reusarlo revoca la familia), restauración al recargar, `forgotPassword` y `setPassword`. Si el backend rechaza
  el refresh, borra la sesión y lleva a `/login?returnUrl=...`.
- `app/core/http/`: `auth.interceptor.ts` (pone el Bearer y reintenta una vez ante un 401), `api-url.ts` y
  `api-errors.ts`.
- `api-client.service.ts` sin token manual y con `getBlob()`. La exportación a Excel ya no usa `fetch`.
- Invitaciones: se quitó `sendInvitationEmail`. Tras guardar, `inviteIfPending()` llama a
  `POST /admin/{students,teachers}/:id/invitation` (el correo lo envía el backend). Si falla, la página avisa que el
  registro sí se guardó.
- Páginas nuevas `/set-password?token=` (destino de los correos de la API) y `/forgot-password`, con enlace desde el
  login. El login ya no menciona Firebase y muestra las credenciales demo solo fuera de producción.
- `app.config.ts`: interceptor y `provideAppInitializer` que restaura la sesión sin bloquear el arranque.
- `environments`: sin la config de Firebase. En desarrollo apunta a `http://127.0.0.1:3000/api`.
- Tests nuevos: `token-store.service.spec.ts`, `auth.service.spec.ts` y `auth.interceptor.spec.ts`. **37 pasando**
  (`npx ng test --watch=false --include "src/app/core/**/*.spec.ts"`), corridos antes de los últimos cambios en páginas
  y config. Helper de tests en `src/testing/memory-storage.ts`.
- Se corrió `npm ci` en `apps/web` (no tenía `node_modules`).

**Hecho el 2026-12-01:**
1. `npm uninstall firebase` en `apps/web`: ya no queda en `package.json` ni en el lockfile. En `src` solo queda
   `firebaseUid` en `auth.models.ts` (y en los specs), porque la API todavía lo devuelve.
2. `src/app/app.spec.ts` reescrito: usa un `AuthService` falso con `provideRouter([])` y prueba la barra superior
   (sin sesión, estudiante, admin y el botón Salir).
3. Suite completa y builds: `ng build` (prod) y `ng build --configuration development` compilan sin errores. El aviso
   de `qrcode` (CommonJS) ya existía antes.
4. Revisión con `code-reviewer` y `security-reviewer`: **ambos aprueban, sin hallazgos críticos ni altos.** Corregido:
   - `login()` y `refreshSession()` comparan el contador de generación: una respuesta que llega después de un logout
     (o de otro login) ya no revive la sesión, y el token que emitió se revoca.
   - `roleGuard` distingue una sesión rechazada (va al login) de una falla de red o del servidor: usa la sesión ya
     validada o muestra `/error?code=NETWORK` con un botón "Reintentar". Antes, cualquier error mandaba al login.
   - La clave y las cuentas de desarrollo pasaron a `environment.development.ts` (`demoLogin`, tipado en
     `environments/app-environment.ts`). Verificado: el bundle de producción ya no las contiene.
   - `/set-password` quita el `?token=` de la URL al abrirse (`replaceUrl`) y `index.html` declara
     `<meta name="referrer" content="no-referrer">`.
   - `TokenStore.save()` borra el refresh token anterior del sessionStorage si no puede escribir el nuevo (si no, al
     recargar se reusaría un token ya rotado y el backend revocaría la familia).
   - Specs nuevos: `role.guard.spec.ts`, `set-password-page.spec.ts` y `error-page.spec.ts`. **60 tests pasando** en
     7 archivos.
5. Smoke test HTTP contra la API local con `Origin: http://127.0.0.1:4300` (10/10): preflight CORS con
   `Authorization`, login, session-check, refresh rotativo, 401 sin token, rechazo del refresh reusado con revocación de
   la familia, logout y forgot-password con respuesta uniforme.

**Pendiente, en este orden:**
6. **Probar en el navegador** contra la API Nest (`npm run db:up`, `npm run api:start`, `npm run web:start`, abrir
   `http://127.0.0.1:4300`): login, recargar (debe seguir la sesión), logout, kiosko (rotación del QR; para no esperar
   los 15 min, arrancar la API con `JWT_ACCESS_TTL_S=60`), exportar Excel, guardar estudiante o docente con invitación,
   reenviar invitación, `/set-password` (sin `RESEND_API_KEY` el enlace sale en el log de la API) y `/forgot-password`.
   No se pudo hacer el 2026-12-01: la extensión de Chrome no estaba conectada.
7. Commit propuesto: `feat(web): auth propio contra la API Nest, sin Firebase (fase 4)`. Los diffs de
   `admin-students.ts`, `admin-teachers.ts` y `app.routes.ts` mezclan el cambio real con reformateo de prettier; si se
   quiere un historial más limpio, separar el formato en su propio commit.

**Deuda que dejaron las revisiones (no bloquea):**
- Backend: el refresh rotativo no tiene ventana de gracia. Si la respuesta de un refresh se pierde (red móvil, Render
  despertando), el cliente reintenta con el token viejo, el backend lo toma como reuso y cierra la sesión. Opción: aceptar
  el token anterior durante 10-30 s tras rotarlo sin revocar la familia. Decidir antes de desplegar (Fase 6).
- Backend: `forgot-password` tarda más cuando la cuenta existe (espera el envío del correo), lo que permite enumerar
  cuentas por tiempo. Opción: no esperar el envío. El rate limit lo frena pero no lo elimina.
- Frontend, menores: un llamador que se suma a una renovación vieja justo tras un logout + login recibe
  `SessionExpiredError` (carrera muy estrecha); `handleSessionLost` usa `router.url` completo como `returnUrl`.
- Faltan specs de `forgot-password-page` y de las páginas de admin; estas aún usan `any` en `edit()` y `clean()`.
- Hosting (Fase 6): enviar también `Referrer-Policy: no-referrer` como header.

**Para tener en cuenta:**
- La comprobación `returnUrl.startsWith('//')` de `login-page.ts` ya no está.
- Si se duplica una pestaña, el navegador copia el sessionStorage: las dos comparten el refresh token. La primera que
  renueve deja a la otra con un token ya rotado; al usarlo, el backend revoca la familia y se cierran las dos sesiones.
- `database/package-lock.json` y `functions/package-lock.json` ya estaban modificados antes de esta sesión; no son
  parte de la Fase 4.

## Actualización 2026-11-24 (Fase 3)

- **Fase 3 hecha:** módulos `qr`, `kiosk`, `attendance`, `audit` y `admin` en `apps/api/src`. `admin` se dividió en
  servicios por dominio (catálogos, estudiantes, docentes, periodos, kioskos, registros manuales, auditoría,
  exportación). Los 28 endpoints de Express existen en Nest con el mismo contrato (`/api/{auth,kiosk,attendance,admin}`).
- **Verificación:** `pc1`, `pc2`, `pc3` y `pc4` pasan contra la API Nest con Postgres local
  (`XRLAB_AUTH_MODE=api XRLAB_API_BASE_URL=http://127.0.0.1:3000/api`). Espaciarlos al menos 60 s: el rate limit de
  login (5/min) corta si se corren seguidos. 92 tests unitarios pasando.
- **Cambios intencionales respecto a Express:**
  - La invitación ahora la **envía el backend** (`POST /admin/{students,teachers}/:id/invitation`); el frontend debe
    dejar de enviarla (Fase 4).
  - `GET /admin/attendance/export` admite hasta 5.000 filas (el original recortaba a 100 por un tope del listado).
  - Se agregó validación con límites (`.max()`) a todos los bodies y fechas `AAAA-MM-DD`; `:id` se valida como UUID.
  - La zona horaria sale de `APP_TIMEZONE` (por defecto `America/Guayaquil`), antes estaba fija en el SQL.
  - Nuevo `@RawResponse()` para respuestas que no se envuelven (descarga de Excel) y `MessagedResponse` para mensajes
    de éxito dinámicos.
- **Variables nuevas:** `QR_SIGNING_KEY` (obligatoria, mínimo 32 caracteres), `QR_TOKEN_TTL_SECONDS`, `QR_ROTATE_SECONDS`,
  `QR_BATCH_SECONDS`, `APP_TIMEZONE`.
- **Pendiente de la Fase 3:** tests unitarios de `kiosk`, `attendance` y `admin` (hoy solo `qr` tiene spec; la
  verificación de estos módulos es por los scripts `pcN`), y subir de nivel la cobertura al 80 %.

## Actualización 2026-11-24

- **Fase 2 hecha:** migración `database/migrations/0004_auth_propio.sql`, módulo `apps/api/src/auth`
  (login, refresh rotativo con detección de reutilización, logout, set-password, forgot-password, session-check),
  `JwtAuthGuard` con `@Auth(...roles)`, correo por la API HTTP de Resend, contraseñas con argon2id, zod 4.
  77 tests pasando. **Decisiones tomadas por defecto** (se pueden cambiar): proveedor de correo Resend y
  Fase 5 con la opción A (importar usuarios y que definan contraseña nueva).
- **Verificado contra Postgres real (2026-11-24):** migraciones 0001-0004 (ahora `database:migrate:all` incluye la
  0004) y flujo completo: forgot-password, set-password (token de un solo uso), login, session-check, admin-check,
  refresh rotativo con revocación de la familia al reusar un token, y rate limit de login (429). Para repetirlo:
  `npm run db:up`, `npm run database:install`, `npm run database:migrate:all`, `.env` con `JWT_ACCESS_SECRET`.
- **Fase 3:** hecha el mismo día (ver "Actualización 2026-11-24 (Fase 3)" arriba).
- **Trabajo para juniors:** ver [`docs/juniors/README.md`](./juniors/README.md). Son tareas que solo agregan
  archivos nuevos (tests, README, Dockerfile, lógica pura del QR).
- **Helper de login hecho:** los `pcN-verify` usan `functions/scripts/lib/sign-in.mjs`. Con `XRLAB_AUTH_MODE=api` y
  `XRLAB_API_BASE_URL=http://127.0.0.1:3000/api` hacen login contra la API Nest (antes: `npm run database:seed:users`
  y `npm run database:seed:passwords`). `pc1` pasa 18/18 contra Nest. `pc2`-`pc4` fallarán hasta portar sus módulos.
- Deuda de la Fase 2: tests e2e con JSON malformado y body de más de 300 kb, y revisión con `security-reviewer`
  del módulo de auth (pendiente).

## Para retomar (última actualización: 2026-11-21, anterior a la Fase 2)

**Dónde está el trabajo:** rama `feat/migracion-nest` en
`C:\Users\LENOVO\Desktop\Proyectos\colaboraciones\proyecto-registro-asistencia-xrlab`. **Nada está commiteado.**
`git status`: modificados `.gitignore` y `package.json`; sin seguir `apps/api/`, `docker-compose.yml` y `docs/`.
El `origin` es `jeimytorresg/proyecto-registro-asistencia-xrlab` (repo de otra persona): antes de hacer push,
comprobar que hay permisos de escritura o trabajar con fork + PR.

**Estado verificado:** en `apps/api`, `npx tsc --noEmit -p tsconfig.json` limpio y `npx jest` con 40/40 tests
(98 % de cobertura en sentencias). La API compilada arrancó y respondió `/api/health`, el 404 y el CORS.
La revisión de código (`code-reviewer`) dio veredicto aprobado.

**Pendiente inmediato, en este orden:**
1. Abrir Docker Desktop y probar la BD local, que **no se pudo verificar** (Docker estaba apagado):
   `npm run db:up`, luego `npm run database:migrate:all` con
   `DATABASE_URL=postgresql://xrlab:xrlab_dev@127.0.0.1:5433/xrlab`, y `npm run database:verify`.
   Después ejecutar `apps/api` contra esa BD: `DatabaseService` solo se probó con mocks.
2. Decidir el commit (propuesta: `feat: esqueleto NestJS (fases 0 y 1)`).
3. Empezar la Fase 2 (auth propio). Necesita estas decisiones del usuario:
   - Proveedor de correo para invitación/reset (propuesta: Resend, API HTTP, plan gratis).
   - Fase 5: opción A (importar usuarios y que definan contraseña nueva) u opción B (migrar hashes de Firebase).
   - Subir zod a >= 4.6.6 antes de validar bodies de usuario (ver "Deuda conocida").
4. El `DATABASE_URL` de Neon todavía no se ha usado ni compartido; va solo en `apps/api/.env` (ignorado por git),
   con el host `-pooler`.

**Cómo correr lo que hay:** `cd apps/api`, copiar `.env.example` a `.env`, `npm test`, `npm run start:dev`
(escucha en `http://localhost:3000/api/health`).

## Objetivo

Dejar de usar Firebase (Functions, Auth y Hosting) y pasar a un backend propio en NestJS, monolito
modular, manteniendo las funciones principales de XRLAB: registro de asistencia por QR/quiosco,
administración, auditoría y registros manuales. Todo debe poder correr en planes gratuitos.

## Situación de partida

- Backend: app Express con 28 rutas en `/api/{auth,kiosk,attendance,admin}`, empaquetada como una sola
  Firebase Function (`xrlabApi`). Usa Postgres (Neon) con `pg` y SQL escrito a mano.
- Dependencias reales de Firebase: Firebase Auth (`verifyIdToken`, `createUser`, custom claims con el rol,
  correo de invitación/reset), Firebase Hosting (sirve Angular y reescribe `/api/**`) y los paquetes
  `firebase-functions` / `firebase-admin`.
- Frontend: Firebase solo se usa en `apps/web/src/app/core/services/auth.service.ts`. El resto va por
  `ApiClientService` con un Bearer token.
- BD: `users_profiles.firebase_uid` es la llave que une Firebase con Postgres.
- Los scripts `functions/scripts/pc{1..4}-verify-*.mjs` prueban los flujos de punta a punta y sirven como
  red de seguridad de la migración.

## Decisiones

| Tema | Decisión |
|---|---|
| Estructura | Monolito modular en `apps/api`, junto a `apps/web`. `functions/` se eliminó en la Fase 6. |
| Versión de Nest | **Nest 11 (CJS) + TypeScript 5.9 + Jest.** Nest 12 es solo ESM y `ts-jest` aún no soporta TypeScript 7. Subir a Nest 12 queda como tarea posterior. |
| Acceso a datos | SQL con `pg` detrás de un `DatabaseService`. Un ORM se evalúa después, no ahora. |
| Auth | JWT de acceso corto + refresh token rotativo (hash en BD). Contraseñas con argon2. |
| Contrato HTTP | Se mantiene el prefijo `/api`, el envelope `{ ok, data, message, requestId }` y los códigos de error. |
| Correo | Opcional: el primer ingreso no usa correo. Si se configura, API HTTP de Resend (no SMTP). |
| Hosting backend | **Vercel**, como función serverless (`api/index.mjs`), igual que el backend Express en main (decisión del equipo, 2026-11-26). Render queda descartado. |
| Base de datos | Neon (plan gratis), con la cadena `-pooler`. |
| Hosting frontend | **Vercel** (sitio estático), mismo dominio que la API: `/api` sin CORS entre orígenes. |

## Restricciones del plan gratis

> Esta sección se escribió pensando en Render. Con Vercel no hay "sueño" del servidor ni hace falta un ping; lo de
> Neon (suspensión a los 5 min, 100 CU-horas al mes) sigue valiendo.

- **Render:** 750 h/mes por workspace (alcanza para una instancia 24/7), se duerme tras 15 min sin tráfico
  y tarda entre 1 y 2 min en despertar.
- **Neon:** el cómputo se suspende a los 5 min sin actividad (no configurable) y hay un tope de 100 CU-horas
  al mes por proyecto.
- **El health check NO debe tocar la BD.** Si un ping periódico (para mantener Render despierto) hiciera una
  consulta, Neon nunca se suspendería y se agotarían las CU-horas. `/api/health` solo responde desde memoria.
- Un ping externo gratuito (UptimeRobot, cron-job.org) cada 10-14 min mantiene Render despierto.

## Fases

Estado al 2026-12-01: fases 0 a 7 hechas (ver "Pendiente" arriba).

### Fase 0 - Base y red de seguridad
- [x] Plan documentado.
- [x] `docker-compose.yml` con Postgres 16 para desarrollo local (puerto 5433).
- [x] `.env.example` completo para `apps/api`.
- [x] Scripts raíz `db:up`, `db:down` y `database:migrate:all`.
- [x] Verificado el 2026-11-24: `npm run db:up` y `npm run database:migrate:all` contra el Postgres local
      (hay que correr antes `npm run database:install`).
- [ ] Los scripts `pcN-verify` ya aceptan `XRLAB_API_BASE_URL`, pero su login usa el emulador de Firebase Auth.
      Se reemplaza por un helper de login propio en la Fase 2.

### Fase 1 - Esqueleto Nest
- [x] `apps/api` con config validada con zod (`DATABASE_URL` obligatoria al arrancar).
- [x] `DatabaseService` (pool, `query`, `withTransaction`, reintento solo ante fallo de conexión).
- [x] `/api/health` sin tocar la BD.
- [x] helmet, CORS restringido por `CORS_ORIGINS`, rate limit global, request id.
- [x] Envelope de respuestas y filtro global de errores con el mismo formato que Express.
- [x] Tests unitarios y e2e.

### Fase 2 - Auth propio (lo más delicado)
- Migración `0004`: `password_hash` en `users_profiles`, tabla `auth_tokens` (invitación y reset, un solo uso,
  con expiración) y tabla `refresh_tokens`.
- Endpoints: `login`, `refresh`, `logout`, `set-password` (desde invitación), `forgot-password`, `session-check`.
- `JwtAuthGuard` + `@Roles()` en lugar de `requireAuth`; sigue validando contra el perfil activo en BD.
- `auth-accounts.service` se reescribe: genera el token de invitación y envía el correo.
- `firebase_uid` se conserva hasta el final para poder volver atrás.
- Rate limit específico en login. Revisión de seguridad obligatoria.
- Helper de login común para los scripts `pcN-verify`.

### Fase 3 - Portar módulos, de menor a mayor riesgo
1. `kiosk` + `qr-token`
2. `attendance`
3. `admin` (`admin-pc4.service.ts` de 1.523 líneas se divide en módulos: students, teachers, periods,
   kiosks, manual-records, audit, catalogs)

Por módulo: tests primero, luego el port y verificación con el script `pcN` correspondiente.

### Fase 4 - Frontend
- Reescribir `auth.service.ts` sin el SDK de Firebase (login contra la API, token en memoria, refresh, interceptor).
- Quitar `sendInvitationEmail` del cliente (lo envía el backend).
- Desinstalar `firebase` y limpiar los `environments`.

### Fase 5 - Datos y usuarios
- Opción A (recomendada): importar usuarios a `users_profiles` y enviar un correo de "define tu contraseña".
- Opción B: exportar hashes de Firebase (scrypt modificado) y verificarlos en el primer login.

### Fase 6 - Despliegue y limpieza
- Build/Dockerfile para Render, `render.yaml` versionado, health check en `/api/health`, ping anti-sueño.
- Eliminar `functions/`, `firebase.json`, emuladores y `firebase-debug.log` (está versionado).
- Actualizar los scripts del `package.json` raíz.

### Fase 7 - Calidad
- Cobertura mínima del 80 %, tests e2e con supertest, revisión de seguridad del auth y revisión de código.

## Deuda conocida tras la revisión de la Fase 1

Salió de la revisión de código del esqueleto (veredicto: aprobado, sin hallazgos críticos ni altos).
Ya corregido: el 201 de Nest se normaliza a 200 (paridad con Express), el `X-Request-Id` entrante se
valida con una lista de caracteres seguros y el filtro no escribe si los headers ya salieron.

Pendiente, y cuándo resolverlo:

- **Antes de portar `admin` (Fase 3):** el interceptor global envuelve toda respuesta. La exportación de
  `admin.routes.ts` (~línea 194) envía un `Buffer`; hace falta un `@RawResponse()` (o dejar pasar
  `Buffer`/`StreamableFile`) para no corromper la descarga.
- **Al desplegar (Fase 6):** definir `NODE_ENV=production` explícito en Render. Con el valor por defecto
  (`development`) no se activa `trust proxy` (el rate limit pasaría a ser un único bucket para todos los
  clientes) y `CORS_ORIGINS` deja de ser obligatorio. Valorar una variable propia para `trust proxy`.
- **Antes de validar bodies de usuario (Fase 2):** `npm audit` marca zod 3.25.76 (GHSA-mrhx-c7xc-m3w5,
  agotamiento de memoria con colecciones grandes). No es explotable hoy (solo valida `process.env`), pero
  hay que subir a zod >= 4.6.6 (cambios incompatibles: `required_error`, `ZodIssueCode`) o acotar con
  `.max()` los arrays de los schemas de request.
- **Fase 2, al añadir el primer POST y `ValidationPipe`:** agregar tests e2e con JSON malformado y body de
  más de 300 kb (hoy solo hay un test unitario con un error simulado) y decidir si el mensaje de
  `BAD_REQUEST` expone el detalle del parser o por campo.
- Menor: los tests e2e de rate limit y CORS tienen hardcodeados los valores de `test/setup-env.ts`.

## Riesgos

- Seguridad del auth propio: hashing, rotación de refresh, expiración de invitaciones, rate limit en login.
- Usuarios existentes: definir la Fase 5 antes de apagar Firebase.
- Regresiones: red de seguridad con `pcN-verify` y tests nuevos.
- Arranque en frío (Render + Neon): la primera petición tras un rato de inactividad puede tardar.
