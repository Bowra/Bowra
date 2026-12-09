# Conectar un servidor MCP del equipo

Los propietarios y administradores pueden añadir un servidor MCP como conexión del equipo en **Centro de capacidades → Conexiones → Conexiones del equipo** para que los Agents del equipo usen capacidades seleccionadas de un servicio externo. Se añade un servicio MCP y herramientas elegidas de él; esto no concede automáticamente a los miembros acceso a una cuenta en ese servicio.

**Conexiones del equipo** es una sola lista: primero los servidores MCP y documentos OpenAPI, cada fila con su tipo, y después los servicios integrados. Busque por nombre o herramienta, o use **Tipo** para ver solo un tipo.

Si cada miembro debe usar su propia cuenta en vez de una compartida, puede iniciar sesión en **Conexiones → Mis conexiones**; consulte [Conectar un servicio MCP personal](personal-mcp.en-US.md).

## Añadir un servicio MCP y elegir herramientas

1. Abra **Centro de capacidades → Conexiones → Conexiones del equipo**, elija **Añadir conexión** arriba a la derecha y, después, **Servidor MCP** en **Conectar por su cuenta**.
2. El asistente se abre con **Servidor MCP** ya seleccionado. Introduzca la dirección. Si requiere autenticación, introduzca las credenciales o complete la autorización cuando se le solicite.
3. Seleccione **Leer herramientas**, espere a que Bowra cargue las herramientas ofrecidas y seleccione las que necesitan los Agents del equipo.
4. Introduzca un nombre para la fuente y confirme. Después puede verla, probar su conexión, desactivarla o editarla desde la lista. Si cierra el asistente después de escribir una dirección o leer las herramientas, primero pregunta **¿Descartar estos cambios?**

Las credenciales guardadas no pueden volver a leerse ni mostrarse. Conecte solo servicios confiables y use credenciales con los privilegios mínimos. Las instalaciones en la nube requieren direcciones HTTPS públicas; las internas pueden usar direcciones internas.

Si el servicio usa OAuth, inicie sesión con una cuenta cuyo contenido accesible pueda compartirse con el equipo. Los Agents de miembros elegibles usan los permisos de esa cuenta. Después de autorizar, elija **Elegir Tools** en la fuente, guarde la selección y actívela. Para acotar una lista larga, filtre por categoría y seleccione o deseleccione los resultados visibles. Si el servicio rechaza la dirección de retorno, abra Bowra mediante una entrada pública HTTPS verificada y vuelva a autorizar.

## Gestionar herramientas añadidas

Puede probar la conexión, editar el nombre, reemplazar las credenciales y desactivar cada fuente. Al editar, una credencial guardada solo aparece como Guardado; elija **Reemplazar** para escribir una nueva. La dirección no se puede cambiar después de guardar; para usar otra, añada una fuente nueva. Cuando está desactivada, no se envían llamadas nuevas; una llamada externa ya en curso puede terminar. Eliminarla también borra sus credenciales guardadas y no se puede deshacer. Si abre una conexión desde **Gestionar conexión** en la página Tools o desde los detalles de una Tool, la página se desplaza hasta esa conexión y la marca, y **Volver a Tools** en la cabecera regresa a la lista de la que venía. Si la conexión del enlace se eliminó, la página lo indica; busque la conexión en la lista.

## Actualizar la lista de herramientas

Cuando un servicio MCP añade o retira herramientas, elija **Actualizar lista de Tools** en las acciones de la fuente, en el menú **⋯** a la derecha de su tarjeta. Bowra lee las ofrecidas actualmente y enumera las diferencias respecto a la lista guardada:

- **Herramientas añadidas**: las que ofrece ahora. Si al añadir la fuente solo seleccionó algunas, las nuevas no se importan automáticamente.
- **Herramientas retiradas del servidor**: las que dejó de ofrecer y que no se importaron. Retirarlas no afecta a Agents.
- **Herramientas importadas que dejarán de funcionar**: las importadas que ya no ofrece. Tras actualizar, los Agents no podrán llamarlas. La vista previa enumera Agents, tareas en curso y programaciones afectadas; estas se pausan hasta confirmar de nuevo sus dependencias. Si se retiraron todas las importadas, la actualización desactiva la fuente.
- **Herramientas modificadas**: las que aún ofrece pero cuya descripción o parámetros cambiaron. Cada una muestra el cambio y si está importada. Después, los Agents usan la versión nueva la próxima vez que llamen a una herramienta importada.

