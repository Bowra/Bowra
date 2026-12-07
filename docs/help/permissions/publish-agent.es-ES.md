# Publicar un Agent

Use esta guía si creó un Agent y quiere que sus compañeros lo utilicen. Guardar un borrador, elegir una audiencia, superar una comprobación y publicar una versión son pasos distintos.

En la nueva página del Agent, el único botón de prueba es **Probar este cambio** en la barra de publicación; **Última prueba** en **Casos de prueba** resume el resultado. **Probar en la versión publicada vN** en el menú **⋯** solo ejecuta los casos en la versión publicada y no cuenta como prueba del cambio. Si hay cambios de casos sin guardar, primero se pregunta si desea guardarlos y probar o usar solo los casos guardados.

Algunas Tools no se ejecutan de verdad en las pruebas (por ejemplo, ejecutar código o dibujar gráficos). Cuando un Agent llama a una y responde sin su resultado, el intento se puntúa como de costumbre y el resultado de la prueba indica qué Tools no se ejecutaron; en los chats estas Tools se ejecutan de verdad, así que las respuestas pueden ser distintas. Cuando una Tool devuelve un error durante una prueba, el resultado indica la Tool y el código de error. Si la Tool funciona en los chats, puede que el problema esté en el entorno de pruebas: envíe el código de error al administrador.

## Antes de empezar

Confirme que edita un Agent de su propiedad, que sus instrucciones y dependencias están listas y que los Skills, modelos, herramientas y vías de datos necesarios están disponibles para la audiencia prevista. No afirme que un Agent puede acceder a datos solo porque su autor pueda hacerlo.

Las herramientas MCP personales pueden permanecer vinculadas al compartir el Agent. Solo están disponibles cuando usted lo ejecuta; las ejecuciones de sus compañeros no las incluyen. Compruebe que el Agent aún pueda realizar el trabajo prometido sin ellas.

No tener casos personalizados no impide la publicación ni exige un motivo de aceptación. La página y la revisión del Agent compartido indican que no se ha evaluado la calidad de las respuestas. Siguen aplicándose las demás comprobaciones de seguridad, los fallos reales de pruebas y la revisión del Agent compartido.

## Elegir la audiencia y publicar

1. Abra **Creados por mí → Gestionar configuración** para el Agent.
2. Elija la audiencia y guarde la configuración de uso compartido. Si hay herramientas personales vinculadas, la sección recuerda que sus compañeros no pueden usarlas. Compruebe que las demás herramientas disponibles les basten para sus tareas.
3. Use la acción de publicación ofrecida. Algunos flujos muestran **Ejecutar comprobaciones de seguridad**; otros muestran **Probar este cambio**, que compara en un paso el último borrador guardado con la versión publicada. Un Agent que solo usted usa se puede publicar en cualquier momento con **Publicar como v2** y una nota opcional: la prueba es informativa, por lo que un resultado fallido, inconcluso o ausente no lo impide, y el diálogo resume en una línea lo que mostró. Una vez superada la prueba, los Agents compartidos usan **Enviar a revisión (como v2)**, también con una nota opcional visible para revisores y en el historial.
4. Revise las advertencias, complete los cambios necesarios y envíe la versión.
5. Si se requiere aprobación, un propietario o administrador del equipo abre **Mis Agents → Aprobaciones pendientes** (en el grupo **Equipo**; el número de la pestaña cuenta las solicitudes en espera), elige **Iniciar revisión** en la solicitud y la aprueba o rechaza:
   - El título es «Revisión: _nombre del Agent_», con la hora de envío y la versión que publicará la aprobación.
   - En la **primera vez que se comparte** (hasta entonces solo lo usaba el propietario), una nota pide revisar el Agent completo y **Configuración completa** está abierta: la aprobación cubre todo el Agent, no solo este cambio. Nadie revisó la versión anterior, por lo que las instrucciones y las fuentes de conocimiento no indican «Igual que vN»; la página de revisión no muestra su texto ni su detalle, así que pídaselos al propietario si los necesita. Las publicaciones compartidas posteriores solo abren **Qué ha cambiado**.
   - **Qué ha cambiado** muestra la nota de envío y una línea por elemento: quién puede usarlo (por ejemplo, «Solo yo → 1 miembro», marcado como **Alcance ampliado** si crece), nombre, descripción breve, instrucciones, modelo, responsabilidad principal, lo que puede usar, fuentes de conocimiento y salida estructurada. Los elementos cambiados indican **Modificado**; el resto comparte la línea «Igual que vN». Los Plugins, Tools y Skills añadidos y retirados se enumeran por separado. La página no muestra el texto de instrucciones ni diferencias por línea.
   - **Tu decisión** muestra, por orden de importancia, qué revisar, calidad de respuesta, riesgo y revisión semántica automática. Elija **Aprobar y publicar vN**, o **Rechazar…**, seleccione el motivo principal y **Confirmar rechazo**. **Continuar revisando** cancela sin enviar una decisión. Un revisor que también es propietario ve además **Retirar este envío**.
   - El resultado aparece bajo los botones, por ejemplo «Aprobado. v3 ya es visible para 1 miembro». Quienes ya usan el Agent reciben un aviso; quienes no lo han contratado no reciben aviso y deben contratarlo en **Compartidos conmigo**. **Copiar enlace** copia su enlace para enviárselo, y **Volver a las aprobaciones pendientes** (o **‹ Aprobaciones pendientes** arriba a la izquierda) regresa a la lista.

