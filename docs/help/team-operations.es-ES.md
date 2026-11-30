# Consultar datos de operaciones del equipo

Los propietarios y administradores pueden abrir **Configuración → Equipo → Operaciones → Datos de operaciones**. La página muestra ayer, los últimos 7 días completos o los últimos 30 días completos. La tabla diaria contiene valores exactos y el gráfico muestra la tendencia de la medida seleccionada. El día actual se excluye hasta que termine.

La zona horaria del informe es compartida por el equipo. Seleccione una zona y guárdela para cambiar qué horas pertenecen a cada día. El cambio modifica la agrupación diaria mostrada, pero no la actividad subyacente.

- **Usuarios activos diarios** cuenta una vez a cada persona que usó Bowra en una pestaña visible o envió un mensaje ese día. Los totales del período suman los recuentos diarios. En días anteriores puede aparecer solo la actividad capturada en conversaciones.
- **Nuevas sesiones** cuenta las conversaciones ordinarias creadas ese día. Se excluyen las sesiones de prueba y evaluación.
- **Tokens de conversación** suma los tokens de entrada y salida de solicitudes de modelos de conversación. **Tokens en segundo plano** muestra por separado otro trabajo de modelos atribuido. Son tokens, no cargos de créditos.
- **Cargas de Skills** cuenta lecturas o invocaciones reales de Skills. **Cargas de Tools** cuenta definiciones de herramientas suministradas a solicitudes de modelos. **Llamadas a Tools** cuenta intentos de ejecución, incluidos los fallidos.

Los registros antiguos no capturaban todas las medidas. Un valor no registrado aparece como **0** y puede infravalorar la actividad anterior. Los informes solo muestran totales del equipo, sin nombres de miembros, instrucciones, contenido de Skills ni argumentos de herramientas.
