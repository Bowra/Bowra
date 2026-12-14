# Iniciar un análisis

Usa esta guía cuando quieras que Bowra analice material, formule una pregunta o prepare un informe. No necesitas conocer todos los agentes, Skills o ajustes de permisos antes de empezar.

## Completar la configuración del equipo

Los propietarios y administradores del equipo pueden abrir **Preparación del equipo** desde el menú de usuario. La página destaca la siguiente configuración esencial pendiente. Sigue su acción a la página de ajustes correspondiente y después usa **Volver a preparación** para regresar y actualizar el estado.

Las comprobaciones completadas, las capacidades y la configuración recomendada, y la información del equipo están contraídas de forma predeterminada. Expándelas para revisar la configuración, los permisos y los detalles de las comprobaciones. Las advertencias que requieren atención permanecen visibles aunque las comprobaciones esenciales estén completas. Los ajustes recomendados no reducen el progreso esencial; algunas capacidades aún requieren su propia configuración antes de usarse.

Cuando se cumplen las cinco comprobaciones esenciales, la página muestra **Tu equipo está preparado**. Puedes entrar en Bowra o volver más tarde para revisar la configuración. Una conexión configurada no demuestra que el servicio externo esté disponible en ese momento.

## Antes de empezar

- Confirma que has iniciado sesión con tu propia cuenta y has seleccionado el equipo y el espacio correctos.
- Prepara un resultado esperado, público, intervalo de tiempo y criterios de decisión claros.
- Proporciona solo los archivos, campos y contexto necesarios. Nunca incluyas contraseñas, tokens u otros secretos en una conversación o archivo adjunto.

## Empezar a trabajar

1. Selecciona **Nuevo trabajo** en la navegación izquierda.
2. Comprueba el equipo y el espacio en la parte superior. Si van a colaborar compañeros, asegúrate de que pertenezcan a ese espacio.
3. Indica el resultado esperado y añade el contexto, alcance y criterios. Por ejemplo: «Compara las ventas del este de China de este trimestre con las del trimestre anterior, explica los principales factores y proporciona tres recomendaciones para la dirección».
4. Añade solo los archivos pertinentes e indica cómo debe usarse cada uno.
5. Envía la solicitud y revisa el proceso y el resultado. Continúa en el mismo trabajo para precisar las condiciones o corregir el alcance; crea un trabajo nuevo solo para una pregunta nueva.

Para reutilizar una presentación y actualizar contenido concreto, consulta [Completar o actualizar una plantilla de PowerPoint](powerpoint-templates.en-US.md).

## Responder preguntas durante el análisis

En una conversación normal, un agente puede mostrar una tarjeta de preguntas para confirmar un periodo, definición de métrica u otra condición. Responde cada pregunta, añade tu propia respuesta cuando sea necesario y envía para continuar. La tarjeta significa que el análisis espera tu respuesta; no significa que haya terminado. Si no aparece una tarjeta, usa la pregunta mostrada en la conversación para dar más detalles.

Cuando un agente seleccionado con `@` pregunta después de leer su Skill, responde en la tarjeta original para continuar con ese agente y los resultados de lectura conservados. Si después prepara un documento, la misma tarea recibe tus respuestas guardadas. Formular la pregunta no escribe el resumen de espera en tu informe.

- Si hay una sola pregunta de opción única, seleccionar una respuesta la envía. Para indicar un número o texto concreto, escríbelo en **Escribe tu propia respuesta…** en la tarjeta y selecciona **Enviar**.
- Si hay varias preguntas u opciones múltiples, responde cada una y selecciona **Confirmar y continuar**.
- Si aún no puedes responder una pregunta, selecciona **Omitir esta pregunta**, o **Omitir todas y dejar que decida el modelo** para que el modelo decida a partir del contexto. Al omitir, el resultado puede cubrir solo parte de la pregunta.
- Para cambiar la pregunta original, selecciona **Reformular →**. La tarjeta se cierra y la pregunta original vuelve al cuadro de redacción para que puedas editarla y enviarla de nuevo.

