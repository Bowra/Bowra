# Servicios integrados

Los propietarios y administradores pueden conectar los servicios externos compatibles con Bowra en **Centro de capacidades → Conexiones → Conexiones del equipo**: elige **Añadir conexión** arriba a la derecha y el servicio en **Servicios integrados**. Los servicios conectados aparecen en la misma lista que los servidores MCP y los documentos OpenAPI, en el grupo **Servicios integrados**; elige **Tipo: Servicios integrados** para ver solo esos. Actualmente se admiten Tavily, Datarc y Power BI, y Shopify y Google Workspace aparecen cuando su implementación los activa (cada uno tiene su propio artículo de ayuda); tanto el selector como la lista de herramientas configuradas muestran el icono de cada servicio.

**Centro de capacidades → Tools** agrupa las Tools que pueden usar los Agents por origen: Tools integradas agrupadas por el Plugin integrado que las aporta (las que no aporta ninguno están en **Otros**), que los propietarios y administradores pueden activar o desactivar para todo el equipo una a una o por grupos enteros; capacidades del sistema siempre activas; y Tools externas agrupadas por conexión del equipo y etiquetadas como escritura externa, destructivas o de riesgo desconocido. El catálogo explica por qué una Tool no se puede añadir a Agents y cuántas conexiones del equipo no están activadas. Las Tools que solo usan los ayudantes integrados llevan la etiqueta **Solo ayudantes integrados**: los Agents que crea tu equipo no pueden añadirlas. Las Tools que un Plugin añade desde una conexión del equipo (como Conocimiento de equipo de Notion) aparecen bajo esa conexión con el nombre del Plugin. Las Tools que esta instalación no ofrece no aparecen aquí ni en los editores; los Agents y Plugins que ya las incluyen las conservan sin usarlas. Solo muestra operaciones de conexiones activadas. Las conexiones de Google Workspace y Power BI sin configurar o desactivadas no aparecen; Google Workspace también requiere que su función esté activada en la instalación. Los administradores pueden usar **Gestionar conexiones del equipo** para configurarlas o reactivarlas. Consultar el catálogo no activa conexiones ni autoriza cuentas externas.

La página de Tools es una sola tabla. Las Tools integradas por Plugin integrado (con títulos como **Análisis de datos · Plugin integrado**), **Otros**, las capacidades del sistema y las Tools externas de cada conexión del equipo forman sus propios grupos, con el nombre en la fila del grupo. Los propietarios y administradores tienen un interruptor de grupo en la columna **Interruptor del equipo** de la fila de cada Plugin integrado; si solo algunas de sus Tools están activadas aparece desactivado con «n de N activadas» al lado, y se oculta mientras buscas o filtras. El riesgo, «Desactivado para el equipo», «Requiere configuración» y «No se puede añadir a Agents» aparecen tras el nombre solo cuando corresponden. Puedes buscar por nombre o descripción, filtrar por fuente, riesgo y estado, y ver el recuento arriba a la derecha. Los propietarios y administradores también ven la columna **En uso**: cuántos Agents del equipo usan la Tool, y cuántos ayudantes integrados y tareas programadas, igual que la lista que aparece antes de desactivarla. La celda queda vacía si nada la usa. Haz clic en una fila o en su flecha para abrir los detalles.

Una Tool integrada desactivada deja de ofrecerse en los editores de Agents y Plugins. Los que ya la incluyen la conservan sin usarla; vuelve a funcionar al reactivarla. Si necesita un servicio del equipo o su propia conexión de Google, la página indica lo que falta y enlaza a la configuración correspondiente. Las Tools no disponibles en el despliegue no se muestran.

## Tavily

Selecciona **＋ Añadir conexión**, elige Tavily en **Servicios integrados**, pega la clave API y selecciona **Probar y guardar**. Bowra prueba primero la clave y después la almacena cifrada. Una vez guardada, puedes editar la clave o activar y desactivar la herramienta en cualquier momento.

