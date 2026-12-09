# Consultar y gestionar Tools

**Centro de capacidades → Tools** (`/capabilities/tools/`) muestra todas las Tools que pueden llamar los Agents de tu equipo: de dónde vienen, si se pueden usar ahora y qué hace una llamada. Cualquier miembro del equipo puede abrir la página; los propietarios y administradores también ven quién usa cada Tool y activan o desactivan las Tools integradas para el equipo.

## Qué muestra la página

- **Tools integradas**, agrupadas por el Plugin integrado que las aporta (con títulos como **Análisis de datos · Plugin integrado** y **Se puede añadir entero a un Agent**); las que no aporta ningún Plugin integrado están en **Otros**. Las Tools que esta instalación no ofrece (como las escrituras de Google mientras Google Workspace está desactivado) no aparecen, y los editores de Agents y Plugins tampoco las ofrecen; los Agents y Plugins que ya las incluyen las conservan, y un grupo formado solo por esas Tools no se muestra.
- **Capacidades del sistema**, siempre activas.
- **Conexión del equipo · <nombre>**: las Tools de cada conexión del equipo activada. Las Tools que un Plugin añade desde esa conexión (como Conocimiento del equipo de Notion) aparecen en su propio grupo, que nombra el Plugin. Solo aparecen las conexiones activadas: las que no están configuradas o están desactivadas (como Google Workspace o Power BI) no aparecen, y la página dice cuántas conexiones del equipo no están activadas. Consultar la página no activa ninguna conexión ni autoriza ninguna cuenta externa.
- **Mi conexión · <nombre>**: las Tools que elegiste en tus propias conexiones. Solo tú las ves, administradores incluidos.

El recuento de arriba a la derecha dice cuántas Tools son integradas, capacidades del sistema, de conexiones del equipo y de tus propias conexiones.

## Qué dice una fila

Cada fila muestra el nombre de la Tool y una línea de descripción, y después su riesgo y como mucho un estado cuando corresponden.

El riesgo usa las mismas palabras que el editor de Agents:

| Riesgo                   | Qué significa                                       | En la fila |
| ------------------------ | --------------------------------------------------- | ---------- |
| Solo lectura             | Solo lee información                                | No         |
| Cálculo aislado          | Ejecuta código o cálculos en un entorno aislado     | No         |
| Crea artefactos          | Crea archivos o contenido en la conversación        | No         |
| Cambia sistemas externos | Cambia datos en otro sistema                        | Sí         |
| Elimina o sobrescribe    | Puede eliminar o sobrescribir datos en otro sistema | Sí         |
| Riesgo no verificado     | El servicio no indicó si cambia datos               | Sí         |

Los detalles muestran el riesgo de cada Tool.

Estados:

| Estado                               | Qué significa                                                                                                                                                                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desactivado para el equipo           | Un propietario o administrador la desactivó para el equipo; ningún Agent puede usarla                                                                                                                                         |
| No se puede añadir a Agents          | Los detalles dan el motivo, por ejemplo que esta instalación no puede confirmar este tipo de escritura                                                                                                                        |
| Requiere configuración               | Falta un servicio del equipo (como la búsqueda web o el servicio de correo) o tu propio inicio de sesión; los propietarios y administradores tienen un enlace al ajuste, y tu propio inicio de sesión enlaza a Mis conexiones |
| Conexión requiere atención           | La sesión de la conexión caducó, así que las llamadas fallan hasta que alguien vuelva a iniciar sesión; la fila de su grupo también lo dice                                                                                   |
| Requiere reconfirmación              | El servicio cambió la Tool después de que un administrador confirmara su categoría                                                                                                                                            |
| El solicitante confirma cada llamada | Antes de cada llamada, el miembro que inició la tarea la confirma en el chat, como al enviar un correo                                                                                                                        |
| Solo ayudantes integrados            | Solo la usan los ayudantes integrados; los Agents que crea tu equipo no pueden añadirla, y los propietarios y administradores aún pueden desactivarla para el equipo                                                          |

Una fila sin estado se puede usar.

## Encontrar una Tool

