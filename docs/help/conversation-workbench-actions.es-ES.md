# Arrastrar archivos, atajos y ayudas en la conversación

Este artículo describe cómo arrastrar archivos y usar los atajos y las ayudas de la página de conversación. Para conocer la distribución de la página, consulta [Diseño de la página de conversación](conversation-workbench.en-US.md).

## Reutilizar archivos generados anteriormente

Pide a Bowra que muestre archivos que generó antes en la conversación cuando vuelvas a necesitarlos. Los nombres originales y los controles de descarga identifican cada archivo. Reutilizar un archivo conservado no genera otra copia.

Puedes referirte a un archivo anterior mediante parte de su nombre. También funciona con archivos que hayas subido y con uno de los muchos archivos producidos en una sola respuesta: Bowra lo busca en la conversación. Si varios archivos tienen nombres parecidos, indica a cuál te refieres.

Abrir una conversación o sus resultados puede requerir una breve espera mientras termina otra actualización. Si sigue sin poder cargarse, vuelve a abrir la conversación y sigue el error mostrado. No vuelvas a enviar la tarea original solo para recuperar un archivo existente.

## Cancelar una pregunta sin responder

Selecciona **Cancelar** en una pregunta sin responder para cerrarla y cerrar su tarea en pausa, incluidas las preguntas de conversaciones anteriores. Los trabajos más recientes continúan. **Omitir** pide al agente que continúe usando su propio criterio. Una pregunta anterior sin responder permanece visible al enviar otro mensaje o recargar la conversación. También puedes pedir expresamente al agente que la cancele; si hay varias pendientes, identifica cuál. La cancelación solo se completa cuando el servicio la confirma. Si falla, la pregunta sigue disponible con un error. Solo puedes cancelar tus propias preguntas en un espacio accesible donde tengas permiso de escritura.

Si no se pueden comprobar las preguntas anteriores, selecciona **Reintentar** para actualizar su estado. Si no se puede confirmar la cancelación, actualiza el estado antes de volver a intentarlo.

## Compactar una conversación larga

Abre el menú **⋯** del título de la conversación y selecciona **Compactar contexto** cuando la conversación esté inactiva. Bowra resume el material anterior que corresponda para el siguiente mensaje y mantiene visible la conversación original. Una línea de actividad discreta muestra el progreso y el resultado; el control de detención existente cancela la operación. Tu borrador sin enviar permanece en el cuadro de redacción. Mientras se compacta puedes seguir escribiendo el siguiente mensaje y enviarlo cuando termine.

La compactación manual funciona incluso si **Compactación automática** del modelo está desactivada y no cambia ese ajuste. Puede consumir créditos del modelo. Si no hay nada útil que reducir, no se hace ninguna llamada de resumen. Espera a que terminen el trabajo activo o las decisiones pendientes; puede que no estén disponibles los flujos de recuperación específicos.

Si en este momento no se puede compactar el contexto, por ejemplo porque la llamada al modelo falla o la conversación es demasiado larga para el modelo, la línea de actividad indica el motivo y qué hacer. La conversación y su contexto no cambian. Si se eliminó un archivo que la conversación usó antes, Bowra compacta la conversación a partir de las preguntas y respuestas anteriores.

Si se interrumpe la conexión, Bowra comprueba la solicitud original cuando vuelves a abrir la conversación. Selecciona de nuevo **Compactar contexto** para comprobarla o reintentar explícitamente la misma solicitud guardada. Una solicitud guardada que falte o no se pueda leer no se puede reenviar automáticamente. Revisa la actividad de la operación antes de iniciar otra tarea.

## Elegir un agente, método o resultado

- Cuando estén disponibles las referencias rápidas, escribe `@` para elegir un agente para este mensaje o `/` para elegir una Skill, Resultado o herramienta. Selecciona un elemento disponible del menú para añadir su etiqueta.
- El menú de referencias se abre encima o debajo del cuadro de redacción según el espacio disponible. Desplázate por la lista para ver más coincidencias; los controles de adjuntos y envío permanecen visibles.
- Un **Resultado** describe lo que quieres recibir. Un **Plugin** agrupa herramientas y Skills para un agente y se administra con sus recursos. Seleccionar un Resultado no añade un Plugin.
- Puedes abrir la etiqueta de un recurso seleccionado para editar sus parámetros cuando estén disponibles. Tus elecciones se aplican a este mensaje; no cambian la configuración guardada del agente.

## Arrastrar archivos a la conversación