Después de responder, puedes actualizar la página para revisar las preguntas, tus respuestas y los resultados posteriores.

## Cuando aparece «Estado del envío sin confirmar»

Mientras un mensaje se envía normalmente, solo ves un estado de espera. Si se interrumpe la red después del envío y la página no puede determinar si la tarea ha empezado, aparece **Estado del envío sin confirmar** junto al cuadro de redacción. La edición se pausa y tu contenido se conserva.

- Selecciona **Comprobar y reintentar** para comprobar el resultado del envío original. Si es necesario continuar el envío, se reutiliza la misma presentación para no crear la tarea dos veces.
- Si no quieres esperar, selecciona **Abandonar y seguir editando**. Si la tarea original realmente había empezado, la página te lleva a esa conversación; solo si no había empezado vuelve a ser editable tu borrador.
- Si la comprobación falla por ahora, vuelve a intentarlo más tarde. Tu contenido no se borra.

Un borrador con referencias `@` o `/` también puede mostrar una copia de solo lectura. No aparece mientras un envío está en curso; aparece cuando se interrumpió o no se puede confirmar su resultado. Selecciona **Ver referencias y parámetros** para revisarla, o usa **Copiar texto** o **Copiar borrador completo** para conservar el contenido. Mientras el estado del envío siga sin confirmar, usa primero las acciones junto al cuadro de redacción.

## Seleccionar un agente, método o herramienta

Cuando el cuadro de redacción muestre un menú de atajos, escribe `@` para seleccionar un agente y `/` para seleccionar una Skill, un resultado o una Tool disponible. Las entradas desactivadas no están disponibles; consulta la explicación del menú. Los recursos seleccionados se convierten en etiquetas en el cuadro. Selecciona una etiqueta, o enfócala con Tab y pulsa Intro, para completar los parámetros obligatorios. **Aplicar parámetros** actualiza el borrador; aún debes enviar la tarea.

Usa la etiqueta de origen para distinguir recursos con el mismo nombre. Un recurso no disponible mantiene visible su explicación. Una Skill que hayas desactivado indica que debes volver a activarla en **Centro de capacidades → Skills**. Puedes seguir eligiendo entre los resultados disponibles si otra categoría no se carga, o seleccionar **Reintentar** para volver a cargarla.

Puedes seleccionar un agente disponible del equipo o del sistema sin añadir un método. Una Skill ya incluida en ese agente se puede mencionar como instrucción normal sin un formulario de parámetros independiente. Si no hay un agente compatible disponible, elige uno que incluya la Skill o pide a su propietario que la añada. Seleccionar instrucciones no concede permiso para ejecutar scripts. Cuando una tarea compatible muestre una tarjeta de preguntas, responde en ella para continuar con el agente y los métodos originales. No necesitas volver a seleccionarlos. Enviar un mensaje nuevo, incluso uno editado mediante **Reformular**, inicia una tarea independiente en vez de responder a la tarjeta pendiente. Si han cambiado el acceso o los materiales de la tarea, puede que no se pueda continuar; sigue el mensaje de la tarjeta.

Si una tarea necesita un espacio de trabajo de Datarc, selecciónalo de la lista cuando se solicite. El nombre seleccionado aparece mientras la tarea continúa. La tarea original y sus archivos adjuntos permanecen disponibles durante la selección. Un archivo retirado, un permiso modificado o materiales caducados pueden impedir la continuación.

En una tarjeta de selección de espacio de trabajo, marca **Recordar mi elección** para usarla como predeterminada en tareas futuras. Déjala desmarcada para utilizar la selección solo en el chat actual.

El agente de análisis también puede enumerar los espacios de trabajo de Datarc disponibles y usar estas mismas herramientas de cambio cuando solicites otra fuente. Las preguntas normales sobre datos siguen usando el espacio seleccionado.