Nada cambia hasta elegir **Actualizar lista de Tools**; **Cancelar** deja todo igual. Si la lista o su uso cambia durante la revisión, Bowra la lee de nuevo y pide revisar los nuevos cambios. Si no se añadió, retiró ni cambió nada, la vista previa indica que está actualizada.

Un servicio MCP que requiera autorización debe estar autorizado antes de actualizar su lista.

## Cuando termina una autorización

Un servicio autorizado sigue funcionando sin intervención: Bowra renueva el acceso cuando es necesario, una vez para todo el equipo aunque varias conversaciones lo usen a la vez. Si deja de aceptarla, por ejemplo por caducidad tras mucho tiempo sin uso, porque alguien retiró el acceso de Bowra o cambió el servidor de inicio de sesión, la tarjeta muestra **Necesita autorización** y **Autorizar**. Las llamadas desde conversaciones dejan de enviarse y el Agent indica al usuario que consulte a un administrador.

Elija **Autorizar** e inicie sesión de nuevo; las herramientas importadas permanecen igual. Mientras esté pendiente, aún puede desactivar la fuente. **Actualizar lista de Tools** vuelve a estar disponible tras autorizar.

## Elegir herramientas para importar

Para importar herramientas omitidas al añadir la fuente o añadidas por una actualización, elija **Elegir Tools** en sus acciones. Después de que una actualización añada herramientas a una fuente que solo importa algunas, la confirmación también ofrece **Elegir Tools**, marcando las nuevas como **Nuevas**.

La lista muestra todas las herramientas de la última lista guardada y marca las importadas. Seleccione las que deben usar los Agents y elija **Guardar**. Mantenga al menos una; para dejar de usar todas, desactive la fuente.

Si desmarca herramientas importadas, Bowra muestra primero el impacto: herramientas que se retirarán y Agents, tareas en curso y programaciones que usan la fuente. Nada cambia hasta **Confirmar y guardar**; **Volver** regresa a la lista. Tras guardar, los Agents no pueden llamar a las retiradas y las programaciones afectadas se pausan hasta confirmar de nuevo sus dependencias.

Si la fuente la usan Agents del equipo, tareas en curso o programaciones, revise el impacto y repare esas dependencias antes de desactivarla o eliminarla. Los servicios externos pueden realizar acciones irreversibles; confirme las reglas de uso de datos del equipo y los permisos del servicio antes de activar una herramienta.

## Confirmar cada llamada que pueda cambiar datos

Cuando la instalación activa la confirmación de llamadas, Bowra pregunta a quien inició la tarea antes de llamar a una herramienta MCP que pueda cambiar datos. La confirmación aparece bajo el paso pendiente y muestra la conexión del equipo, herramienta, descripción, si cambia sistemas externos, puede eliminar o sobrescribir datos, o tiene el riesgo sin verificar, y todos los argumentos que se enviarán:

- **Permitir esta llamada** la ejecuta una vez con los argumentos mostrados.
- **Permitir siempre en esta sesión** también permite llamadas posteriores a la misma herramienta en la sesión actual. Termina cuando termina la sesión o cambia la definición de la herramienta.
- **Rechazar y omitir** no ejecuta la llamada.
- Si nadie decide en tres minutos, se omite.

Después de decidir, la solicitud permanece como un registro de una línea. Si está en otra página, un aviso enlaza a la conversación y el título de la pestaña muestra cuántas acciones esperan.

Las herramientas que el servicio marca como solo lectura se ejecutan sin preguntar. Una marcada a la vez como solo lectura y eliminación cuenta como no marcada. Las marcadas como escritura o eliminación pueden seleccionarse para Agents y se confirman en cada llamada. Las no marcadas no pueden seleccionarse hasta que un propietario o administrador confirme su categoría; cuando el asistente las usa, cada llamada se confirma. Cada llamada usa la cuenta con la que se conectó la fuente, por lo que actúa como esa cuenta para todos los miembros. Las tareas programadas no tienen a nadie que confirme y omiten esas llamadas.