Cuando Tavily está activado, los agentes del equipo con búsqueda web pueden utilizarlo; al desactivarlo, las nuevas búsquedas dejan de utilizarlo. La clave API nunca se muestra a los miembros del equipo ni a los agentes.

### Búsqueda web

Al buscar con Tavily, puedes indicar el alcance en tu pregunta para que el agente filtre los resultados, por ejemplo: «solo noticias de la última semana», «solo sitios gubernamentales», «excluye un sitio concreto» o «busca con mayor profundidad». Los resultados de noticias incluyen su fecha de publicación.

### Leer páginas web y rastrear sitios

Si estas capacidades están activadas en tu despliegue (herramientas como **Extraer páginas web** aparecen en **Web research** de **Centro de capacidades → Tools**), Tavily también permite a los agentes leer el texto de varias páginas públicas a la vez, enumerar las páginas de un sitio y elegir cuáles leer, o seguir enlaces para obtener varias páginas del mismo sitio. Por ejemplo: «Lee estos tres enlaces y resúmelos», «¿Qué páginas de productos tiene este sitio?» o «Lee todas las instrucciones de instalación de este sitio de documentación». Un rastreo obtiene unas 20 páginas de forma predeterminada (hasta 100), puede tardar dos o tres minutos y consume más créditos; si solo necesitas unas pocas páginas, es más rápido proporcionar los enlaces directamente.

Para evitar enviar información a sitios desconocidos, el agente solo lee los enlaces que proporcionaste en el chat, los procedentes de resultados de búsqueda y las páginas enumeradas u obtenidas dentro del mismo sitio. Los enlaces de esas páginas a otros sitios se enumeran, pero no se leen. La investigación profunda también se limita a los sitios mencionados, y el agente elimina primero de la pregunta las direcciones web desconocidas. Las direcciones internas y las páginas que requieren inicio de sesión quedan fuera de estas capacidades; el agente abre esas páginas directamente.

### Investigación profunda

También está disponible solo cuando estas capacidades están activadas en el despliegue. Cuando necesites una investigación externa sistemática, solicítala explícitamente, por ejemplo: «Haz una investigación profunda sobre las noticias públicas de los últimos seis meses acerca de la expansión internacional de fabricantes chinos de vehículos eléctricos». El agente envía la pregunta al motor de investigación de Tavily y, unos minutos después, recibe un informe con enlaces a las fuentes; mientras tanto, el chat muestra que el paso está en curso. Cada turno de chat puede ejecutar como máximo una investigación profunda; el modo más costoso solo se utiliza cuando solicitas explícitamente la investigación más profunda y exhaustiva.

### Activar las capacidades

La lectura de páginas web, el rastreo de sitios y la investigación profunda se activan por separado para cada agente. Los agentes integrados de análisis de datos y análisis de marketing pueden leer páginas web y rastrear sitios de forma predeterminada; la investigación profunda solo está disponible de forma predeterminada para el agente de análisis de marketing. Para los agentes que crees, ve a **Configurar → Qué puede usar**, selecciona **Añadir…** y marca **Extraer páginas web**, **Mapear sitio web**, **Rastrear sitio web** e **Investigación profunda**.

### Créditos

Cada búsqueda, lectura, rastreo e investigación consume créditos de la cuenta de Tavily del equipo: las búsquedas y lecturas profundas consumen el doble, los rastreos se cobran por página y la investigación profunda consume mucho más que una búsqueda normal. Cuando se agotan los créditos o la clave deja de ser válida, el agente indica en su respuesta que la búsqueda web no está disponible temporalmente y sugiere contactar con un administrador del equipo. El administrador debe recargar los créditos o sustituir la clave en la consola de Tavily y actualizarla en esta página. Una clave sin créditos restantes aún se puede guardar y vuelve a funcionar cuando se restablecen los créditos.

## Datarc