- Copia uno o varios archivos o una captura, pulsa el cuadro de mensaje y usa **⌘V** en Mac o **Ctrl+V** en Windows o Linux. Espera a que terminen las subidas y envía. Si solo aparece una ruta o enlace, usa **+** para seleccionar el archivo.

- Arrastra archivos desde tu ordenador al área de conversación (la columna con los mensajes y el cuadro de redacción) para que aparezca un marco discontinuo. Cuando indique **Suelta para añadir a este mensaje**, suelta el ratón: los archivos se añaden como adjuntos y empiezan a subirse, igual que al seleccionar **+** en la esquina inferior izquierda del cuadro.
- Si no se pueden añadir, el marco se vuelve rojo e indica el motivo, por ejemplo, porque todo lo arrastrado es vídeo, audio u otro tipo no admitido, el mensaje ya tiene demasiados adjuntos o no se pueden añadir en ese momento. Al soltar no se añade nada.
- Al arrastrar varios archivos a la vez, puedes soltarlos si se puede añadir alguno: esos se suben normalmente y cada archivo no admitido aparece como adjunto con el motivo, para que puedas eliminarlo.
- Un mensaje admite hasta 5 adjuntos. Los archivos normales pueden ocupar hasta 2 GiB en despliegues con almacenamiento de objetos o 100 MiB con almacenamiento local. Los paquetes Word y PowerPoint tienen un límite de 32 MiB y los archivos ZIP de 500 MiB. Puedes añadir hojas de cálculo, PDF, documentos, imágenes, texto y otros formatos habituales.
- Selecciona un espacio antes de añadir archivos. Espera a que terminen de subirse antes de enviar. Cambiar de espacio, conversación o cuenta detiene las subidas inacabadas; vuelve a añadir los archivos en la conversación de destino. Los archivos ya adjuntados pertenecen a su borrador original.
- También puedes soltar archivos mientras se genera una respuesta; se adjuntan a tu siguiente mensaje.
- El área de resultados y los informes no aceptan archivos arrastrados. Arrastrar dentro de un informe sigue permitiendo reordenar sus secciones.
- El contenido de ZIP cuenta para un límite independiente de 100 archivos por mensaje. Divide los archivos comprimidos más grandes o elimina uno antes de enviar. Si no se puede actualizar el progreso de indexación, el adjunto muestra un error que puedes eliminar o reintentar.
- Antes de enviar un ZIP, abre **Contenido del paquete** con la flecha hacia abajo de su adjunto. Los archivos fallidos aparecen primero y los omitidos indican el motivo; si hay más de seis archivos indexados, el resto se agrupa como «N más indexados», y los archivos aún en indexación solo se cuentan en el adjunto. En un teléfono, la lista se abre desde la parte inferior; selecciona **Listo** para cerrarla. La lista sigue disponible cuando termina la indexación.
- Si falla la subida de un adjunto, el propio adjunto solo indica **Fallido**; el motivo completo aparece bajo el cuadro de redacción, junto con **Copiar información de diagnóstico** para tu administrador.
- Cada adjunto muestra un icono lineal de su tipo y, después del nombre, la extensión y el tamaño; los nombres largos se acortan primero.
- Añadir de nuevo el mismo archivo (mismo nombre y tamaño) no crea otro adjunto: el existente se resalta brevemente y los lectores de pantalla anuncian «Este archivo ya está adjunto».

## Cambiar la anchura de la conversación y los resultados

- En un ordenador, arrastra el separador entre la conversación y los resultados.
- También puedes usar el teclado: pulsa Tab hasta enfocar el separador, usa las flechas izquierda o derecha para cambiar poco a poco la anchura, Inicio para estrechar la conversación al máximo y Fin para ampliarla al máximo. Los lectores de pantalla anuncian la proporción que ocupa la conversación.
- Haz doble clic en el separador para restaurar la anchura predeterminada.
- La anchura elegida se recuerda en este navegador y ordenador.

## Atajo para ampliar los resultados