Di «cambia a …» para cambiar la fuente del trabajo nuevo en la ejecución actual. Los ayudantes que ya estén trabajando conservan su fuente original. Una elección temporal pertenece a este chat; pedir que se recuerde cambia tu valor predeterminado para tareas futuras sin sustituir la elección temporal de otro chat. Comprueba el resultado: el cambio puede funcionar en la ejecución actual aunque falle el guardado o no se pueda confirmar. Las actualizaciones conservan una elección anterior de espacio de trabajo cuando se pueden confirmar su equipo y conexión originales. Si la fuente es ambigua, vuelve a elegirla una vez; una elección guardada más reciente se conserva. Si la conexión original de la tarea o el acceso han cambiado, inicia una tarea nueva con una fuente explícita en lugar de continuar el ayudante anterior con otra fuente.

Los agentes integrados disponibles también admiten estas selecciones y tarjetas de preguntas. Puedes seleccionar uno solo o combinarlo con un método disponible.

Si otros agentes ayudan con tu tarea, pueden seguir usando sus propios métodos. Un método seleccionado para el agente principal no se comparte automáticamente con ellos.

También puedes poner en cola una tarea con un agente o método mientras se ejecuta otra. Cuando empiece la tarea en cola, conserva tu selección. Si hace una pregunta, responde en la tarjeta de esa tarea para continuar. Puedes cancelar una tarea en cola antes de que empiece.

Cuando un agente pida un valor que falta después de leer un método, responde en la tarjeta. Los archivos de texto compatibles, el texto extraído de PDF, las vistas previas XLSX y las imágenes PNG, JPEG o WebP permanecen con la tarea original; no necesitas volver a subirlos. Si un archivo cambió o ya no es accesible, puede que la tarea no pueda continuar. Los PDF usan texto extraíble; proporciona por separado imágenes o datos cuando necesites páginas escaneadas o gráficos. Las vistas previas de Excel solo muestran las primeras 30 filas no vacías de cada hoja. Analizar el libro completo requiere un agente con las herramientas de lectura de archivos necesarias.

Para Word o PowerPoint, termina de subir el DOCX o PPTX y explica cómo quieres utilizarlo. Un agente configurado para leer adjuntos puede leer su texto cuando lo necesite y conservar el resultado mientras te hace una pregunta. Responde en esa tarjeta para continuar. Leer texto no interpreta gráficos, imágenes ni el diseño de página, y no crea un documento a partir de una plantilla. Un archivo modificado, eliminado o inaccesible no se puede sustituir silenciosamente durante la continuación.

Cuando la creación de imágenes esté disponible en el menú `/`, selecciónala y describe la imagen que necesitas. También puedes poner la solicitud en cola mientras se ejecuta otra tarea. Si pregunta por el estilo u otro detalle que falta, responde en su tarjeta para continuar con la selección original. El resultado debe incluir una imagen generada; una descripción de texto por sí sola no completa una solicitud de imagen.

Cuando una herramienta o conexión del equipo revisada esté disponible en `/`, selecciona un agente del equipo con `@` y completa los parámetros solicitados. Puedes enviar la tarea inmediatamente o ponerla en cola. Si pide información antes o después de una lectura de herramienta compatible, responde en la tarjeta original; el agente y los parámetros de la herramienta permanecen seleccionados. Las lecturas correctas guardadas se reutilizan cuando continúa la tarea. Si los resultados han caducado o cambió el acceso, puede que no se pueda continuar. Seleccionar una conexión permite utilizar sus herramientas disponibles según sea necesario. Seleccionar una herramienta concreta requiere que esa herramienta termine correctamente. Una tarea fallida no significa que la herramienta nunca se ejecutara; comprueba el resultado antes de volver a enviarla.

Si **Atribución DuPont del ROE** está disponible en el menú de métodos, selecciónala para desglosar la rentabilidad en margen, rotación de activos y apalancamiento. Proporciona la empresa, el periodo, los ingresos, el beneficio neto, los activos medios y el patrimonio medio cuando los conozcas. Las cifras obligatorias que falten pueden solicitarse en una tarjeta. El método también puede explicar el modelo DuPont de cinco factores o la creación de valor cuando se disponga de los datos adicionales. Seleccionar un método no activa scripts ni conexiones de datos adicionales.

