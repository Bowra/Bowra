# Conectar y usar una fuente de datos Datarc

## Configurar la conexión

Los propietarios y administradores del equipo gestionan la fuente de datos del equipo en **Centro de capacidades → Conexiones → Conexiones del equipo**, en el bloque **Datarc** del grupo **Servicios integrados**. El bloque tiene dos partes: **Fuente de datos del equipo** es la conexión de datos que usan las conversaciones y las tareas programadas para consultar datos, una por equipo; **Conexiones de herramientas de Datarc** son las conexiones que elige en los Agents, tantas como necesite (consulte [Servicios integrados](builtin-tools.es-ES.md#datarc)). La antigua página **Configuración del equipo → Fuentes de datos** se ha trasladado aquí y su dirección anterior abre este lugar.

Para añadir una fuente de datos del equipo, elija **Añadir conexión** arriba a la derecha y, en **Servicios integrados**, **Fuente de datos del equipo de Datarc**. Indique su nombre, dirección, clave de acceso y, cuando haga falta, UID de la cuenta. Elija **Probar conexión** antes de guardar; el resultado aparece en la parte superior del diálogo. Si después cambia la dirección, la clave o la cuenta, vuelva a probar. Si ya hay una fuente activa, elija explícitamente si desea mantenerla activa y archivar la nueva, o activar la nueva en su lugar.

Solo hay una fuente Datarc activa para el equipo. Use las acciones de la fila de la fuente para reemplazar su clave o archivarla. Para reemplazarla se abre el mismo diálogo: el nombre, la dirección y la cuenta son de solo lectura y solo escribe la clave nueva; la clave actual sigue funcionando hasta que guarde. Para usar otra dirección, añada una fuente de datos nueva y archive la anterior. **Mostrar archivadas** muestra las fuentes guardadas que puede volver a activar. Al sustituir una fuente, verifique una consulta real y las tareas programadas que dependían de ella.

## Elegir los datos de una conversación

Cuando la conversación solicite un espacio de trabajo de Datarc, seleccione uno de los espacios de trabajo a los que tiene acceso. Use **Recordar mi elección** si desea que sea el valor predeterminado para futuras tareas. Un espacio de Bowra controla quién puede colaborar. El espacio de trabajo de Datarc que seleccione controla el alcance de los datos de la consulta, sujeto a su acceso a los datos. Si falta una fuente o un espacio de trabajo, compruebe su equipo, la conexión activa de este y su acceso a Datarc. [Iniciar un análisis](getting-started.en-US.md)

## Usar datos de más de un espacio de trabajo

Una misma pregunta puede usar varios espacios de trabajo de Datarc a los que tiene acceso, por ejemplo «Compara las ventas del mes pasado en Retail y Online». El asistente lee cada espacio de trabajo por separado e indica de qué espacio de trabajo procede cada cifra. Si el espacio de trabajo seleccionado no tiene datos del tipo que pidió, el asistente también puede consultar otro espacio de trabajo al que tenga acceso y nombra esa fuente en su respuesta.

Leer otro espacio de trabajo de esta forma no cambia el espacio de trabajo seleccionado para la conversación. Para usar otro espacio de trabajo en sus próximas preguntas, pida cambiar a él; indique que debe recordarse si quiere que sea su valor predeterminado. Funciona igual en la conversación, en las tareas programadas y en los canales de mensajería.

Cada espacio de trabajo se consulta por separado y los resultados se combinan después. Las métricas con el mismo nombre pueden definirse de forma distinta en cada espacio de trabajo; compruebe sus definiciones antes de compararlas.