### Confirmar la categoría de una herramienta

Los propietarios y administradores pueden registrar qué hace cada herramienta si el servicio la marca incorrectamente o no la marca:

1. Elija **Confirmar categorías de Tools** en las acciones de la fuente, en el menú **⋯** de la tarjeta.
2. Cada herramienta muestra lo que marcó el servicio y qué significa. Elija **Solo lectura**, **Cambia sistemas externos** o **Elimina o sobrescribe**; **Según la marca del servicio** conserva la marca del servicio, y una herramienta que el servicio no marcó muestra **Sin confirmar** hasta que elija. No se ofrecen categorías inferiores a la marcada por el servicio.
3. Seleccione **Guardar**. El cambio se aplica desde la siguiente tarea.

Una herramienta confirmada como solo lectura se ejecuta sin preguntar, y una no marcada con categoría confirmada puede seleccionarse para Agents. Si el servicio cambia después su definición, la confirmación deja de aplicarse y la lista pide volver a confirmarla. Confirme **Solo lectura** únicamente para herramientas que no puedan cambiar datos.

## Ejecutar flujos de trabajo de n8n

Cuando la instalación activa las herramientas de flujos de n8n, una fuente MCP conectada al servidor MCP de instancia de n8n (una dirección terminada en `/mcp-server/http`) puede ofrecer flujos individuales como herramientas. Cada flujo aprobado ejecuta su versión publicada en n8n y espera el resultado.

1. En n8n, publique el flujo y active **Disponible en MCP**. Se pueden aprobar flujos iniciados por webhook o programación.
2. En Bowra, elija **Flujos de trabajo de n8n** en las acciones de la fuente (menú **⋯** a la derecha). Los flujos no publicados o no disponibles en MCP se cuentan, pero no se enumeran.
3. Seleccione **Revisar** junto a un flujo. Elija su categoría según lo que hace con los datos, escriba la descripción que leerá el modelo y compruebe el esquema de entrada: los campos del cuerpo de la solicitud webhook. El borrador enumera los campos que lee la versión publicada; añada tipos y marque los obligatorios.
4. Seleccione **Aprobar**. El flujo se convierte en una herramienta a partir de la siguiente tarea.

El asistente puede usar flujos aprobados en cualquier tarea. Para dar a un Agent personalizado los flujos de una fuente, cree un Plugin a partir de la plantilla **Flujos de trabajo de n8n** en **Centro de capacidades → Plugins → Plugins del equipo** y selecciónelo en el Agent.

Tenga en cuenta:

- Una ejecución espera hasta 5 minutos, o 15 minutos en una tarea programada. Una más larga se informa como aún en curso, con un enlace a la ejecución en n8n.
- Si el flujo se publica de nuevo en n8n, las ejecuciones se detienen por cambio de versión hasta que revise y apruebe la nueva.
- Los flujos de solo lectura se ejecutan sin preguntar, también en tareas programadas. Los que escriben o eliminan datos piden confirmación a quien inició la tarea en cada ejecución y requieren que la confirmación de llamadas esté activada.
- Los flujos se ejecutan como la cuenta de n8n con la que se autorizó la fuente. Cuando n8n lo solicite, conceda solo lectura y ejecución de flujos y lectura de ejecuciones.
- No necesita importar las herramientas propias de n8n para ejecutar los flujos aprobados. Importar `execute_workflow` permite al asistente ejecutar cualquier flujo disponible en MCP sin su aprobación; déjelo sin seleccionar.
- n8n limita las solicitudes MCP por dirección (100 cada 5 minutos de forma predeterminada). Bowra permanece por debajo de ese límite; un administrador de n8n puede aumentarlo con `N8N_MCP_SERVER_RATE_LIMIT`.

Cada tarjeta de fuente muestra los Agents y tareas programadas que la usan. Una fuente activa también indica **Los ayudantes integrados pueden usarla**: los ayudantes integrados, salvo Lead, el asistente de configuración y Coach, pueden llamar a sus Tools en conversaciones y dejan de hacerlo al desactivar la fuente. Un ayudante puede mostrar primero un paso **Cargar herramientas del equipo**: carga las Tools que necesita la tarea antes de llamarlas.
