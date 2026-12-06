# Mejorar un agente con Coach

Si un agente tuyo comete repetidamente un error, cuéntaselo a Coach con tus propias palabras. Coach lo convierte en un criterio de evaluación, comprueba contigo unas cuantas respuestas reales para ver si juzga el criterio como tú, modifica el borrador del agente e informa de si el cambio ayudó. No tienes que redactar el criterio; solo indicar si Coach juzgó correctamente cada respuesta.

## Empezar

1. Abre una conversación con **@Coach** o elige **Usar esto para mejorar el agente** en una valoración negativa de un miembro de la lista **Pendientes** del agente.
2. Explica el problema, por ejemplo: «Nunca dice a qué periodo corresponden las cifras». Coach lo formula de nuevo como un criterio y muestra una tarjeta de comprobación.

Si un miembro dio una valoración negativa sin comentario, Coach pregunta primero qué problema tiene esa respuesta. Si el agente aún no tiene respuestas, Coach prepara el criterio a partir de la descripción del agente; confírmalo como de costumbre. Un criterio que nombra una herramienta cuenta en cuanto lo confirmas; uno de juicio o datos redactado así sigue siendo informativo hasta comprobarlo con respuestas reales.

## Revisar sugerencias sin elegir cada elemento

Los cambios de Coach en un agente existente ya están en su borrador. Revísalos en **Configurar** y usa los controles de deshacer existentes si es necesario; no hace falta una segunda aceptación. En el chat, una fila **Escrito en el borrador** bajo la respuesta de Coach indica el agente y los campos modificados, con **Ver en Canvas** y **Probar y publicar en la página de administración**.

Para una propuesta pendiente en **Configurar**, revisa su propósito y los campos afectados y selecciona **Guardar estos cambios en el borrador**. Expande **Revisar o ajustar cambios** solo si quieres inspeccionar las diferencias o aceptar parte de la propuesta.

Las pruebas sugeridas muestran sus preguntas y criterios de respuesta disponibles. Selecciona **Añadir estas pruebas** para añadir el conjunto pendiente o expande **Revisar o ajustar pruebas** para editar o seleccionar elementos individuales: un encabezado nombra **Tarea del caso** y **Resultados esperados y puntuación (JSON)**, y cada sugerencia es una fila con la tarea a la izquierda y las expectativas a la derecha. Añadir pruebas guarda la cobertura; no las ejecuta ni publica el agente. Si el conjunto cambió, Coach debe reconsiderar las sugerencias frente al conjunto actual.

También puedes pedir a Coach que revise una prueba guardada. La propuesta la identifica como un cambio en una prueba existente. Selecciona **Actualizar estas pruebas**, o **Guardar estos cambios de pruebas** si el conjunto también añade pruebas. Expande **Revisar o ajustar pruebas** para comparar el contenido original y el propuesto. Al aceptarla se conserva la misma prueba y su historial; no se ejecuta. Elimina pruebas en **Evaluar**.

Mientras se cargan los conjuntos de evaluación, no se pueden guardar temporalmente las sugerencias. Si no se pueden cargar, selecciona **Reintentar**; tus cambios sugeridos y ediciones se conservan. Un fallo de lectura no significa que el conjunto haya cambiado. Si ya no tienes acceso, pide al propietario del agente que lo compruebe y vuelve a cargar la página.

Las sugerencias de pruebas nuevas también tienen un comprobante breve en el chat. **Revisar sugerencias** abre su área pendiente original en **Configurar**. Las sugerencias aceptadas o descartadas indican la decisión y enlazan a **Ver pruebas actuales** en **Evaluar**. Abrir el comprobante o su enlace no acepta sugerencias ni inicia una ejecución. La sugerencia original y las pruebas guardadas actualmente pueden diferir.

En la vista de resultados, expande **Ver cambios guardados** para leer las preguntas originales y los extractos disponibles de los criterios de respuesta, incluso después de aceptar o descartar. Se identifican los detalles que faltan, se han acortado u omitido. El extracto permanece separado de las pruebas actuales y no añade otro paso de revisión.

