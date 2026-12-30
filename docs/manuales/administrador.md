# Manual para administradores

Puedes hacer todo lo del [manual para docentes](docente.md), con todos los estudiantes, y además lo siguiente.

## Al empezar un ciclo

1. **Periodos**: registra el nuevo con sus fechas y tócale **Activar**. Sin un periodo activo nadie puede registrar
   asistencia.
2. **Docentes**: registra a los nuevos y desactiva a quienes ya no están.
3. **Estudiantes**: regístralos y elige su docente.
4. **Kioskos**: confirma que estén los equipos que se van a usar.

Cada estudiante declara su horario otra vez en cada ciclo.

## Restablecer un acceso

En Estudiantes o Docentes, **Restablecer acceso**. Se borra la contraseña, se cierran sus sesiones y la persona crea una
nueva desde el login. Hazlo cuando esté lista para entrar, no antes.

Cuando el correo esté configurado se puede activar `STAFF_FIRST_ACCESS_BY_EMAIL`: administradores y docentes recibirán un
enlace en su correo para crear la contraseña, y ya nadie podrá adelantarse.

## Sesiones incompletas

En Registro manual, **Cerrar sesiones incompletas** cierra las entradas de días anteriores que nunca registraron salida.
Quedan con cero horas. Para darles sus horas, corrige cada una con un registro manual.

## Desactivar en lugar de borrar

Desactivar a una persona le quita el acceso y conserva su historial. Para reactivarla, edítala y guarda.

## Errores de cámara

Agrupa los fallos por navegador y teléfono. Si uno se repite, recomienda a esos estudiantes usar la foto del QR.

## Tarea diaria

De madrugada se envían los correos pendientes y se limpian datos viejos. Una vez por semana avisa de las inasistencias de
la semana anterior a cada estudiante y a su docente. Corre en GitHub, pestaña **Actions**, **Tarea diaria**. Si falla,
GitHub envía un correo.

## Cada mes

Revisa el consumo de Neon y de Render como explica [DESPLIEGUE](../DESPLIEGUE.md).
