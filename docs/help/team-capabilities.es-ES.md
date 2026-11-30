# Usar Plugins del equipo

Un Plugin es una selección reutilizable de Tools y Skills. Los administradores del equipo pueden darle un nombre y una descripción y elegir entre los recursos disponibles. Por ejemplo, un Plugin de «Investigación» puede combinar herramientas de búsqueda web con un Skill de investigación.

Los nombres integrados usan el inglés por defecto y las etiquetas chinas disponibles cuando la interfaz está en chino. Los nombres que asigne a sus propias Tools, Skills, Plugins y Agents permanecen tal como los escribió.

## Explorar y usar

Los miembros pueden abrir **Centro de capacidades → Plugins** para ver los Plugins activos. La página es una tabla con tres grupos: **Integrados**, **Equipo** (solo si hay Plugins del equipo) y **Solo asistente de configuración**. Los Plugins integrados son conjuntos de Tools incluidos con Bowra, como análisis de datos, informes y lienzo, e investigación web. Puede elegirlos para sus propios Agents, incluidos correo y entrega de Google. El estado de un Plugin, como «No está listo» o «Desactivado para el equipo», aparece tras su nombre solo cuando corresponde. Haga clic en una fila o en su flecha para ver las Tools que incluye y su versión; los propietarios y administradores también ven la columna **En uso** y la lista **Quién lo usa**. Puede buscar y filtrar por fuente y estado. Los Plugins de configuración, como apariencia o idioma de respuesta, solo los usa el asistente de configuración del sistema y aparecen al final en el grupo contraído **Solo asistente de configuración**. Puede desactivarlos como los demás; el asistente dejará de cambiar ese tipo de configuración por usted. No puede seleccionarlos para sus propios Agents.

**Plugins del equipo** muestra las selecciones activas del equipo y su contenido; la sección aparece solo si el equipo tiene Plugins. Al crear o editar su Agent, abra **Qué puede usar**, seleccione un Plugin del equipo y guarde. También puede seleccionar Tools y Skills individuales.

Los Agents usan el contenido más reciente en su siguiente ejecución. Una ejecución ya en curso conserva la selección con la que comenzó. Si se desactiva un Plugin, los Agents que lo usan siguen funcionando sin las Tools y Skills que aportaba; las seleccionadas individualmente no se ven afectadas. Un Plugin también puede incluir instrucciones de métodos de solo lectura; leer un método no concede permiso para ejecutar sus scripts. Si la versión del método no está disponible o entra en conflicto con una selección independiente de Skill, la comprobación indica el Skill afectado y la acción necesaria antes de guardar.

Un Plugin ayuda a seleccionar recursos. Que una Tool o Skill pueda ejecutarse realmente sigue dependiendo de los permisos y la disponibilidad del usuario, del Agent y del recurso.

Cuando Coach esté disponible, pídale en la conversación: «Añade Conocimiento de equipo de Notion a mi Agent de investigación». Coach añade el Plugin activo al borrador del Agent. Publique el borrador desde la pestaña **Publicar** del Agent para usar el cambio. Si la conexión del equipo necesita autorización o el Plugin aún necesita configuración, primero debe ocuparse un administrador del equipo.

## Responder desde páginas de Notion del equipo

Los propietarios y administradores pueden elegir **Conocimiento de equipo de Notion** en **Empezar desde una plantilla** al crear un Plugin del equipo. Elijan la fuente de Notion del equipo. En Fuentes de Tools, autoricen y activen la fuente e importen las herramientas de búsqueda y lectura de páginas antes de usar la plantilla. Pueden incluir consultas de bases de datos cuando esa herramienta esté disponible. Revisen fuente y herramientas y guarden. La conexión usa la cuenta de Notion elegida por el administrador; use una cuenta cuyo contenido accesible pueda compartirse con los miembros previstos.

Añada el Plugin a su Agent y pregunte por una decisión de proyecto o pegue un enlace de página de Notion. El Agent busca la respuesta y enlaza las páginas que la respaldan. Para abrir un enlace en Notion necesita acceso con su propia cuenta. Si la fuente se desconecta o se vuelve a autorizar con otra cuenta o workspace, pida a un administrador del equipo que revise la conexión y las herramientas del Plugin.

## Desactivar Plugins y Tools integradas

- **Plugins**: cada Plugin tiene un interruptor **Yo** que solo le afecta a usted; el aviso inferior permite deshacerlo. Los propietarios y administradores ven también el interruptor **Equipo**. Antes de aplicar un cambio para todo el equipo, Bowra enumera los Agents afectados, incluidos los integrados, y las tareas programadas; se aplica desde su siguiente ejecución. Si el equipo desactiva un Plugin, los miembros no pueden volver a activarlo para sí mismos.
- **Tools integradas**: **Centro de capacidades → Tools** las agrupa por propósito. Los propietarios y administradores pueden activarlas o desactivarlas. Desactivar una Tool la retira de todos los Agents, incluidos los que la reciben mediante un Plugin. Al activar una Tool que escribe o envía contenido fuera de Bowra, como enviar correo o escribir en Google Docs, se pide confirmar primero el riesgo. Elija **Detalles** para ver qué hace y, si es propietario o administrador, qué Agents y tareas la usan. No existe la opción **Confirmar siempre**: una vez concedido el acceso no se vuelve a preguntar.
- Desactivar algo nunca cambia la configuración de un Agent; al volver a activarlo se restaura automáticamente.

## Gestionar Plugins

Los propietarios y administradores abren la lista existente con **Gestionar Plugins del equipo** en **Centro de capacidades → Plugins**. Incluye los Plugins desactivados para poder reactivarlos. Si todavía no hay ninguno, se muestra un estado vacío; elija **Crear Plugin** arriba a la derecha. Seleccione el nombre para editarlo o **Cancelar** para volver. Introduzca nombre y descripción, seleccione Tools y Skills y guarde. Si una conexión integrada ofrece una plantilla, como Shopify, selecciónela en **Empezar desde una plantilla** para rellenar el formulario; nada se guarda hasta que usted lo haga.

Las Tools y Skills se agrupan: un grupo por cada conexión del equipo, incluidas fuentes de Tools y conexiones de servicios integrados activas; después las Tools integradas por los mismos grupos de la página Tools, y por último los Skills. Cada grupo muestra cuántos elementos están seleccionados y los que ya tienen selección se abren automáticamente. Busque por nombre, propósito o fuente. Un elemento no seleccionable indica el motivo; cuando un administrador pueda corregirlo, por ejemplo confirmando la categoría de una Tool, el motivo enlaza a esa configuración. Si una Tool o Skill ya incluidos dejan de estar disponibles, aparecen arriba en **Selecciones ya no disponibles**; quítelos y guarde.

Editar un Plugin actualiza los recursos que usan los Agents que lo seleccionaron a partir de su siguiente ejecución. Antes de desactivarlo, avise a los propietarios afectados para que actualicen su configuración.

Para eliminarlo permanentemente, elija **Eliminar** en su entrada, revise el número de Agents afectados y confirme. Sus Tools y Skills se retiran inmediatamente de las futuras ejecuciones de esos Agents; las ejecuciones en curso conservan sus recursos iniciales. Los borradores de Agents también pierden la selección. Las versiones históricas siguen siendo visibles, pero restaurar una antigua no vuelve a seleccionar un Plugin eliminado.

Un **Outcome** describe un resultado que un Agent promete, como «escribir un informe». Es independiente de la selección de recursos de un Plugin.