## Volver a abrir una operación reciente

En la misma conversación, pide a **@Coach** que abra una operación reciente, por ejemplo: «Abre el cambio de pruebas que acabo de aceptar». Coach solicita la vista original del resultado guardado. Un resultado que llega mientras editas o después de seleccionar otro objeto permanece disponible sin sustituir tu trabajo. Abrirlo no guarda otro cambio, ejecuta pruebas ni publica el agente.

Si varias operaciones coinciden, Coach puede preguntar a cuál te refieres. Es posible que no se puedan recuperar registros antiguos o no disponibles desde la conversación; usa la página del agente y su historial registrado para revisar lo que esté disponible. Siguen aplicándose los permisos de acceso actuales.

Leer o guardar el contenido de una prueba no la ejecuta. Un resultado que indica que esa acción no inició ninguna prueba no significa que el conjunto nunca se haya ejecutado; pregunta a Coach por los resultados registrados o consulta **Evaluar** cuando necesites el historial.

Las ejecuciones anteriores conservan las preguntas y criterios que usaron. Si cambiaron, un resultado anterior no verifica el contenido nuevo. Guardar de nuevo contenido idéntico aún puede tener evidencia histórica útil, pero no significa que se ejecutara otra prueba. Una lectura parcial del historial no permite afirmar que no exista una ejecución coincidente ni cómo se calificaron todas las respuestas históricas.

## Administrar tus casos de prueba

Los resultados del conjunto cuentan las ejecuciones iniciadas desde **Ejecutar este conjunto** o **Guardar y ejecutar**. Los resultados de **Probar este cambio** comparan versiones y permanecen en **Publicar**. Las respuestas anteriores conservan sus preguntas y expectativas registradas incluso después de editar el conjunto.

En **Evaluar**, selecciona **Editar pregunta** junto a un caso guardado para editarlo. **Guardar y ejecutar** guarda los casos actuales y ejecuta esa versión guardada; **Guardar pruebas** guarda sin iniciar una ejecución. Si falla el guardado, no comienza ninguna ejecución. Si no se puede confirmar la ejecución después de guardar, vuelve a ejecutar para recuperar la misma solicitud. Si cambió la versión del agente, revisa el destino actualizado antes de volver a empezar.

La etiqueta **Ejecución superada** confirma las comprobaciones de ejecución. Lee los **Criterios de respuesta** por separado: las calificaciones ausentes o parciales se indican explícitamente y los juicios del modelo son orientativos. Selecciona **Ver respuestas y criterios** y expande un caso para leer la pregunta, respuesta y expectativas registradas, también en los casos superados. Un desacuerdo de calibración se refiere a la comprobación de la calificación; no demuestra que el agente respondiera mal.

Las respuestas breves también pueden recibir una calificación; no necesitas añadir explicaciones solo para alargarlas. Los resultados anteriores conservan sus calificaciones registradas; vuelve a ejecutar la prueba para obtener una evaluación nueva.

Las repeticiones automáticas están contraídas debajo de los resultados. Expándelas cuando sea necesario; **Comprobar la referencia con Coach** usa la conversación existente de comprobación de respuestas. No es un requisito de revisión diaria.

En **Evaluar**, puedes eliminar cualquier caso, incluso el último, y después seleccionar **Guardar pruebas**. Guardar sin casos elimina tu conjunto personalizado de las pruebas futuras; los resultados anteriores permanecen en el historial. Puedes volver a añadir casos en cualquier momento. Un conjunto eliminado no se puede ejecutar por sí solo. **Probar este cambio** sigue ejecutando la comprobación básica de seguridad.

No tener casos personalizados no impide publicar ni requiere una justificación de aceptación. La página y la revisión de agentes compartidos indican que no se ha evaluado la calidad de las respuestas. Las demás comprobaciones de seguridad, los fallos de prueba reales y la revisión del agente compartido siguen aplicándose.

