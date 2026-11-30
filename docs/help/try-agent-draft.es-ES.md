# Probar el borrador de un Agent en una conversación

La disponibilidad depende de esta instalación. Si no aparece la entrada, pregunte al administrador si está habilitada.

Como propietario de un Agent puede conversar con su borrador guardado antes de publicarlo, tal como lo usarían los miembros: hacer preguntas de seguimiento, dejar que ejecute Tools y revisar sus gráficos y archivos. Los miembros siguen usando la versión publicada; solo usted ve la prueba.

## Iniciar una prueba

1. Abra el Agent de su propiedad y haga los cambios en **Configurar**.
2. Elija **Probar el borrador** en la barra de publicación o **Nueva prueba** en **Pruebas** dentro de **Casos de prueba**. Mientras una versión enviada espera revisión, el botón dice **Probar la versión en revisión**.
3. Se abre una conversación nueva con el Agent fijado y el cuadro vacío: se descarta cualquier mensaje sin enviar que hubiera quedado en una conversación nueva anterior. La banda y el cuadro identifican si prueba el borrador o la versión en revisión. En una pantalla ancha, el editor se abre junto a la conversación; en una estrecha, elija **Editar el borrador** para abrirlo a pantalla completa. En lugar de las sugerencias de inicio se ofrecen hasta dos preguntas de sus casos; al elegir una se rellena el cuadro sin enviarla.

Antes de comenzar se guardan las ediciones pendientes. Si solo cambiaron las **Instrucciones**, se guardan sin preguntar. Si también cambiaron otros campos, la página los nombra y pregunta: **Guardar y probar** los guarda en el borrador (después no se pueden descartar y la versión publicada no cambia), mientras que **Usar solo el borrador guardado** prueba lo que guardó anteriormente.

Si todavía no se puede probar, la página identifica la comprobación fallida, por ejemplo la de seguridad, y un botón lleva al campo que debe corregir. Si una edición pendiente no se puede guardar, por ejemplo porque se eligieron miembros concretos pero no se seleccionó ninguno, no se ofrece guardarla: la página indica el problema y enlaza a la sección que lo corrige. Si el borrador guardado coincide con la versión publicada, no hay nada que probar: la página lo indica y no se envía el mensaje de prueba.

## Conversar con el borrador

- Una banda violeta arriba indica que es una prueba: solo usted puede verla, las Tools se ejecutan realmente y los créditos se cobran como en cualquier conversación.
- Cada respuesta indica qué borrador usó y cuándo se tomó para la prueba, por ejemplo **Borrador al 14:32**. Si guarda el borrador entre dos preguntas, una línea indica que las respuestas siguientes usan el nuevo.
- Al enviar, primero se guarda el editor con la misma regla, por lo que el mensaje siguiente usa siempre el borrador guardado más reciente. Una línea encima del cuadro avisa cuándo sucederá. Si una edición aún no se puede guardar, la línea indica el problema y no se envía el mensaje hasta corregirlo. Si hay una prueba del cambio en curso, la conversación sigue usando el borrador probado y lo indica.
- Bajo cada respuesta, **Guardar como caso** añade la pregunta a los **Casos de prueba** del Agent; siga **Escribir sus puntos** para terminarla allí. Donde esté disponible, **Hacer la misma pregunta a vN** abre una conversación ordinaria con la versión publicada y la pregunta rellenada.

## Qué se ejecuta realmente

Una prueba no es un entorno aislado. Las consultas, búsquedas web, código y Tools que escriben en otros sistemas se ejecutan realmente. Las acciones que necesitan su confirmación siguen solicitándola como en cualquier conversación, con un recordatorio de que confirmar las ejecuta de verdad.

## Qué no está disponible en una prueba

El modo de plan, las referencias a herramientas e instrucciones MCP, los métodos opcionales de solo lectura, añadir instrucciones a una respuesta en curso, delegar a otra copia del mismo Agent y las herramientas de documentos con plantilla no están disponibles; la página explica por qué. Las respuestas de prueba no se pueden valorar ni compartir, los archivos creados en una prueba no se pueden compartir mediante enlace y una conversación de prueba no puede convertirse en tarea programada.

## Volver a encontrar una prueba

Las conversaciones de prueba no aparecen en la barra lateral. Abra **Casos de prueba** en la página del Agent: **Pruebas** enumera las diez más recientes con la primera pregunta, la hora del último mensaje, el número de turnos y cuántos borradores se usaron. **Volver al Agent** solo sale de la conversación; puede volver a abrirla desde **Pruebas**.

Una prueba termina cuando se publica su borrador, inmediatamente si lo publica desde el editor junto al chat. La conversación sigue disponible para lectura. **Empezar a usar vN** abre una conversación ordinaria con la versión publicada; donde no esté disponible, mencione al Agent con @ en una conversación nueva. Para probar cambios posteriores, inicie una prueba nueva.

La prueba tampoco puede continuar si su borrador se retiró o sustituyó y el borrador guardado coincide ahora con la versión publicada. Al reabrirla se explica: cambie el borrador en **Configurar** y comience una nueva prueba desde la página del Agent.
