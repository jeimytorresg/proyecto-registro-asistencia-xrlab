# API de XRLAB

NestJS 11 con Postgres y SQL directo, sin ORM. Todas las rutas empiezan por `/api`.

## Comandos

```bash
npm install
npm run start:dev
npm test
npm run typecheck
npm run build
npm run start:prod
```

`GET /api/health` responde sin tocar la base de datos.

## Módulos

| Carpeta en `src` | Qué hace |
|---|---|
| `auth` | Ingreso, sesiones, primer ingreso y restablecer acceso |
| `attendance` | Entradas, salidas y motivos fuera de horario |
| `kiosk`, `qr` | Sesiones del kiosko y códigos QR firmados |
| `schedules` | Horario semanal de cada estudiante |
| `admin`, `audit` | Panel, catálogos, registros manuales, Excel y bitácora |
| `notifications`, `mail` | Avisos en la aplicación y cola de correos |
| `jobs` | Tarea diaria: avisos de inasistencia, correos y limpieza |
| `device-errors` | Fallos de cámara que reportan los teléfonos |
| `web` | Entrega la aplicación web cuando existe `WEB_DIST_DIR` |

## Respuestas

```json
{ "ok": true, "data": {}, "message": "opcional" }
```

```json
{ "ok": false, "error": { "code": "QR_EXPIRED", "message": "El QR expiró." } }
```

Cada respuesta lleva `X-Request-Id`, que también aparece en el log.

## Sesión

- El token de acceso dura 15 minutos y vive solo en la memoria del navegador.
- El de renovación dura 30 días en una cookie `HttpOnly`, `SameSite=Lax`, y cambia con cada uso. Por eso la web y la
  API tienen que estar en la misma dirección.
- Las contraseñas usan argon2id (19 MiB, 2 vueltas, 1 hilo) y se verifican de dos en dos. Las guardadas con parámetros
  anteriores se renuevan cuando la persona ingresa.

## Límites

| Qué | Límite |
|---|---|
| General, por ruta | 100 por minuto |
| Ingreso, estado de la cuenta y primer ingreso | 120 por minuto |
| Renovar la sesión | 600 por minuto |
| Declarar horario | 5 por minuto |
| Contraseñas falladas de una cuenta | 10 en 15 minutos |

Con sesión se cuenta por cuenta; en las rutas públicas, por IP. Un aula entera sale a internet con la misma IP.

## Variables

Obligatorias:

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Postgres. En Neon, la dirección con `-pooler` |
| `JWT_ACCESS_SECRET` | Firma de sesiones, 32 caracteres o más |
| `QR_SIGNING_KEY` | Firma de los QR, 32 caracteres o más |
| `CORS_ORIGINS` | Dirección de la web. Obligatoria en producción |

Opcionales:

| Variable | Por defecto | Para qué |
|---|---|---|
| `APP_BASE_URL` | `http://localhost:4300` | Enlaces de los correos |
| `WEB_DIST_DIR` | sin definir | Carpeta de la web compilada, para servirla desde la API |
| `TRUST_PROXY_HOPS` | `1` | Proxies delante de la API. Ver cómo comprobarlo en [DESPLIEGUE](../../docs/DESPLIEGUE.md) |
| `CRON_SECRET` | sin definir | Protege `/api/jobs/daily`. Sin ella, esa ruta responde 503 |
| `PG_POOL_MAX` | `5` | Conexiones a la base |
| `THROTTLE_LIMIT`, `THROTTLE_TTL_MS` | `100`, `60000` | Límite general |
| `RESEND_API_KEY`, `MAIL_FROM` | sin definir | Correos. Sin ellas no se envía ninguno |
| `MAIL_DAILY_LIMIT` | `90` | Tope de la cola de correos por día |
| `STAFF_FIRST_ACCESS_BY_EMAIL` | `false` | Primer ingreso de administradores y docentes con enlace al correo |
| `ABSENCE_NOTICE_FREQUENCY` | `WEEKLY` | `DAILY` solo para pruebas |
| `QR_TOKEN_TTL_SECONDS`, `QR_ROTATE_SECONDS`, `QR_BATCH_SECONDS` | `30`, `10`, `60` | Vigencia y cambio del QR |
| `APP_TIMEZONE` | `America/Guayaquil` | Zona horaria de horarios y reportes |

`STAFF_FIRST_ACCESS_BY_EMAIL=true` exige en producción `RESEND_API_KEY`, un `MAIL_FROM` de un dominio verificado en
Resend y `APP_BASE_URL` con `https`. Si falta algo, la API no arranca y dice qué falta.