### Casos de prueba en la nueva página del Agent

En la nueva página, la pestaña **Evaluar** se llama **Casos de prueba** y el único botón de prueba es **Probar este cambio** en la barra de publicación:

- **Última prueba** muestra cuándo se ejecutó, qué borrador y versión publicada comparó, cuántos casos mejoraron, quedaron igual o empeoraron y si se superó la comprobación básica de seguridad. Si el borrador cambió después, indica que aún no se ha probado. **Ver todos los resultados** abre los detalles en **Versiones**; tras publicar, señala la versión publicada y el historial.
- Una explicación resume cómo se usan los casos. La comprobación básica de seguridad siempre se ejecuta y no necesita mantenimiento.
- **Sugerencias para adoptar** reúne casos de Coach, la IA o conversaciones; adoptarlos los añade a la batería. Antes de hacerlo, guarde o descarte los cambios pendientes en la batería.
- **Añadir un caso** permite escribirlo, crearlo desde conversaciones o sugerirlo automáticamente. El menú **⋯** permite probar solo la versión publicada, ver sus últimos resultados, ejecutar solo la comprobación básica, repetir tras cambios importantes o actualizar los valores predeterminados. Si el Agent no tiene borrador, el pie también permite probar la versión publicada cuando se hayan guardado los casos.

Los cambios de casos se guardan en la propia batería. Con cambios pendientes, el pie indica cuántos hay y ofrece **Descartar cambios** y **Guardar casos**. **Probar este cambio** pregunta primero si desea **Guardar y probar** o **Probar solo con los casos guardados**; los cambios sin guardar no participan. Al salir con cambios pendientes se pide confirmación.

## Comprobar los veredictos de Coach

La tarjeta de comprobación enumera unas cuantas respuestas. Cada fila muestra la pregunta, una parte de la respuesta con la frase en la que se basó Coach resaltada y su conclusión.

- Deja la fila sin cambiar si Coach acertó.
- Selecciona **Incorrecto** si su veredicto es erróneo o **No estoy seguro** si no puedes determinarlo.
- Después selecciona **El resto son correctos**. Si todos los veredictos son correctos, solo tienes que pulsar esa opción.

Una fila de cada tarjeta es una respuesta que Coach editó para quitar lo que exige el criterio; está marcada **Editada por Coach**. Júzgala como las demás.

Qué ocurre después:

- **Todos correctos:** se confirma el criterio y se añade al conjunto de evaluación del agente; después Coach empieza a cambiar el borrador.
- **Una marcada como Incorrecto:** Coach propone una redacción más clara y pregunta por algunas respuestas más. La nueva tarjeta muestra la redacción anterior y la nueva; selecciona **Conservar la original y comprobar 2 más** para mantener la tuya.
- **No estoy seguro:** Coach sustituye esa respuesta por otra. Después de tres, pide que expreses el criterio de otra manera.
- Coach puede volver a preguntar por una fila por separado; elige tu respuesta en esa fila y selecciona **Guardar**.

Al enviar una tarjeta, se envía a Coach un mensaje breve con **@Coach** que indica la decisión, para que continúe en la misma conversación. La tarjeta contraída indica entonces el estado del criterio y el siguiente paso, por ejemplo **Criterio confirmado. Siguiente paso: Coach sugiere casos de prueba**. Si estabas escribiendo tu propio mensaje, el borrador se conserva y la tarjeta ofrece **Enviar a Coach** cuando estés listo. En un turno posterior también puedes escribir a **@Coach**; retomará la comprobación abierta.

Para cambiar tú mismo la redacción, selecciona **Reformular el criterio** en la tarjeta. La tarjeta vuelve a empezar; no se escribe nada en el conjunto hasta confirmar el criterio. Si indica que está desactualizada, el criterio cambió en otro lugar: selecciona **Comprobar de nuevo**.

Solo el propietario del agente puede responder a una tarjeta de comprobación. Cualquier otra persona que abra la conversación ve una línea que lo indica.