La evaluación de versiones está activada por defecto. Elija un espacio al que tenga acceso para la comparación, espere los resultados y resuelva los problemas bloqueantes. Publicar un Agent que solo usted usa es su decisión cualquiera que sea el resultado; publicarlo para otros requiere una prueba superada y revisión del equipo. Su administrador puede desactivar expresamente la evaluación de versiones.

Durante la revisión, la calidad de respuesta indica **Solo se ejecutó la comprobación básica de seguridad; no se probó la calidad de las respuestas** (en versiones anteriores, **Sin probar (no hay casos)**) cuando el propietario no escribió casos propios. Esta demuestra que el Agent permanece dentro de los límites, no que responda bien; si necesita más, rechace por **La evidencia de seguridad o calidad es insuficiente**.

Si un caso obligatorio falla tanto en la versión publicada como en este cambio, el resultado identifica el conjunto y el caso y muestra cuántos intentos del cambio se superaron. Abra **Ver caso** para comparar respuestas, revise los requisitos de evaluación, actualice el borrador y vuelva a probar. Un fallo sin cambios sigue bloqueando una publicación compartida, aunque un Agent solo para usted aún puede publicarse.

Al terminar una prueba, la pestaña **Evaluar** muestra el mismo resultado. La ausencia de pruebas o un fallo de infraestructura no significan que la evidencia esté lista; resuelva el problema y vuelva a probar.

## Confirmar que sus compañeros pueden usarlo

Las personas añadidas a la audiencia no reciben un aviso; contratan el Agent en **Compartidos conmigo**. Tras publicar, **Copiar enlace para miembros** en el menú de la barra copia un enlace que puede enviarles. La persona debe encontrar el Agent publicado desde una cuenta y espacio incluidos en su audiencia, contratarlo y ejecutar una tarea permitida. Confirme el estado y el resultado. La contratación o aprobación no sustituye la pertenencia al equipo, el acceso al espacio, la disponibilidad de dependencias ni la identidad de datos de la persona.

## Actualizar o retirar

Guarde y publique una nueva versión cuando cambie el comportamiento. Sus compañeros pueden seguir usando la versión anterior hasta que se apruebe y esté disponible la nueva. Retire el uso compartido o desactive el Agent cuando deba dejar de usarse; revise primero los Skills dependientes.

No necesita volver a publicar después de editar un Skill usado por el Agent. Desde la siguiente llamada, el Agent publicado usa la última versión aprobada de un Skill del equipo y la versión actual de su Skill personal.

Relacionado: [Contratar y usar un Agent](use-agent.en-US.md) · [Configurar capacidades de Agents](configure-capabilities.en-US.md)
