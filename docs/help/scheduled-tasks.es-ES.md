# Crear y administrar tareas programadas

Abra **Tareas programadas** en la barra lateral principal, debajo de **Mis informes**. La página enumera las tareas existentes y su próxima ejecución; el número junto a la entrada indica cuántas tareas están activas.

1. Cree una tarea y asígnele un nombre reconocible. Elija el espacio donde debe ejecutarse y describa la pregunta, el resultado esperado y el alcance de los datos. Si vincula una Skill o un Agent, compruebe que pueda usar las fuentes necesarias.
2. Elija **Cada hora**, **Diaria**, **Días laborables**, **Semanal**, **Mensual**, **Trimestral**, **Anual** o **Manual**. Las ejecuciones mensuales, trimestrales y anuales usan un día del 1 al 28 o **Último día**, porque no todos los meses tienen los días 29 a 31; en las trimestrales, elija primero el mes del trimestre. Compruebe la zona horaria y la próxima ejecución mostrada. En la configuración avanzada, use una expresión cron de cinco campos cuando las opciones predefinidas no cubran la programación.
3. Elija cómo utiliza la tarea las conversaciones, por ejemplo, iniciar una conversación nueva en cada ejecución o continuar en su conversación vinculada. Configure el envío opcional por correo y guarde. Si falta el nombre o la consulta, Guardar lo indica debajo del campo; la Skill o el Agent vinculado y las notificaciones están marcados como **Opcional**. Si cierra el panel con cambios sin guardar, se le pregunta antes.

La lista lee cada programación en la zona horaria de la tarea. Si esa zona es distinta de la suya, la programación la nombra y la próxima ejecución se muestra en su hora. La cabecera de la página muestra cuántas tareas están activadas y el límite.

Cuando pide al asistente en el chat que cree una tarea programada, aparece bajo la respuesta la tarjeta **Tarea programada configurada** con la frecuencia, la próxima ejecución y cómo se guardan los resultados. **Ver en Tareas programadas** abre esta página en esa tarea con su historial desplegado. La tarjeta refleja la configuración al crearla; los cambios posteriores se ven en esta página, y una tarea eliminada se indica como no encontrada.

Use el menú de la fila para **Ejecutar ahora**, editar, pausar o eliminar, también en el móvil; eliminar pide confirmación antes. Abra **Historial de ejecución** para comprobar los resultados, abrir el trabajo generado y revisar el estado de entrega. Si una ejecución espera información, use la tarjeta de pregunta original. Si la tarea se pausó después de perder acceso a un espacio, Agent o Tool, repare la dependencia antes de volver a activarla. [Alertas y entrega de tareas](scheduled-task-alerts.en-US.md)

Cada cuenta puede tener hasta 20 tareas programadas activas entre sus espacios. Al alcanzar el límite, seleccione **Ir a una tarea activa** y pause una tarea activa para liberar una plaza.
