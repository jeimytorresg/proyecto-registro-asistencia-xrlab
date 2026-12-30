# XRLAB: registro de asistencia

Registra la entrada y la salida de los estudiantes en el laboratorio con un QR que cambia cada 10 segundos, y guarda
qué hicieron en cada visita.

## Cómo funciona

1. Un equipo del laboratorio muestra el QR (el **kiosko**).
2. El estudiante lo escanea con la cámara del teléfono y queda registrada su entrada.
3. Al terminar vuelve a escanearlo, escribe qué hizo y queda registrada su salida.
4. Docentes y administradores ven los registros en el panel y los exportan a Excel.

Cada estudiante declara su horario una vez por ciclo. Si entra fuera de ese horario, se le pide el motivo.

## Manuales

- [Estudiantes](docs/manuales/estudiante.md)
- [Docentes](docs/manuales/docente.md)
- [Administradores](docs/manuales/administrador.md)

## Partes del proyecto

| Carpeta | Qué es |
|---|---|
| `apps/web` | La aplicación web (Angular 21) |
| `apps/api` | La API (NestJS 11). Ver su [README](apps/api/README.md) |
| `database` | Migraciones y datos de prueba (Postgres 16; en producción, Neon) |
| `e2e` | Recorridos en el navegador (Playwright) |
| `docs` | Manuales, despliegue e historial |

## Probar en tu computadora

Hace falta Node 22 o superior y Docker Desktop abierto.

```bash
npm run database:install
npm run api:install
npm --prefix apps/web install
npm run db:up
```

Crea `apps/api/.env` a partir de `apps/api/.env.example` y llena `JWT_ACCESS_SECRET` y `QR_SIGNING_KEY`. Crea también
`database/.env` con esta línea:

```
DATABASE_URL=postgresql://xrlab:xrlab_dev@127.0.0.1:5433/xrlab
```

Prepara la base:

```bash
npm run database:migrate:all
npm run database:seed
npm run database:seed:users
DATABASE_URL=postgresql://xrlab:xrlab_dev@127.0.0.1:5433/xrlab npm run database:seed:passwords
```

Y arranca cada parte en su terminal:

```bash
npm run api:start
npm run web:start
```

Abre http://127.0.0.1:4300. En desarrollo, el login ofrece botones con los usuarios de prueba.

## Pruebas

```bash
npm run api:test
npm run web:test
npm run jobs:test
```

Los recorridos en el navegador usan una base aparte, en memoria, que se crea de cero cada vez:

```bash
npm --prefix e2e install
npx --prefix e2e playwright install --only-shell chromium
npm run api:build && npm run web:build
npm run e2e:prepare
npm run e2e:test
npm run e2e:stop
```

## Producción

La guía está en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md): por qué se cayó Vercel en diciembre de 2026, cómo pasar a
Render y qué revisar cada mes.