- Pulsa ⌘⇧\ (Comando + Mayús + barra invertida) en Mac o Ctrl + Mayús + \ en Windows para ampliar los resultados a todo el espacio de trabajo. Pulsa de nuevo para restaurar. La ayuda emergente del botón de ampliación de la parte superior derecha también muestra el atajo.
- Mientras están ampliados, queda una franja estrecha a la izquierda; selecciónala para volver a la conversación. Esc no restaura la distribución; cierra menús y diálogos.
- ⌘\ o Ctrl + \ sin Mayús sigue contrayendo o expandiendo la barra lateral de navegación.
- Aquí \ es la tecla de la barra invertida en un teclado estadounidense. En otras distribuciones puede mostrar otro carácter; en los navegadores que pueden leer la distribución, la ayuda emergente muestra el carácter de tu teclado; en los demás, indica «la tecla \ de un teclado estadounidense».
- El atajo no funciona mientras hay un menú, lista, diálogo o ventana emergente abierto; ciérralo primero.
- El atajo funciona en pantallas anchas de ordenador cuando hay resultados. Safari usa ⌘⇧\ para **Mostrar todas las pestañas**; si abre esa vista, usa en su lugar el botón de ampliación.

## Identificar y descargar un archivo

Los botones de archivos de los detalles de ejecución muestran el nombre original. Lo que imprime un paso de código aparece como el botón Salida de la ejecución: selecciónalo para descargarlo y señálalo para ver el nombre del archivo. Abre un archivo para comprobar su vista previa y descargar ese mismo original. Los títulos y descripciones escritos por IA no sustituyen el nombre en esos botones, tampoco en conversaciones anteriores. Un nombre identifica el archivo guardado; no certifica su contenido.

## Contenido nuevo en Resultados

- Si permaneces en la conversación y aparece una sección de informe, tabla de datos o archivo nuevo, la franja contraída **Resultados** de la derecha en ordenadores muestra cuántos elementos son nuevos; los lectores de pantalla leen «N elementos nuevos». En teléfonos aparece un punto pequeño en **Resultados** en la parte superior, anunciado como «contenido nuevo».
- Cuando termina una respuesta y el área de resultados está cerrada, aparece una vez una nota junto a la franja en ordenadores que indica lo añadido en el turno, por ejemplo «Nuevo en este turno: 1 presentación · informe: 4 secciones cambiadas · 2 archivos de trabajo». Selecciona **Ver** para abrir los resultados. La nota desaparece después de unos segundos o al realizar otra acción.
- El contador y el punto desaparecen al abrir los resultados. Si actualizas la página antes de verlos, permanecen.

## Compartir un turno como caso de evaluación con el propietario de un agente

Cuando un agente del equipo cuyo propietario es otra persona responde a tu pregunta, el menú **⋯** de la respuesta, junto a **Copiar**, ofrece **Compartir con el propietario como caso de evaluación**. Al compartir, el propietario puede convertir ese turno —tu pregunta y la respuesta recibida— en un caso de prueba para futuras respuestas del agente. No se comparte nada más de la conversación y el propietario no puede explorar tus otras conversaciones.

- El propietario ve tu nombre y el comienzo de tu pregunta en su lista. Solo lee la respuesta cuando prepara un caso a partir de ella.
- Para retirar el acceso, abre el mismo menú y selecciona **Dejar de compartir con el propietario**. El turno desaparece de su lista. Un caso que ya haya preparado es su propia copia y permanece en su conjunto de evaluación; pídele directamente que lo elimine si así lo deseas.
- La compartición también termina automáticamente si eliminas la conversación o abandonas su espacio.
- El menú solo aparece para agentes del equipo que no son tuyos. Las respuestas de agentes integrados o de tus propios agentes no lo tienen; tus conversaciones ya están disponibles para ti.

## Marcar como mala la respuesta de un agente del equipo

Las respuestas de agentes del equipo tienen un botón de pulgar hacia abajo junto a **Copiar**. Úsalo cuando una respuesta sea incorrecta o poco útil:

1. Selecciona el pulgar hacia abajo. Se abre un diálogo pequeño. Todo su contenido es opcional; enviarlo vacío también registra la valoración.
2. Marca los motivos aplicables: **Los hechos o números son incorrectos**, **No respondió a mi pregunta**, **Omitió algo importante**, **Demasiado breve**, **Demasiado extensa**, **Difícil de leer o mal formateada** u **Otro**. Añade un comentario de hasta 500 caracteres sobre lo que esperabas.
3. Si el propietario del agente es otra persona, el diálogo también muestra **Permitir que el propietario del agente use este turno como caso de evaluación (verá la pregunta, la respuesta y tus comentarios)**, con su nombre. Está desmarcado salvo que ya hayas compartido el turno. Márcalo solo si quieres que el propietario lo vea: es el mismo consentimiento que **Compartir con el propietario como caso de evaluación** del menú **⋯**, y el propietario también ve tus motivos y comentario. Desmarcarlo en un turno compartido detiene la compartición.
4. Selecciona **Enviar**. El botón permanece resaltado y un mensaje lo confirma, con **Deshacer**. Deshacer retira la valoración y cualquier compartición que acabes de añadir.