- Busca por nombre o descripción y filtra por origen, riesgo y estado. El filtro de estado empieza por **Requiere atención**, los estados en los que alguien tiene que actuar, y sigue con los que funcionan según lo previsto y los que están listos para usar; cada opción dice cuántas Tools muestra y **Mostrar todos los estados** lo quita. Con **Requiere atención**, el recuento dice cuántas Tools requieren atención.
- La dirección de la página guarda la búsqueda, los filtros y los detalles abiertos, así que al copiar el enlace compartes exactamente lo que ves; Atrás cierra los detalles y conserva los filtros.
- Si un enlace nombra una Tool que no está en la lista, la página explica por qué puede faltar: se quitó, esta instalación no la ofrece o su conexión está desactivada.

## Detalles

Haz clic en una fila o en su flecha para abrir los detalles:

- **Qué hace**: la descripción de la Tool integrada; para una Tool de una conexión del equipo, la descripción del propio servicio o la que reescribió el equipo, que es lo que leen los Agents, y el nombre que le da el servicio.
- **De dónde viene**: su Plugin integrado y las demás Tools del grupo, o su conexión y qué cuenta usan las llamadas.
- **¿Se puede usar?**: el motivo y qué hacer, por ejemplo **Confirmar categorías de herramientas**, que abre la conexión.
- **Qué hace una llamada**: su categoría, qué significa y quién la fijó.

## Para propietarios y administradores

- **En uso** dice cuántos Agents activados del equipo usan la Tool, con los ayudantes integrados, las tareas programadas y los Agents desactivados debajo. Si solo la usan Agents desactivados, la celda dice **Ningún Agent activado** y conserva el número de desactivados; queda vacía cuando nada la usa. La fila del grupo de una conexión del equipo da el uso de todas sus Tools juntas y si los ayudantes integrados pueden usarlas directamente. Los números coinciden con **Quién la usa** en los detalles y con la lista que se muestra antes de desactivarla. **Quién la usa** indica cómo obtuvo cada Agent la Tool (la eligió, a través de su conexión o desde un Plugin); puedes abrir los que tienes permiso para ver.
- El **Interruptor del equipo** es para las Tools integradas: en la fila o, para todo el grupo de un Plugin integrado, en la fila del grupo (aparece desactivado con **n de N activadas** cuando solo algunas lo están, y se oculta mientras buscas o filtras); los detalles tienen **Activada para el equipo** arriba, con quién la cambió por última vez y cuándo. Una Tool desactivada no está disponible para ningún Agent y los editores dejan de ofrecerla; los Agents y Plugins que ya la incluyen la conservan sin usarla, los editores explican el motivo junto a ella para que se pueda quitar, y vuelve a funcionar cuando se activa de nuevo.
- Las Tools de las conexiones del equipo no tienen interruptor propio: **Elegir herramientas** en la conexión decide cuáles ofrece. **Gestionar conexión** en el grupo de cada conexión del equipo abre esa conexión en Conexiones › Conexiones del equipo, y **Volver a Tools** en la cabecera regresa a la lista de la que venías.
- Si un interruptor no se puede guardar, la página dice qué Tool, por qué y qué hacer, por ejemplo **Actualizar** cuando otra persona acaba de cambiar los interruptores.

Los Plugins integrados también aparecen en **Centro de capacidades → Plugins**, donde el interruptor del equipo hace lo mismo que el interruptor de grupo de aquí. Para conectar servicios, consulta [Servicios integrados](builtin-tools.es-ES.md) y [Conectar un servidor MCP del equipo](team-mcp-tools.es-ES.md).

## Tus propias conexiones

Las Tools que elegiste en Conexiones › Mis conexiones siguen como **Mi conexión · <nombre>**. No tienen **En uso** ni interruptor, y cada llamada te pide confirmación en el chat salvo que la Tool solo lea. Cuando la sesión de una de esas conexiones caduca, su grupo dice **Conexión requiere atención** con **Iniciar sesión**, que la abre en Mis conexiones con **Volver a Tools**; el filtro de origen tiene **Mis conexiones**. Si no se pueden leer tus conexiones, el resto de la página sigue funcionando y ofrece **Reintentar**. Los miembros que pueden añadir sus propias conexiones tienen **Mis conexiones** en la cabecera, incluso antes de añadir una. Consulta [Conectar un servicio MCP personal](personal-mcp.es-ES.md).
