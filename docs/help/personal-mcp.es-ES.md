# Conectar un servicio MCP personal

Conecte un servicio MCP remoto para que un Agent de su propiedad use herramientas externas cuando usted lo ejecute. La conexión solo es visible para usted. Los propietarios y administradores del equipo no pueden ver, configurar ni aprobar sus llamadas. MCP está disponible en Community sin una licencia comercial; el servicio debe estar configurado y accesible.

## Añadir una conexión y elegir herramientas

1. Abra **Centro de capacidades → Conexiones → Mis conexiones** (`/connections/`) y elija **Añadir conexión**. Se abre el mismo asistente que **Añadir conexión → Servidor MCP** en la pestaña **Conexiones del equipo**.
2. Elija un preajuste arriba (GitHub, DeepWiki, Context7; también Notion, Linear, Stripe, Zapier y Composio cuando la dirección de la instalación usa HTTPS) o introduzca una dirección MCP remota. Si el servicio necesita un token, escríbalo en **Token de acceso** y elija **Bearer** o **API Key**; para una clave API, indique el nombre de cabecera que exige el servicio.
3. Seleccione **Leer herramientas**. Bowra lee la lista de herramientas del servicio; en este paso no se guarda nada.
4. Marque las herramientas que va a usar (con 12 o menos, todas quedan marcadas; en Zapier quedan marcadas sus herramientas principales), escriba un nombre y seleccione **Añadir conexión**. Al guardar se vuelve a leer la lista; si una herramienta marcada desapareció del servicio entretanto, el último paso indica cuántas no se eligieron. Si cierra el asistente después de escribir una dirección o leer las herramientas, primero pregunta **¿Descartar estos cambios?**
5. Si la conexión se guardó pero la elección de herramientas no, el último paso explica el motivo. Seleccione entonces **Elegir herramientas** en la fila de la conexión.

Las herramientas que elija también aparecen en **Centro de capacidades → Tools** como **Mi conexión · <nombre>**, después de las conexiones del equipo; solo usted las ve allí. Cuando la conexión requiere atención, **Iniciar sesión** o **Gestionar** en ese grupo le trae de vuelta a su fila aquí, y **Volver a Tools** regresa a la lista.

Las credenciales guardadas no se pueden volver a leer. Deje los campos vacíos al editar para conservarlas; el nombre de encabezado guardado de una clave API se muestra y puede cambiarse por separado; introduzca credenciales nuevas al cambiar de método de autenticación. Bowra admite servicios MCP remotos HTTP(S), no comandos locales. Las instalaciones en la nube requieren HTTPS público; las internas pueden usar direcciones internas. Use servicios confiables y credenciales con los privilegios mínimos.

## Iniciar sesión en un servicio con su cuenta

Algunos servicios MCP piden iniciar sesión con su cuenta en vez de proporcionar un token, por ejemplo Notion, Linear, Sentry o n8n. Cuando el asistente detecta al leer las herramientas que el servicio pide iniciar sesión, lo indica y dice dónde iniciará sesión. Zapier funciona igual: inicia sesión con su cuenta de Zapier, las aplicaciones que use se conectan en Zapier y las llamadas cuentan para su plan de Zapier. Composio funciona igual: inicia sesión con su cuenta de Composio y conecta sus aplicaciones en Composio. La página de consentimiento de Composio indica que la aplicación se registró a sí misma y no está verificada: Bowra se registra cuando usted inicia sesión, así que el nombre que muestra lo declara ella misma. Algunas herramientas de Composio se pagan con el saldo de su cuenta de Composio; si el saldo está vacío, Composio rechaza la llamada y el Agente se lo indica.

1. Introduzca la dirección MCP remota, seleccione **Leer herramientas** y después **Continuar**. Revise el nombre y seleccione **Guardar e iniciar sesión**.
2. Inicie sesión en el servicio y apruebe el acceso solicitado. Algunos permiten limitar lo que Bowra puede hacer, por ejemplo a solo lectura; las herramientas que funcionen después seguirán esa elección.
3. De vuelta en **Mis conexiones**, seleccione **Elegir herramientas** en la fila de la conexión y guarde. En Zapier ya están marcadas las herramientas para buscar, añadir y ejecutar acciones en sus aplicaciones; sus herramientas de flujos, Skills y activadores no. En Composio no se marca ninguna: el Agente necesita al menos `COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_GET_TOOL_SCHEMAS` y `COMPOSIO_MULTI_EXECUTE_TOOL`, y `COMPOSIO_MANAGE_CONNECTIONS` para conectar otra aplicación. La conexión muestra dónde inició sesión.

Bowra conserva el inicio de sesión solo para esta conexión y lo renueva cuando es necesario; sobrevive a los reinicios y nunca se muestra a nadie. Si el servicio lo termina, por ejemplo tras mucho tiempo sin uso o al retirar allí el acceso de Bowra, la conexión indica que terminó: elija **Iniciar sesión de nuevo**. Se conservan las herramientas seleccionadas y los vínculos con Agents; las herramientas cuya definición cambió deben seleccionarse otra vez. Mientras tanto los Agents siguen funcionando con sus otras herramientas, pero no se envía una llamada a las de esta conexión: el Agent indica que vuelva a iniciar sesión.

Un inicio cancelado o incompleto muestra **Inicio de sesión sin terminar** y **Continuar inicio de sesión**. Editar una conexión con sesión iniciada solo cambia su nombre; para usar otra dirección, añada una conexión nueva. Al eliminarla, Bowra olvida el inicio de sesión; para retirar también su acceso en el servicio, elimínelo de las aplicaciones conectadas allí.