- Para retirar la valoración más tarde, selecciona otra vez el botón resaltado. Esto también deja de compartir el turno con el propietario; puedes volver a compartirlo desde el menú **⋯**.
- Sin marcar la casilla, tu valoración es privada: el propietario del agente no puede verla.
- Las respuestas de agentes integrados no tienen pulgar hacia abajo.

## Por qué no está disponible Enviar

- Cuando aún no puedes enviar, una línea de texto pequeño bajo el cuadro de redacción explica el motivo, por ejemplo **Podrás enviar cuando terminen de subirse los adjuntos**. Puedes enviar en cuanto desaparezca el motivo.
- Los lectores de pantalla también leen el motivo en el botón Enviar.
- Solo se muestra un aviso a la vez bajo el cuadro: primero los errores, como un envío fallido; después los conflictos que impiden enviar; y por último las indicaciones generales. Los demás esperan detrás de **N avisos más**, que los enumera con su solución, como **Eliminar adjuntos** o **Enviar como nueva solicitud**, **Eliminar N adjuntos adicionales** cuando hay demasiados, **Conectar** (abre Mis conexiones) si Google Drive no está conectado y **Reintentar guardado** cuando aún no se pudo guardar el borrador. Al resolver uno aparece el siguiente.
- Después de **Revisar en el chat** desde Canvas, una barra sobre el texto muestra **Revisando** con el nombre y número del archivo del borrador (por ejemplo, **Revisando Q2 Review.pptx borrador 2**); selecciona el nombre para abrirlo en Canvas o × para dejar de revisarlo y hacer una pregunta normal.
- Abrir o cerrar Canvas puede pausar brevemente la entrada mientras termina de guardarse su borrador. Si la recuperación sigue en pausa, mantén la página abierta y selecciona **Reintentar recuperación del borrador** cuando vuelva a estar disponible el almacenamiento local. Esto conserva la última edición, los adjuntos completados y las referencias seleccionadas; reintentar la recuperación no envía el mensaje. Una edición sin guardar puede perderse si cierras o recargas la página antes de recuperar el almacenamiento.
- Un adjunto rechazado antes de que empiece la tarea permanece en el cuadro para que puedas eliminarlo o volver a subirlo. Mantén seleccionados el agente y los métodos originales al corregirlo. Un intento rechazado de herramienta puede aparecer como fallido aunque un intento corregido posterior complete la tarea.

Si otra ventana cambia el borrador mientras se sube un archivo, la subida aún puede terminar. Revisa y resuelve el conflicto del borrador antes de enviar. Conservar tu borrador local preserva sus adjuntos completados; elegir el otro sustituye tu entrada y adjuntos locales.

El borrador de entrada contiene tu mensaje, adjuntos y referencias seleccionadas. **Borrador guardado** en el editor de agentes se refiere a la configuración de ese agente, no al mensaje que preparas. Las actualizaciones de disponibilidad en segundo plano no fusionan por ti el borrador de otra ventana; revisa cualquier conflicto antes de enviar.

## Esperar una pregunta o el resultado de un documento

Si una pregunta aún no está lista para continuar, conserva tu respuesta y vuelve a probar su control original en unos momentos. El aviso de espera no significa que se haya guardado tu respuesta. Si la planificación del documento termina sin un resultado completo, consulta el motivo conocido y el estado de uso en el editor. Una tarea detenida puede no tener ninguna pregunta abierta. No se ha publicado ningún archivo; editar y enviar una solicitud nueva es una acción independiente.

Responde a la pregunta de una tarea en su tarjeta original. Cuando la tarea puede conservar trabajo completado de subtareas, tu respuesta continúa la misma tarea sin volver a ejecutar ese trabajo guardado. Si los archivos originales o el acceso ya no están disponibles, se puede rechazar la continuación; comprueba el mensaje antes de iniciar otra solicitud. Los clics repetidos no sustituyen una respuesta que ya se guardó.

En tareas que conservan trabajo completado de subtareas, si tu respuesta se guardó pero no se puede continuar con seguridad, al volver a abrir la conversación se sigue mostrando esa limitación. Revisa el trabajo ya completado y restablece el acceso a los archivos necesarios cuando sea posible. Inicia una solicitud nueva solo después de comprobar el resultado original; actualizar no repite la tarea ni sustituye tu respuesta guardada.