## Leer el resultado

Después de que Coach cambie el borrador y se ejecute una comprobación, muestra una tarjeta de resultados:

- **Lo que planteaste:** cuántos casos con tu criterio lo cumplieron antes y después del cambio.
- **Preguntas que Coach no ha visto:** los casos reservados descritos más abajo, antes y después.
- **Han empeorado:** otros casos que antes se superaban y ahora fallan. Selecciona **Corregir el que ha empeorado** para pedir a Coach que lo corrija.
- Dos respuestas nuevas para leer.

Con menos de tres casos, la tarjeta muestra recuentos en vez de porcentajes. Si el modelo de evaluación del equipo cambió durante la comprobación, indica que el resultado no cuenta; selecciona **Volver a ejecutar con el modelo actual** y deja que Coach haga una nueva comprobación.

## Casos reservados

Cuando Coach añade casos para un criterio, uno queda reservado. Coach no puede ver la pregunta ni las respuestas de ese caso; solo sabe si se superó. Si un cambio también supera el caso reservado, el agente ha mejorado realmente y no solo en las preguntas que Coach vio.

En la pestaña **Evaluar** del agente, una línea sobre los casos dice «Coach no puede ver los casos marcados como “Reservado”, así que comprueban si un cambio realmente ayudó». El signo de interrogación de al lado abre los detalles, y cada caso solo tiene su interruptor **Reservado**. Puedes:

- Activarlo para otro caso del mismo criterio; la marca de reserva se mueve allí.
- Desactivarlo. Si es el único caso reservado del criterio, se pide confirmación y los informes posteriores de Coach indican que el cambio no pudo comprobarse de forma independiente para ese criterio.

Solo tú, como propietario, puedes cambiar los casos reservados; Coach no puede. Los cambios se aplican al guardar el conjunto. Las comprobaciones de publicación ejecutan siempre todos los casos, reservados o no.

Las pruebas usan siempre la última versión guardada de cada conjunto activo: cuando guardas un conjunto, confirmas un criterio o aceptas casos sugeridos, la siguiente prueba los incluye. Si se guardan casos después de terminar una prueba, su resultado se marca como desactualizado; selecciona **Probar de nuevo** para incluirlos. Los resultados anteriores permanecen en el historial. Cuando un agente compartido ya está enviado a revisión, el revisor lo aprueba con los casos con los que se envió; los casos guardados durante la revisión se comprueban desde la siguiente prueba. Para comprobarlos antes, retira el envío y vuelve a probar.

## Probar un cambio

En **Evaluar** o **Publicar**, selecciona **Probar este cambio**. Es un solo paso: el último borrador guardado ejecuta los mismos casos que la versión publicada. Si en Configurar quedan ediciones sin guardar, la página indica que no se incluirán. Puedes salir de la página mientras se ejecuta; recibirás una notificación cuando el resultado esté listo y puedes seleccionar **Detener prueba** si es necesario.

