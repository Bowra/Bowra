# Alertas y entrega de tareas

Una tarea programada se ejecuta mientras usted hace otra cosa. Su Agent puede señalar una ejecución cuando el resultado necesita atención inmediata, y usted puede elegir recibir resultados solo de las ejecuciones señaladas.

## Cómo le avisa una tarea

Cuando una ejecución encuentra algo que merece su atención, como un valor que cruza el umbral vigilado o datos que faltan, el Agent de la tarea genera una alerta con uno de tres niveles:

- **Nota**: aparece en sus notificaciones.
- **Señalada**: también aparece en una pestaña abierta de Bowra y como notificación del navegador cuando la pestaña está en segundo plano (consulte [Notificaciones](notification-center.en-US.md)).
- **Urgente**: también envía un correo a la dirección de su cuenta. Si la tarea ya le envía el resultado por correo, recibe ese correo marcado como urgente en vez de otro adicional.

Solo el propietario recibe las alertas. La alerta nombra la tarea; ábrala para ver la ejecución y la explicación de lo encontrado. Una tarea envía como máximo una alerta por ejecución y cinco al día. Después de la quinta, una ejecución que debería alertar no envía alerta, pero con **Solo cuando se señale** seguirá recibiendo su resultado como de costumbre.

## Elegir cuándo recibir resultados

1. Abra **Tareas programadas** en la barra lateral principal y edite la tarea.
2. En **Notificaciones**, active **Enviar un resumen por correo al terminar**.
3. En **Cuándo entregar**, elija:
   - **Cada ejecución** para recibir el resultado tras cada ejecución satisfactoria, la opción predeterminada.
   - **Solo cuando se señale** para recibirlo únicamente cuando el Agent haya señalado esa ejecución. Las demás siguen apareciendo en el historial de ejecuciones.
4. Seleccione **Guardar**.

## Notas

- Describa en las instrucciones de la tarea qué debe considerarse digno de señalar, por ejemplo «avísame si los ingresos diarios bajan más de un 20 %».
- Si una ejecución se señala depende del criterio del Agent, que puede equivocarse. Si perder un resultado tendría un coste, elija **Cada ejecución**.
- El correo urgente solo se envía a la dirección de su propia cuenta, cuando usted es miembro activo del equipo de la tarea y el servicio de correo del equipo está configurado.
- Un correo de resultado marcado como urgente se envía al finalizar. Si la ejecución falla, se detiene para preguntarle algo o sigue en curso diez minutos después de la alerta, el correo de alerta se envía por separado.
- Si las alertas están desactivadas en su instalación de Bowra, se entregan todas las ejecuciones como antes, independientemente de la opción elegida.