El bloque **Datarc** del grupo **Servicios integrados** reúne dos tipos de conexión con usos distintos. La **Fuente de datos del equipo** es la conexión de datos con la que el equipo consulta sus datos: una por equipo, usada por todas las conversaciones y tareas programadas; para añadirla o reemplazarla, consulta [Conectar y usar una fuente de datos Datarc](datarc-data-sources.es-ES.md). Las **Conexiones de herramientas de Datarc** son las conexiones que eliges en los agentes: puedes añadir tantas como necesites y cada una puede usar su propia clave con un alcance más limitado. El resto de esta sección trata de las conexiones de herramientas de Datarc.

Selecciona **＋ Añadir conexión**, elige **Conexiones de herramientas de Datarc** en **Servicios integrados** e introduce un nombre de configuración, la dirección y la clave de conexión. La dirección es la raíz del servicio Datarc, por ejemplo `https://openapi.datarc.cn`; no introduzcas una ruta de API específica. Tras una verificación correcta, la clave se almacena cifrada y la lista muestra la conexión como «Datarc - nombre de configuración».

Un equipo puede añadir varias conexiones Datarc y asignarlas por separado en la configuración de herramientas de cada agente. Por ejemplo, asigna «Datarc - Finanzas» a un agente financiero y «Datarc - Ventas» a uno de ventas. Cambiar el nombre de una conexión no elimina las asignaciones existentes; si se desactiva o elimina, los agentes no cambian automáticamente a otra conexión.

Al crear o editar una conexión, Bowra consulta los permisos API de la clave, los espacios de trabajo a los que puede acceder y su fecha de caducidad. Los resultados se muestran en la ventana de edición agrupados por permisos, herramientas disponibles, espacios de trabajo y validez. La lista de espacios de trabajo está contraída de forma predeterminada y se puede expandir; selecciona **Comprobar de nuevo** para actualizar el alcance. Una conexión antigua no proporciona herramientas a los agentes hasta su primera comprobación correcta, ni después de que falle la verificación de su clave o de que esta caduque.

Algunas versiones antiguas de Datarc no indican los permisos de la clave. En esos casos, Bowra verifica la clave leyendo los espacios de trabajo accesibles, muestra **Todos los permisos** y proporciona las tres capacidades; que una consulta funcione realmente sigue dependiendo de los permisos de la clave en Datarc. Si falla la verificación, comprueba que la clave sea correcta y no haya caducado. Si se indica que la dirección no proporciona la API de Datarc, comprueba que hayas introducido la dirección raíz del servicio.

Según los permisos de la clave, Bowra proporciona **Listar espacios de trabajo**, **Inspeccionar esquema de datos** y **Consultar datos**. Son capacidades de una misma conexión y no es necesario configurarlas una por una en un agente.

Cuando un nombre de espacio de trabajo coincide con varias opciones, selecciona una de la lista para continuar con la misma pregunta, incluido el trabajo delegado a un analista. Esta tarjeta utiliza las opciones enumeradas; las tarjetas de preguntas normales pueden seguir aceptando texto propio. Desmarca **Recordar como predeterminado** para limitar la elección al chat actual. Si no se puede aceptar una opción, la tarjeta permanece abierta con una explicación; elige una opción disponible y continúa. Si el acceso ha cambiado, elige otra opción o pide al administrador del equipo que revise la conexión y los permisos. Omitir la tarjeta no confirma un cambio de espacio de trabajo.

## Power BI

Selecciona **＋ Añadir conexión**, elige **Power BI** en **Servicios integrados**, pon nombre a la conexión e introduce el identificador de inquilino de Microsoft Entra, el identificador de cliente y el secreto de cliente. Puedes proporcionar un identificador de espacio de trabajo y otro de modelo semántico, o dejarlos vacíos para seleccionar automáticamente un modelo accesible. Bowra verifica el acceso a consultas antes de guardar. El secreto se almacena cifrado y no vuelve a mostrarse. Un equipo puede añadir varias conexiones, por ejemplo, modelos independientes de finanzas y ventas.

Un administrador de la organización debe registrar la aplicación en Microsoft Entra, crear su secreto de cliente, permitir al grupo de seguridad de su entidad de servicio usar la API de Power BI, añadir la entidad de servicio al espacio de trabajo de destino y conceder el permiso Build sobre el modelo semántico. Si falla la verificación, comprueba el inquilino, el espacio de trabajo, el modelo y el permiso Build.