- **Prueba superada:** selecciona **Publicar como v2** (agentes compartidos: **Enviar a revisión como v2**). El diálogo acepta una nota de publicación opcional, visible en el historial y para los revisores de agentes compartidos.
- **Casos que han empeorado:** el resultado enumera los casos y criterios incumplidos. Selecciona **Pedir a Coach que lo corrija** o cambia el borrador en Configurar y vuelve a probar.
- **Falló un caso obligatorio:** nada empeoró, pero un caso obligatorio falla con este cambio (a menudo también falla en la versión publicada). La página lo indica; selecciona **Ver los casos fallidos** para consultar las respuestas y criterios incumplidos, corrige el borrador y vuelve a probar.
- **No se pudo ejecutar:** la página indica la causa y solución, por ejemplo, un modelo de evaluación no disponible o una prueba que superó su tiempo límite. Corrígelo y selecciona **Probar de nuevo**. Si se agotó el tiempo, se enumeran los casos afectados para que puedas dividirlos en tareas menores; una ejecución agotada solo se descarta a sí misma y las demás ejecuciones terminadas de ese caso siguen contando. Si una herramienta requerida aún no puede ejecutarse durante la evaluación, se indican la herramienta y los casos. Repetir la prueba no lo cambia, por lo que puedes convertir el criterio en uno de juicio por ahora. Las consultas de datos (como **Consultar datos**) tampoco se pueden ejecutar aún durante la evaluación: cuando una respuesta depende de una, la página indica que el caso no puede evaluarse y nombra la herramienta y los casos. Un caso así no cuenta como fallido, mejorado, sin cambios ni empeorado, y repetirlo no cambia la situación.
- **Casos con datos reales de Datarc:** salvo que el despliegue haya desactivado las lecturas reales durante la evaluación, las consultas (**Consultar datos**, **Ver campos de datos**, **Aclarar término de datos**) leen los datos reales de Datarc del equipo de forma predeterminada, en vez de omitirse, y los casos obtienen un resultado normal. Usan el acceso Datarc del propietario del agente y solo leen: las filas permanecen dentro de la ejecución y no se guarda ninguna entrada de datos ni archivo. Solo el propietario puede iniciar esta prueba; si la inicia otra persona, los casos de datos se detienen y piden que la inicie el propietario. La tarjeta indica una vez qué acceso se usó, ya que distintos miembros pueden ver datos diferentes. Como los datos son reales, no se compara un caso cuyos datos cambiaron entre ambas versiones durante la prueba: aparece **Los datos cambiaron durante la prueba** y puedes seleccionar **Probar de nuevo**. Cuando el problema es Datarc, se indica la causa y solución: el equipo no tiene conexión o se rechazó su clave (los administradores ven **Abrir la fuente de datos del equipo**, que abre la **Fuente de datos del equipo** en **Centro de capacidades → Conexiones → Conexiones del equipo**), tu correo no está verificado, no hay espacio de trabajo seleccionado, tu cuenta no pertenece a él, tu cuenta Datarc no puede leer los datos necesarios o Datarc no estaba disponible, estaba ocupado o tardó demasiado. **Probar de nuevo** solo se ofrece para las tres últimas situaciones. Un caso que agota su tiempo lo indica; amplía su límite o divídelo. La vista de respuestas también muestra las llamadas Datarc de cada ejecución y cuántas filas leyó.
- **Casos detenidos antes del resultado:** cada motivo identifica los casos y qué hacer. Puede fallar o no estar configurado el modelo de evaluación; el modelo del agente puede recibir demasiadas solicitudes, agotar el tiempo, no estar disponible o rechazar credenciales o solicitud; puede fallar una herramienta (se indica cuál); puede detenerse una ejecución (por ejemplo, por un reinicio); o puede ocurrir un error de plataforma con una referencia de diagnóstico para el administrador. Si falta el modelo o se rechazan credenciales, repetir da el mismo resultado: los administradores ven **Abrir ajustes de modelos**, los demás deben contactar con uno y **Probar de nuevo cuando se corrija** permanece disponible.
- **La evaluación no puede usar un modelo:** si falta el modelo principal del agente o el de evaluación del equipo, se rechaza la prueba antes de ejecutar nada y se indica cuál falta. Configúralo en **Configuración del equipo › Modelos › Asignaciones de modelos** y vuelve a probar.
- **Publicación rechazada:** si algo cambió después de la prueba (el borrador, la versión publicada o la propia prueba), o si un agente compartido aún necesita tu nota sobre un riesgo, el diálogo indica qué ocurrió y qué hacer.
- **Ver las respuestas de un caso:** cada respuesta se presenta como en el chat, con encabezados y tablas. Una ejecución fallida enumera todos los criterios incumplidos y el motivo, por ejemplo «No llamó a Ejecutar código», y cualquier otra comprobación fallida.
- **Resultado desactualizado:** el borrador o la versión publicada cambió después de la prueba. Selecciona **Probar de nuevo**.
- **Solo comprobación básica de seguridad:** sin casos propios, una prueba solo confirma que el agente respeta los límites. Selecciona **Añadir casos** para añadir preguntas importantes; la tarjeta se actualiza en cuanto los guardas. Aun sin casos puedes seleccionar **Probar este cambio**.