Cuando las **plantillas de prompts MCP** estén disponibles en `/`, elige un agente del equipo con `@`, selecciona de una a tres plantillas y completa sus parámetros. Puedes enviar inmediatamente o poner la tarea en cola con archivos adjuntos. Las plantillas proporcionan material de referencia después del envío; completar los parámetros no contacta con el servicio. Responde en la tarjeta original a las preguntas sobre información faltante para conservar el agente, los parámetros y los adjuntos compatibles. El material de plantilla guardado y las lecturas de métodos completadas se reutilizan al continuar. Si cambian los permisos o caduca el material, puede que no se pueda continuar. Actualmente las tareas de prompts no pueden mezclar otras etiquetas de recursos ni usar el modo de planificación; los métodos existentes del agente siguen disponibles.

## Ajustes personales

Los ajustes personales son páginas directas. Abre **Ajustes** en el menú de la cuenta o usa la dirección correspondiente: Cuenta `/settings/profile/`, Seguridad `/settings/security/`, Apariencia `/settings/appearance/`, Memoria `/settings/memory/` o Exportar `/settings/export/`. Puedes guardar estas direcciones en marcadores o abrirlas directamente desde otra página.

Cuando una notificación de sugerencia de memoria te pida revisar un elemento, selecciónala para abrir **Ajustes → Personal → Memoria**. Revisa allí las sugerencias pendientes antes de que caduquen.

## Encontrar ajustes y capacidades

Abre **Ajustes** en el menú de la cuenta para encontrar tus preferencias personales y los ajustes del equipo o del espacio que puedes administrar. Las direcciones existentes de las páginas siguen funcionando.

El resumen del Centro de capacidades es una página. **Requiere atención**, arriba, muestra solo lo que puedes resolver ahora, por ejemplo una conexión cuyo inicio de sesión no terminó, una conexión del equipo pendiente de autorizar (solo propietarios y administradores) o una herramienta que todavía no puede ejecutarse. No aparece si no hay nada que resolver. Debajo, una tarjeta por recurso sigue el orden de la barra lateral: Skills, herramientas, Plugins y Conexiones. Las tareas programadas y los agentes tienen sus propias entradas en la barra lateral. Cada tarjeta muestra sus recuentos, incluidos los tuyos, y sus enlaces; los propietarios y administradores del equipo también encuentran allí las páginas de administración correspondientes. En la tarjeta Conexiones, los propietarios y administradores ven el número de conexiones del equipo, sus propios recuentos y **Gestionar conexiones del equipo**; los miembros ven sus propios recuentos y **Abrir Conexiones**. Las herramientas y los Plugins tienen cada uno su propia página, y los marcadores antiguos siguen abriéndolas. Para crear un agente cuando cumplas los requisitos, abre **Agentes → Crear agente**; no es necesario ser administrador del equipo. Ver un recurso en el catálogo no concede permiso para ejecutarlo ni cambiar su configuración.

Los administradores autorizados pueden abrir la **Consola de administración** desde el menú de la cuenta y cambiar entre trazas y aprobaciones operativas, gobernanza de recursos y páginas de auditoría disponibles en la barra lateral. Las revisiones de publicación y las confirmaciones de tus conexiones personales permanecen en sus páginas originales. Usa **Volver al trabajo** para regresar a tu tarea.

## Decidir si un resultado es utilizable

Si la respuesta indica que un filtro solicitado no se aplicó o que falta una métrica o dimensión, comprueba el alcance de los datos devueltos antes de usar sus totales. Pide a Bowra que vuelva a ejecutar la consulta con el periodo, región o categoría exactos que necesitas y comprueba que el nuevo resultado los refleje.

Que un agente termine su parte no significa que toda la tarea haya terminado. Comprueba el estado final y la respuesta de la tarea. La información de uso o coste no disponible es desconocida, no cero.