Para obtener ayuda sobre cómo actualizar un PowerPoint existente y comprobar el resultado, consulta [Completar o actualizar una plantilla de PowerPoint](powerpoint-templates.en-US.md).

## Borradores de reescritura de informes y reintentos

- Si pides a la IA que reescriba una sección o texto seleccionado al editar un informe y cierras el cuadro de instrucciones a mitad (con ×, haciendo clic fuera o con Esc), la instrucción permanece la próxima vez que lo abras en la misma sección. Las instrucciones se conservan por separado para cada sección de cada informe y se borran una vez enviadas. No se conservan después de actualizar la página.
- Si falla una reescritura, la barra del mensaje ofrece **Reintentar**, que vuelve a escribir el mismo texto con la misma instrucción. Si el texto cambió mientras tanto, la barra simplemente se cierra; vuelve a seleccionar el texto que quieras reescribir.

## Uso del teclado en informes

- Al editar un informe, selecciona texto y pulsa ⌥⏎ (Opción + Retorno en Mac, Alt + Intro en Windows) para mover el foco a la barra de formato situada encima. Usa las flechas izquierda y derecha para moverte entre botones y Intro o Espacio para usarlos. Pulsa Esc para volver al texto; la selección permanece. No funciona mientras un método de entrada sigue componiendo texto.
- Con el menú de sección abierto, usa las flechas arriba y abajo para elegir, Intro para ejecutar y Esc para cerrar. También puedes enfocar elementos no disponibles; los lectores de pantalla explican por qué no están disponibles.
- Con el foco en un marcador de cita, pulsa Intro para abrir la fuente. Con el foco en la tarjeta de la fuente, pulsa Esc para cerrarla y volver al marcador. La línea de fuente bajo un gráfico también se abre con Intro o Espacio y se cierra con Esc.

## Cuando un turno no puede terminar

Cuando hay detalles registrados del servicio de modelo, la tarjeta muestra el estado HTTP y una explicación filtrada del proveedor. Si el resultado de la llamada no está confirmado, usa **Copiar diagnóstico** y pide al administrador del equipo que compruebe el resultado antes de volver a enviar la tarea. Una respuesta sin confirmar no demuestra que los pasos anteriores fallaran o no se ejecutaran.

La tarjeta de fallo explica el motivo registrado, como un tiempo de espera del modelo, demasiadas solicitudes, una respuesta interrumpida o un límite de ejecución. Sigue la acción indicada. Los fallos de autenticación del modelo requieren que un administrador compruebe el acceso; incluye el diagnóstico copiado. Los fallos de créditos indican si necesita atención tu cuota o la del equipo.

Si la tarjeta indica que un error del sistema interrumpió el turno, usa **Reintentar**. Si vuelve a ocurrir, expande **Detalles técnicos**, copia la información de diagnóstico y envíala al administrador del equipo para que localice el turno fallido.

Si el asistente escribe una solicitud de herramienta como texto normal, Bowra puede pedirle que corrija la respuesta dentro de los límites existentes de la tarea. El texto por sí solo no ejecuta la operación. Si falla la corrección, sigue la tarjeta de fallo y comprueba los pasos completados antes de reintentar.

Que un paso termine no significa que toda la solicitud haya terminado. Revisa el trabajo ya visible antes de volver a enviar. Si la tarea no puede continuar y eliges **Editar y enviar**, el envío inicia una solicitud nueva; no reanuda la tarea original. Si no se registró la fase del fallo, la tarjeta lo indica.

Si un paso no tiene un error concreto y seguro que mostrar, indica que falló. Revisa la información visible; si hay detalles técnicos, puedes copiar el diagnóstico registrado. La tarjeta de fallo distingue una interrupción del servicio de un resultado que no pudo guardarse por completo. Una fase de modelo solo aparece si se registró. Comparte el diagnóstico copiado con tu administrador si el problema se repite.

Las correcciones que hace el asistente al formato de su propio resultado no añaden filas de error independientes. Si sigue faltando un resultado obligatorio, la tarea permanece parcial aunque sus consultas o cálculos hayan terminado correctamente. La respuesta debe identificar el resultado que falta y cualquier información necesaria para terminarlo. Una entrada rechazada que no sea una consulta indica que no se ejecutó ninguna consulta de datos; por sí sola no requiere una acción del administrador.