Una comprobación iniciada por Coach después de editar muestra el mismo estado **Probando**, marcado como **Iniciada después de la edición de Coach**.

### Publicar un agente que solo usas tú

Para un agente que solo tú puedes usar, la prueba informa de cómo fue el cambio, pero nunca impide publicarlo. **Publicar como v2** aparece junto al resultado tanto si la prueba se superó, no tiene veredicto, no pudo ejecutarse o no se ha ejecutado; no se requiere una justificación escrita. El diálogo resume en una línea lo que mostró, por ejemplo «La prueba no tiene veredicto: 1 caso dio resultados inconsistentes» o «Este cambio aún no se ha probado». La nota de publicación sigue siendo opcional.

- Cuando un caso obligatorio empeoró o falló la comprobación del contrato de ejecución segura, el diálogo lo indica claramente y el botón dice **Publicar como v2 de todos modos**.
- Mientras se ejecuta una prueba, detenla o espera al resultado antes de publicar.
- El historial muestra lo que indicaba la prueba al publicar, por ejemplo **Publicado cuando la prueba no tenía veredicto**.
- Los agentes compartidos con otras personas mantienen la revisión: una prueba sin veredicto debe repetirse antes de enviarla.

**Resultados inconsistentes.** Cada caso se ejecuta varias veces en ambas versiones, normalmente 3. La mayoría decide el resultado: si se superan 2 de 3 ejecuciones, el caso se supera; si solo se supera 1, falla. En **Detalles de comparación** puedes ver cómo fueron, por ejemplo «Este cambio superó 2 de 3 ejecuciones y falló 1; v1 superó las 3». Un caso es inestable solo cuando no hay mayoría, por ejemplo, 1 superada, 1 fallida y 1 con tiempo agotado. Entonces la prueba no tiene veredicto, aunque sea el único caso así, y el resultado identifica el caso y sus ejecuciones en ambas versiones. Los **Casos críticos** de ejecución segura son más estrictos: deben superar todas las ejecuciones, por lo que cualquier desacuerdo deja la prueba sin veredicto. Selecciona **Ver respuestas** para compararlas. Repetir suele resolverlo; si un caso sigue dando resultados dispares, haz sus criterios más específicos.

## Origen de los criterios y consejos de Coach

En **Evaluar**, un criterio confirmado con Coach muestra las palabras de las que procede y cuántas respuestas comprobaste, con **Ver** para los detalles. Uno que procede de una valoración negativa de un miembro muestra **De comentarios de un miembro**; su comentario no se muestra allí.

Al añadir o cambiar un criterio, Coach lo lee y solo si hay un problema añade una línea debajo: es demasiado impreciso para evaluarlo, reúne dos cosas, copia una cifra de una respuesta o coincide con otro criterio o lo contradice. Selecciona **Usar esta redacción** para aceptar la sugerencia, **Dividir en dos** para sustituir un criterio doble por dos, o **Conservar como está**; Coach no volverá a mencionarlo para esa redacción. El conjunto también puede mostrar **Coach revisó este conjunto**, con cobertura ausente y casos que preguntan lo mismo; **Ver lado a lado** muestra ambos casos para que conserves los dos o elimines uno, lo que se aplica al guardar.

El menú **⋯** de un criterio ofrece **Comprobar con respuestas**, que pide a Coach comprobarlo contigo sobre respuestas reales, y, para uno guardado, **Ver calibración**, que enumera los ejemplos usados, cómo debían calificarse, cómo se calificaron y el modelo de evaluación utilizado. Todo ello son consejos: nunca impiden guardar ni publicar y no aparece nada si Coach no está disponible.
