# Conectar un canal de mensajería del equipo

Los propietarios y administradores comienzan en **Configuración del equipo → Canales de mensajería** y abren la página de configuración de un canal. Siga las instrucciones que se muestran para la instalación actual. Configure una dirección accesible para los servicios externos cuando el canal requiera un retorno de autorización. [Configurar direcciones de acceso público](public-entries.en-US.md)

**Conectados** enumera los canales activados y en funcionamiento. En **Disponibles para conectar**, inicie o continúe la configuración, o compruebe un canal activado que necesite atención. **Próximamente** enumera los canales cuya configuración aún no está disponible.

- **Feishu.** Configure una aplicación interna de Feishu por equipo. Para Webhook, copie las URL de **Verificar configuración** en la consola de Feishu. Elija el envío al servidor del desarrollador en la configuración de eventos y en la de devoluciones de llamada, y pegue cada URL en su campo **URL de solicitud**. Feishu debe poder acceder a la dirección HTTPS. Para la conexión persistente, elija la conexión persistente para ambas suscripciones en la consola de Feishu, omita las URL de solicitud y permita las conexiones salientes desde Bowra. Cambiar las credenciales solo reinicia la conexión de Feishu. Las solicitudes web, las respuestas en curso y las tareas programadas continúan. Si la redirección de autorización no es accesible desde la intranet, los miembros pueden confirmar el vínculo en el bot.
- **Slack.** Configure la aplicación de Slack, registre el retorno del bot del equipo e instálelo en el workspace de Slack correspondiente. Pruebe un mensaje directo o mencione a Bowra en un hilo según lo permita su configuración. Si también activa MCP personal de Slack, siga las instrucciones separadas de autorización para miembros.
- **Microsoft Teams.** Siga la configuración de Azure Bot, registre el punto de conexión HTTPS externo completo para mensajes, incluido el prefijo de la instalación, y publique la aplicación para conversaciones personales en su tenant.

El bot comprueba primero el correo empresarial de Feishu y, si hace falta, la otra dirección del directorio. Vincula la primera cuenta activa de Bowhead de este equipo cuyo correo verificado coincida. Si la vinculación automática falla, la tarjeta privada muestra las direcciones consultadas. Si una vinculación existente bloquea la primera cuenta coincidente, confirma la vinculación manualmente.

Feishu usa el espacio que seleccionó en esta conversación mientras tenga acceso. En caso contrario, abre el último espacio guardado en Bowhead Web si está disponible en este equipo, o el primero de la lista al que tenga acceso. Envíe `/space` para cambiar de espacio. El bot confirma el nombre del espacio al que cambió.

Tras vincular su cuenta por primera vez, el bot le indica qué espacio usará antes de procesar su primera pregunta.

En las páginas de Slack y Teams, al cambiar algo aparece una barra de guardado en la parte inferior; elija **Guardar** para aplicarlo. Si sale de la página con cambios sin guardar, se le pregunta antes. Un secreto guardado no vuelve a mostrarse: el campo indica **Guardado**, con **Reemplazar** introduce uno nuevo y con **Mantener el valor guardado** lo deja como estaba. Si para activar falta algún campo, **Guardar** lo indica debajo de ese campo.

Después de la configuración, pruebe con una cuenta de miembro autorizada y compruebe el estado de configuración o error del canal concreto. La integración dirige los mensajes a un equipo de Bowra y utiliza el acceso disponible para el miembro.

Si elimina una conversación de Slack en Bowhead, el siguiente mensaje al bot en el mismo hilo de Slack inicia una nueva conversación en Bowhead.

Envíe `/clear` para borrar su conversación actual de Bowhead. El bot le indica el espacio actual. Su siguiente mensaje normal inicia allí una nueva conversación. Si hay una tarea en curso, espere a que termine y vuelva a enviar `/clear`. En los grupos de Feishu donde el bot puede responder, menciónelo junto al comando. El bot envía la confirmación en privado.

Cuando una tarea entrega un archivo PDF, Word, Excel, PowerPoint o CSV, el bot responde con el adjunto en la conversación original de Feishu. Esto también se aplica a los grupos donde el equipo permite respuestas públicas. Si el archivo supera los 30 MB o falla el envío, elija **Descargar en Bowhead** si aparece el botón. Si no aparece, abra la conversación original en Bowhead y descargue el archivo indicado desde **Resultados**. Para enviar adjuntos, conceda a la aplicación de Feishu permiso para subir archivos (`im:resource` o `im:resource:upload`) y publique la aplicación.

## Usar la conversación personal de Teams

1. Envíe un mensaje al bot. Si se le solicita, inicie sesión en Teams. Abra **Conectar Teams**, inicie sesión en Bowra con la cuenta de trabajo correspondiente y confirme. El enlace caduca a los diez minutos. Los miembros asociados anteriormente por correo electrónico deben confirmar una vez después de la actualización. Vuelva a Teams y envíe su pregunta.
2. Seleccione el espacio para su pregunta. Envíe `/space` para cambiarlo y después envíe la siguiente pregunta. Cada espacio mantiene su propia conversación. Si hay un resultado pendiente en el espacio anterior, vuelva a seleccionarlo para recibirlo.
3. Cuando una tarjeta de pregunta ofrezca **Enviar y continuar**, seleccione las opciones o introduzca el texto solicitado y envíelo. La respuesta continúa la tarea original. Si ya respondió en la web, se conserva esa respuesta. Las tarjetas que remiten a Bowra Web se pueden completar allí, en la conversación original.

Para consultas de datos, comprueba que tu cuenta vinculada tenga acceso al espacio de trabajo Datarc deseado. En un chat privado de Feishu, Bowra actualiza la tarjeta de la tarea cuando Feishu lo permite. Para una pregunta de selección única compatible, usa los botones o el menú desplegable. Para otras preguntas o una aprobación, el enlace de la tarjeta abre la conversación original en Bowra. En un grupo, solo la persona que hizo la pregunta ve el aviso.
