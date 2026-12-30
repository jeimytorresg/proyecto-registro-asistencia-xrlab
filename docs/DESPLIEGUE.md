# Despliegue

Estado al 2026-12-29: producción estaba en Vercel y quedó bloqueada. El paso a Render está preparado y probado en local.
Falta crear el servicio y hacer el cambio.

## Qué pasó con Vercel

Vercel bloqueó la cuenta completa (`402 DEPLOYMENT_DISABLED`) por pasar el límite del plan gratis: 1.212.800 llamadas a la
API en 30 días, con un tope de 1.000.000.

En un día normal hay entre 1.300 y 2.300. Entre el 21 y el 24 de diciembre hubo de 143.000 a 341.000 por día.

La causa más probable es el kiosko. Cuando fallaba el pedido del QR, por ejemplo con la sesión vencida, volvía a pedirlo
cuatro veces por segundo sin parar. Reproducido en local con la versión publicada: 14.120 pedidos por hora, unos 339.000
por día. Vercel no muestra gratis el detalle por ruta, así que no hay una prueba directa de esos días.

Ya está corregido: espera entre 2 y 30 segundos después de cada fallo, se detiene si la sesión terminó y se pausa fuera
del horario del laboratorio. **Sin esa corrección, cualquier otro servicio se habría agotado igual.**

## Por qué Render y un solo servicio

La cookie de sesión exige que la web y la API estén en la misma dirección, y no hay dominio propio. Por eso la API entrega
también la web (`WEB_DIST_DIR`). El mismo proceso sirve en cualquier proveedor que corra Node.

| Plan gratis de Render | Qué significa aquí |
|---|---|
| Se duerme tras 15 minutos sin uso | La primera persona espera cerca de un minuto. Con el kiosko abierto no se duerme |
| 5 GB de salida al mes | La web pesa 1,4 MB |
| 750 horas al mes | Alcanza para un servicio encendido siempre |
| 0,1 CPU y 512 MB | Ver las mediciones |

Medido en un contenedor con esos mismos recursos:

| Prueba | Resultado |
|---|---|
| Arranque | 10 segundos |
| 150 sesiones que se recuperan a la vez desde una IP | Todas bien, la más lenta en 6,5 s |
| 40 ingresos con contraseña a la vez | Todos bien, el más lento en 14,4 s |
| 40 estudiantes que declaran horario a la vez | Todos bien, el más lento en 2,2 s |
| Memoria | 143 MB |
| 8 ingresos a la vez con contraseñas creadas antes del cambio | 22 s |
| 40 ingresos a la vez con contraseñas creadas antes del cambio | **No alcanza: ninguno respondió en 70 s** |

La última fila solo importa el primer día. Las contraseñas actuales se guardaron con parámetros más pesados y cada una se
aligera la primera vez que la persona ingresa. Ese día, que ingresen en grupos de 15 o antes de la clase. La otra salida es
pagar un mes del plan de 7 USD: con 0,5 CPU, los 8 ingresos tardaron 3,8 segundos.

## Pasos para el cambio

### 1. Antes

- [ ] Cerrar todas las pestañas del kiosko viejo. Todavía tienen el error: si Vercel vuelve, lo agotarían otra vez.
- [ ] Conseguir la `DATABASE_URL` de Neon (la que tiene `-pooler`) con quien administra esa cuenta. En Vercel está marcada
      como sensible y no se puede leer.
- [ ] Mirar en Neon la región y las horas de cómputo usadas del mes. El plan gratis da 100.
- [ ] Crear en Neon una rama de respaldo.
- [ ] Unir la rama `fix/qr-rotacion-kiosko` a `main` con un pull request. Lleva todo lo anterior.

### 2. Base de datos

Las dos migraciones solo agregan; la versión anterior sigue funcionando con ellas.

```bash
npm run database:install
DATABASE_URL="<neon>" npm run database:migrate:absence-notifications
DATABASE_URL="<neon>" npm run database:migrate:schedule-check
```

### 3. Render

1. Crear la cuenta y un **Blueprint** con este repositorio. Es público, así que no hace falta instalar nada en GitHub.
   Render lee `render.yaml`.
2. Si la región de Neon no es Virginia, cambiar `region` en `render.yaml` **antes** de crear el servicio. Después no se
   puede.
3. Llenar lo que pide:
   - `DATABASE_URL`: la de Neon.
   - `CORS_ORIGINS` y `APP_BASE_URL`: la dirección del servicio, por ejemplo `https://xrlab-asistencia.onrender.com`.
     Si Render asigna otro nombre, corregir las dos.
4. Los secretos se generan solos. Si en Vercel había `RESEND_API_KEY` y `MAIL_FROM`, agregarlas a mano.

Render no publica solo los cambios: se hace con **Manual Deploy** cuando el equipo lo decida.

### 4. Comprobar antes de abrirlo

- [ ] `/api/health` responde `healthy`.
- [ ] Ingresar como administrador, docente y estudiante de prueba.
- [ ] Abrir un kiosko, registrar entrada y salida con un teléfono, y probar la foto del QR en un iPhone.
- [ ] Comprobar los proxies. Render pone varios delante y su número no está documentado:

```bash
curl -si https://<servicio>/api/health | grep -i x-ratelimit-remaining
curl -si -H "X-Forwarded-For: 1.2.3.4" https://<servicio>/api/health | grep -i x-ratelimit-remaining
```

| Qué se ve | Qué hacer |
|---|---|
| El número baja de uno en uno en los dos comandos, y vuelve a 99 desde otra red (por ejemplo, datos del teléfono) | Está bien |
| Con el segundo comando vuelve a 99 | Bajar `TRUST_PROXY_HOPS` en 1: se puede engañar al límite |
| Desde otra red sigue bajando, o salta sin orden | Subir `TRUST_PROXY_HOPS` en 1: todos comparten el mismo límite |

### 5. El cambio

- [ ] Abrir cada kiosko en la dirección nueva.
- [ ] Avisar al curso la dirección nueva. Hay que ingresar otra vez y volver a crear el acceso directo del teléfono. Las
      contraseñas y los horarios son los mismos.
- [ ] Quitar `crons` de `vercel.json`.

### 6. Después de la primera semana completa (lunes a domingo)

Recién ahí se enciende la tarea diaria. Avisa de las inasistencias de la semana anterior: si se enciende antes, el curso
recibiría avisos falsos por los días en que el sistema estuvo caído.

En GitHub, **Settings → Secrets and variables → Actions**, quien administra el repositorio crea:

- la variable `XRLAB_BASE_URL` con la dirección del servicio;
- el secreto `CRON_SECRET` con el valor que generó Render.

Luego **Actions → Tarea diaria → Run workflow**. Mientras no exista la variable, la tarea no corre.

GitHub la desactiva si el repositorio pasa 60 días sin cambios. Se reactiva en esa misma pantalla.

## Cada mes

- **Neon**: horas de cómputo. Es el siguiente límite. Por cálculo, un kiosko abierto las 24 horas gasta cerca de 180 de las
  100 del plan gratis. Con la pausa nocturna quedan unas 90, todavía muy cerca del tope: hay que cerrar el kiosko al
  terminar la jornada y los días sin clases.
- **Render**: horas y transferencia. Si se pasa sin tarjeta registrada, suspende el servicio hasta el mes siguiente.

## Volver a Vercel

El código sigue funcionando allí. Vercel pide esperar 30 días y, según su personal, solicitar la reactivación en
https://vercel.com/help cuando el uso ya esté dentro del límite. Antes de publicar en Vercel hay que desplegar esta
versión, nunca la anterior.