Algunos servicios solo aceptan aplicaciones registradas por su administrador, por ejemplo GitHub, Google y Microsoft. Bowra aún no puede iniciar sesión en ellos; use un token personal o clave API si el servicio lo ofrece.

| Situación                                                                   | Dónde conectar                                             | Qué cuenta ve el servicio                             |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| El equipo comparte una cuenta de servicio gestionada por un administrador   | Centro de capacidades → Conexiones → Conexiones del equipo | La sesión del administrador, compartida por el equipo |
| Cada persona debe actuar por sí misma y el servicio ofrece inicio de sesión | Mis conexiones → Iniciar sesión en el servicio             | La suya                                               |
| El servicio proporciona un token personal o clave API                       | Mis conexiones → Token Bearer / Clave API                  | La suya                                               |
| Slack                                                                       | Mis conexiones → Conectar mi Slack                         | La suya, mediante la aplicación Slack del equipo      |

## Conectar Slack

Cuando un administrador haya activado Slack y la instalación haya habilitado esta capacidad, aparece **Conectar mi Slack** en **Mis conexiones**. Complete la autorización con su propia cuenta de Slack. La conexión y el token solo le pertenecen a usted; los propietarios y administradores del equipo no pueden verlos ni usarlos.

Al volver a **Mis conexiones**, la página indica si funcionó y, si falla, qué comprobar o reintentar. Si sigue fallando, pida a un administrador del equipo que complete **Activar MCP personal de Slack** en **Configuración del equipo → Integraciones → Slack**. Debe incluir la URL de retorno OAuth personal y los User Token Scopes necesarios; Slack puede requerir reinstalar la aplicación después de añadir permisos.

Después de conectar, seleccione las herramientas de Slack necesarias y vincúlelas a un Agent suyo. La conexión es de solo lectura: puede buscar y leer mensajes, canales, archivos e información de usuarios, pero no enviar mensajes, crear canales ni escribir Canvases.

## Vincular herramientas a un Agent propio

Si no hay herramientas en **Mis herramientas de Agent**, añada o gestione una conexión y active las que necesite. Después despliegue el Agent que desea configurar.

En **Mis conexiones → Mis herramientas de Agent**, o en el área de herramientas del Agent, seleccione las herramientas y guarde el vínculo. El Agent debe tener una versión publicada de su propiedad en el equipo actual. Puede compartirlo con personas seleccionadas o con el equipo sin retirar el vínculo personal. Solo sus propias ejecuciones incluyen esas herramientas; las de otros miembros no las incluyen ni pueden usar su conexión. Cuando una versión nueva cambia la definición del Agent, vuelva a seleccionar las herramientas personales. Una versión que solo cambia la audiencia conserva el vínculo.

## Aprobar cada llamada

Las llamadas remotas requieren confirmación por defecto. La solicitud aparece bajo el paso pendiente de la conversación. Revise Agent, conexión, herramienta, resumen de operación y parámetros completos, especialmente los datos que saldrán de Bowra.

- **Permitir esta llamada** autoriza una ejecución con los parámetros actuales.
- **Permitir siempre en esta sesión** autoriza llamadas posteriores a la misma herramienta solo en esta sesión; caduca al terminar o actualizar la sesión, o al desactivar la conexión.
- **Denegar y omitir** no ejecuta la llamada.
- Las llamadas caducan después de tres minutos sin decisión.

Bowra sabe qué hacen las herramientas principales de Zapier. Las que solo leen se ejecutan sin preguntar: consultar las acciones añadidas, buscar en el catálogo de aplicaciones de Zapier, ejecutar una acción de lectura, listar sus cuentas conectadas y dar el enlace a la página de ajustes de su servidor Zapier. Las que cambian algo preguntan primero, y la solicitud indica que la herramienta modifica datos del servicio externo: añadir las acciones de una aplicación a su servidor Zapier, ejecutar una acción de escritura y conectar o cambiar de cuenta. Las demás herramientas de Zapier preguntan en cada llamada. Cada llamada a Zapier puede consumir tareas de su plan de Zapier.

Después de decidir, la solicitud permanece como un registro de una línea. Si está en otra página, un aviso enlaza a la conversación y el título de la pestaña muestra cuántas acciones esperan.

Los servicios externos pueden hacer cambios irreversibles. Ser propietario de una conexión personal no permite enviar datos sensibles del equipo fuera de su política.

## Reparar, desactivar o eliminar

Use **Editar conexión / Actualizar herramientas** para reparar la autenticación o descubrir herramientas de nuevo. Si el servicio rechaza una credencial, la conexión indica que caducó; los Agents siguen con sus otras herramientas y no se envía una llamada a las de esta conexión: el Agent indica que primero actualice la credencial. Actualizar borra las herramientas seleccionadas y exige confirmar de nuevo los vínculos afectados. Desactivar o eliminar bloquea llamadas futuras; una ya iniciada puede terminar. La eliminación borra credenciales pero conserva registros mínimos de llamadas; antes de confirmar, la página enumera sus Agents aún vinculados a esas herramientas. Compruebe un resultado externo desconocido en el servicio antes de aprobar otra vez la misma acción. Si el servicio responde a una llamada con un error, el registro muestra **Fallida** y el Agent recibe el mensaje del servicio (sin su credencial) para explicar el problema o corregir su solicitud.