Cada conexión tiene sus propias plantillas DAX. Los propietarios y administradores del equipo pueden añadirlas o eliminarlas desde la tarjeta de conexión. Al desactivar o eliminar una conexión, los agentes no cambian a otra automáticamente. Eliminar una conexión también elimina sus plantillas.

En **Configurar → Qué puede usar** del agente, selecciona la conexión de Power BI que debe utilizar y guarda. Cada conexión aparece por separado y los agentes solo pueden utilizar las que tienen asignadas. Las conexiones existentes mediante entidad de servicio se han movido a **Servicios integrados**. Una conexión antigua que utilizaba autorización delegada debe volver a configurarse allí con una entidad de servicio. Después, selecciona la conexión en la configuración del agente y guarda. Power BI comprueba los permisos de la entidad de servicio del equipo, no los del usuario individual del chat.

## Asignar a agentes

Abre **Agents → Mis Agents → Creados por mí**, ve a **Configurar → Qué puede usar** del agente y selecciona **Añadir…**. Las conexiones del equipo aparecen como tarjetas (en **Tools** cuando la lista se divide en Plugins, Tools y Skills):

- La tarjeta utiliza el nombre de configuración, por ejemplo «Datarc - Finanzas».
- Al seleccionar una tarjeta una vez, se añade toda la conexión.
- Expande una tarjeta para ver las herramientas que proporciona la conexión.
- La búsqueda encuentra tanto nombres de conexión como nombres de herramientas.
- Los propietarios y administradores ven al lado el enlace **Gestionar conexiones del equipo**, que abre **Centro de capacidades → Conexiones → Conexiones del equipo**.

Al guardar el agente, Bowra registra las herramientas concretas según la comprobación guardada más reciente de la conexión. No vuelve a comprobar ni ampliar el alcance en cada llamada; solo se actualiza desde la conexión cuando vuelves a guardar el agente. Los permisos añadidos posteriormente a la clave externa no se incorporan automáticamente a los agentes existentes y, si una API deja de estar disponible en el servicio externo, sus llamadas devuelven un error.

Por ejemplo, supongamos que el equipo tiene dos conexiones:

```text
Datarc - Finanzas
  Listar espacios de trabajo, Inspeccionar esquema de datos, Consultar datos

Datarc - Ventas
  Listar espacios de trabajo, Consultar datos
```

La página del agente muestra solo dos tarjetas de conexión en lugar de cinco herramientas con nombres similares. Cada herramienta permanece vinculada a su propia conexión, por lo que ambas conexiones nunca comparten dirección ni clave.

Al consultar datos, el alcance real está limitado por la clave de conexión, los permisos de pertenencia del usuario actual en Datarc y las herramientas guardadas en el agente. Si solo hay un espacio de trabajo accesible, se selecciona automáticamente; si hay varios, el agente pide al usuario que elija. Si se indica que no se encontró una cuenta de Datarc, comprueba que el correo de inicio de sesión de Bowra se haya creado en esa instancia de Datarc y añadido al espacio de trabajo de destino.

Las claves de conexión nunca se muestran a los miembros del equipo ni a los agentes. Los despliegues privados pueden usar una dirección interna de la empresa; los despliegues SaaS solo aceptan direcciones HTTPS públicas.

Un fallo en una conexión Datarc o en la búsqueda de un miembro no impide iniciar o continuar trabajo no relacionado, como redactar o enviar un correo. Si una tarea necesita Datarc, Bowra explica el problema de acceso a los datos en lugar de consultar sin acceso verificado. Si la clave de conexión ha caducado o se ha revocado, pide a un administrador del equipo que la actualice en el grupo **Servicios integrados** de **Centro de capacidades → Conexiones → Conexiones del equipo**. Un fallo de sincronización de cuenta después del inicio de sesión no invalida tu sesión de Bowra.
