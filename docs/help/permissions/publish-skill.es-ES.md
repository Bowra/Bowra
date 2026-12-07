# Publicar un Skill del equipo

En una conversación, `/` puede añadir un método de Skill independiente accesible a la tarea actual sin configurar el Agent. Esto proporciona contenido del método de solo lectura; la ejecución de scripts y Tools conserva sus permisos existentes.

Si la tarea se pausa para hacer una pregunta, responda en esa tarjeta para continuar con el mismo Agent y método de Skill seleccionados. Antes de continuar se vuelven a comprobar su disponibilidad y su acceso.

Un Skill es un método reutilizable. La edición personal, el envío al equipo, la aprobación y la activación por cada miembro son acciones diferentes.

## Usar un Skill personal o configurarlo para un Agent

Abra **Skills → Mis Skills** para gestionar su versión personal. Una vez activada y sin problemas de importación pendientes, los Agents integrados de ejecución pueden leerla cuando sea necesario en conversaciones ordinarias; también puede pedirla por nombre. Guardarla o activarla no significa que se seleccione en todas las tareas, y leer sus instrucciones no habilita la ejecución de scripts.

Para hacer de un Skill una dependencia persistente de un Agent, configúrelo directamente o mediante un Plugin seleccionado. Un Skill personal requiere que el Agent esté configurado como **Solo yo**. Para configurarlo en un Agent compartido, envíelo al equipo mediante los pasos siguientes. Una vez aprobado, activado y disponible para todo el equipo, elija la versión del equipo en la configuración del Agent y guarde y aplique o publique la versión del Agent. La aprobación no añade el Skill automáticamente a los Agents.

Para usar un método en una tarea, selecciónelo desde `/` en el cuadro de mensaje; no necesita ser una dependencia guardada del Agent. Puede elegir un Agent con `@` o dejar que Bowra elija uno compatible. Si falla la selección automática, se conserva el borrador: elija un Agent con `@` y vuelva a enviar. El método comparte la capacidad de contexto del modelo seleccionado con el resto de la conversación. Si la tarea la supera, reduzca la entrada, compacte la conversación o elija un modelo adecuado de mayor capacidad antes de reenviar. Seleccionar el método no concede permisos adicionales de scripts o Tools.

## Primer envío

1. Abra **Mis Skills** y termine de editar y guardar su versión personal.
2. Elija **Enviar al equipo** cuando esté disponible.
3. Revise nombre, descripción, instrucciones, dependencias y uso previsto, y envíe.
4. Cuando se requiera aprobación, un propietario o administrador del equipo revisa el envío en **Centro de capacidades → Skills → Skills del equipo**. La notificación de aprobación abre esa página con la tarjeta del envío marcada; **Requiere atención** en el Centro de capacidades también lleva allí.

Tras la aprobación, los miembros pueden encontrar la versión del equipo. La disponibilidad para todo el equipo y la activación personal de cada uno siguen determinando si puede usarse en una sesión.

Leer un Skill no concede permiso para ejecutar sus scripts; añadir un Skill con scripts a un Agent permite que los ejecute en el entorno aislado (consulte [Crear un Agent](../create-agent.en-US.md#comprender-qué-skills-puede-usar-el-agente)). Si está desactivado, se revocó su permiso de ejecución o su importación necesita resolución mientras se preparan las entradas, la ejecución se detiene antes de comenzar. Corrija la disponibilidad o los permisos antes de reintentar; desactivar un Skill no cancela un script ya en curso.

## Actualizar un Skill

Edite su Skill publicado, guarde y envíe la actualización. Hasta que se apruebe y publique, sus compañeros normalmente siguen usando la versión publicada existente. No suponga que guardar un borrador de autor cambia la versión del equipo.

Para cambiar un archivo auxiliar, abra **Archivos**, abra el archivo, edítelo y guarde. **Archivos** enumera todos los archivos del paquete que los Agents pueden leer; cualquier archivo de texto se puede editar en cualquier carpeta o en la raíz. Para añadir uno en otro lugar, elija **Otra carpeta o raíz** e introduzca la ruta desde la raíz del Skill, por ejemplo `assets/theme.json`. Los archivos que no son texto, como imágenes o plantillas, pueden renombrarse o eliminarse, pero no editarse allí; para sustituir uno, suba una versión nueva del paquete.

Tras aprobar la actualización, los Agents que lo usan adoptan la nueva versión en su siguiente ejecución; sus propietarios ven el aviso y una recomendación de volver a evaluar el Agent. Si la propia versión del equipo se edita directamente y vuelve a revisión, los Agents que la incluyen no pueden usarla ni guardarse o publicarse con ella hasta que un propietario o administrador la apruebe de nuevo.

## Rechazo, cancelación y administración directa

Lea los comentarios de rechazo, revise la versión personal y vuelva a enviar cuando esté lista. Cancele un envío pendiente solo cuando el flujo ofrezca esa acción. Una edición directa del administrador cambia la versión del equipo; coordínese con el autor original para que futuras actualizaciones no se sobrescriban.

Si falta **Enviar al equipo**, compruebe que sea su versión personal guardada y que la función del equipo esté disponible. La lista de uso de un Skill solo muestra Agents y recursos que usted puede ver; consultarla no concede permiso para editar, desactivar ni eliminar.

Relacionado: [Publicar un Agent](publish-agent.en-US.md) · [Referencia de roles y acciones](../permissions-reference.en-US.md)

Al guardar instrucciones o gestionar archivos, el editor comprueba que el paquete siga coincidiendo con la versión abierta. Si otra ventana o Coach lo guardó, su texto local permanece en el editor. Si se indica que el Skill cambió, copie lo que quiera conservar y vuelva a abrir sus archivos actuales antes de enviar otra edición. Un guardado en conflicto no establece qué versión es actual; conserve el texto sin guardar hasta comparar.

Guardar el contenido y completar la comprobación de importación son resultados distintos. Si una comprobación falla o queda desactualizada, una revisión ya pendiente sigue pendiente. Vuelva a inspeccionar los archivos actuales; una comprobación fallida no demuestra que se hayan resuelto los bloqueos anteriores.

Cuando esté disponible la creación de Skills con Coach, puede pedir en la conversación que cree o edite su Skill personal. Describa los archivos o el comportamiento que desea cambiar. Coach conserva los demás archivos del paquete y su preferencia de activación. Un guardado satisfactorio cambia directamente su versión personal; la inspección de importación y la prueba de negocio son independientes. Si se interrumpe el guardado, pida recuperar la operación original en la misma conversación antes de solicitar otra edición. Un conflicto requiere comparar los archivos actuales. El envío y la aprobación del equipo siguen los pasos anteriores.

Cuando la conversación indique que se guardó un Skill, lea también sus notas de inspección. Una nota amarilla, como la falta de ejemplos de activación, puede requerir mejoras; un bloqueo o una comprobación incompleta deben resolverse antes de confiar en él. Que esté guardado y activado no significa que se hayan probado la selección automática ni los resultados de negocio. Si cambió después del guardado comunicado, inspeccione su versión actual antes de continuar. Una solicitud solo de borrador deja sin cambios su Skill guardado.