Un estado de entrega desconocido significa que el servicio no ha confirmado el resultado de la llamada. No significa que la llamada fallara ni que fuera gratuita. Comprueba el registro más reciente de la tarea antes de volver a enviarla; una respuesta tardía puede actualizar el registro después de que la tarea se detenga.

Antes de compartir un resultado terminado, comprueba que responde a la pregunta, usa el periodo y los filtros solicitados, conecta las cifras clave con las conclusiones y tiene una configuración de uso compartido adecuada para el informe, los adjuntos y los datos de origen. Un informe compartido no concede a tus compañeros acceso a tu conversación privada, a todos los adjuntos ni a tu identidad de datos.

**Mis informes** en la barra lateral muestra 50 informes cada vez. El extremo derecho de la barra de herramientas muestra cuántos coinciden con la búsqueda y los filtros actuales («N encontrados» al buscar). Al pie de la lista aparece «Mostrando N de M»; selecciona **Cargar más** para el siguiente grupo. Los informes ya mostrados y la sección **Compartidos conmigo** situada debajo permanecen como estaban. Cuando se muestran todos, el pie indica «Se muestran los N informes». Cambiar la búsqueda, el espacio, el orden o el interruptor de informes vacíos vuelve a empezar desde el primer grupo. Si falla la carga, selecciona **Reintentar**; los informes ya mostrados permanecen.

## Guías siguientes

- [Conceder acceso al espacio](permissions/space-access.en-US.md)
- [Publicar un agente](permissions/publish-agent.en-US.md) o [Contratar y utilizar un agente](permissions/use-agent.en-US.md)
- [Resolver problemas de acceso](permissions/troubleshoot-access.en-US.md)
- [Seguridad y sandbox sin conexión](security-sandbox.en-US.md)
- [Revisar un informe existente](revise-report.en-US.md) o [Enviar correo](email.en-US.md)

Si tu entorno admite métodos en el modo de planificación, selecciona un agente del equipo y los métodos de solo lectura disponibles, describe la tarea y revisa el plan antes de confirmarlo. Puedes editar los pasos antes de confirmar; un plan modificado debe confirmarse de nuevo. Los pasos principales conservan el agente y los métodos seleccionados, mientras que los ayudantes usan sus propios recursos. Los pasos principales obligatorios no se pueden omitir ni cambiar a otro agente; inicia una solicitud nueva para cambiar esa selección. Esta ruta inicial no acepta adjuntos ni otros tipos de recursos seleccionados. Si cambia el acceso o se borran los materiales mientras el plan espera, no puede continuar con materiales de sustitución.

Confirmar un plan conserva el idioma de su tarea original cuando tu preferencia de respuesta es automática o sigue tu entrada. Una preferencia explícita de idioma de respuesta o un requisito del equipo siguen aplicándose. Un plan que solo solicita una respuesta devuelve el resultado en la conversación; un plan que solicita un informe produce un informe. Los archivos que entrega un plan aparecen debajo de su respuesta, como en cualquier otra respuesta.

**Agents**, después de Biblioteca en la barra lateral principal, es un grupo: al hacer clic en su nombre solo se despliega y muestra **Mercado**, **Mis Agents** y **Destacados**. Las pestañas, los detalles y los editores de administración de agentes mantienen seleccionado **Mis Agents**. El **Centro de capacidades** también solo se despliega y muestra **Resumen**, **Skills**, **Tools**, **Plugins** y **Conexiones**. **Conexiones** aparece siempre para los propietarios y administradores del equipo, y para los miembros cuando el equipo les ofrece una conexión personal (MCP personal o inicio de sesión de Google). **Tareas programadas** está después de **Mis informes**, con el número de tareas activas al lado. Los filtros de categoría y Mis Skills permanecen dentro de la página de Skills. Las Tools, los Plugins, los Skills y los agentes ofrecen sus acciones de administración correspondientes cuando tienes permiso, con enlaces de regreso a la página del recurso; en la página Tools, **Gestionar conexiones del equipo** abre en cambio **Conexiones → Conexiones del equipo**, con **Conexiones** seleccionado en la barra lateral.
