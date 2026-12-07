# Configurar las capacidades de los agentes

En el **Centro de capacidades**, abre **Tools** o **Plugins** para consultar sus catálogos. Los administradores del equipo autorizados pueden seleccionar **Gestionar conexiones del equipo** en la página Tools, que abre **Centro de capacidades → Conexiones → Conexiones del equipo** con **Conexiones** seleccionado en la barra lateral, o la pestaña **Plugins del equipo** en la página Plugins. Consultar el catálogo no concede acceso de ejecución.

Usa esta guía cuando un equipo necesite activar un subagente integrado o configurar sus opciones admitidas. Los agentes creados por miembros son mantenidos y publicados por sus autores.

## Crear con IA un borrador de asistente solo de texto

Cuando esté disponible la revisión de borradores con IA, explica que el asistente debe trabajar únicamente con el texto que proporciones, sin consultas de datos ni acceso web.

1. Revisa su propósito e instrucciones.
2. Comprueba que no necesite herramientas ni Skills y confirma que su alcance se limita al texto proporcionado.
3. Selecciona **Crear agente**. Si editas el borrador, guárdalo y revísalo, y vuelve a confirmar.

Si la tarea necesita consultas de datos, archivos o scripts y no hay una herramienta adecuada disponible, configura los recursos necesarios o usa la configuración manual. Una lista de herramientas vacía no permite realizar esas tareas. Si la creación de borradores de solo texto con IA no está disponible, sigue las opciones manuales que ofrezca la página.

## Crear un asistente que trabaje solo con el texto proporcionado

Si tu equipo permite agentes solo de texto, la sección vacía **Qué puede usar** indica «Aún no hay Plugins, Tools ni Skills. Puede no elegir nada si solo trabaja con el texto que usted le da.» Entonces puedes crear un asistente para resumir, traducir o editar texto:

1. Introduce el nombre visible, la descripción en una línea y las instrucciones, limitándolo al contenido que proporciones.
2. No elijas ningún Plugin, Tool ni Skill, y marca «Confirmo que este Agent solo procesa texto que proporciono y no lee fuentes externas.»
3. Selecciona **Crear Agent privado**. Solo tú puedes usar el agente nuevo.

Al editarlo después en **Configurar** se aplica la misma regla: guardar un agente sin Plugins, Tools ni Skills requiere la misma confirmación. Un agente ya publicado así empieza confirmado, de modo que otros cambios, como el nombre, se guardan directamente; si añades un recurso y luego quitas todo, se vuelve a pedir la confirmación.

Si tu equipo no lo permite, el estado vacío solo indica que elijas al menos uno, y tanto crear como guardar requieren al menos un Plugin, Tool o Skill. Sin recursos, el asistente no puede consultar datos, acceder a servicios externos ni ejecutar scripts; añade recursos que estés autorizado a usar cuando necesites esas capacidades.

## Activar o desactivar un subagente integrado

Los propietarios y administradores del equipo abren **Agents → Mis agentes → Agents integrados** (una pestaña del grupo **Equipo**; **⋯ → Administrar Agents integrados** en la cabecera del Catálogo y de Destacados también la abre), buscan la fila correspondiente y usan su interruptor. Lee cualquier confirmación de impacto antes de continuar. Espera a que se actualice la fila y comprueba la etiqueta **Activado** o **Desactivado**. La lista también muestra qué agentes siguen los **Valores predeterminados del sistema** y cuáles están **Personalizados**.

Esta página solo enumera los agentes incluidos con el producto; administra los agentes que creaste, que se compartieron contigo o que proceden de otros lugares en sus propias páginas. Algunos agentes proporcionan capacidades clave del equipo (por ejemplo, el único agente que puede escribir informes en Canvas), por lo que se explica el impacto antes de desactivarlos. La desactivación solo afecta al equipo actual y puedes volver a activar el agente en cualquier momento. Cuando el **Consultor de presentaciones estratégicas** está desactivado, el **Analista de datos y cálculo** crea las presentaciones nuevas.

La lista incluye **Coach** y el **Agente de configuración**. En estos dos solo puedes activarlos o desactivarlos y cambiar su nombre y descripción. El diálogo de configuración no muestra los demás campos porque el producto establece su modelo, Skills e instrucciones. Un agente integrado desactivado deja de aparecer en el mercado de agentes y en la lista de menciones del chat, y el sistema no le asigna trabajo nuevo. Si intentas cambiar un campo que el agente no permite, el guardado falla y el mensaje identifica el campo.

Si la versión de la configuración ha cambiado mientras tanto, la página lee la configuración más reciente y vuelve a aplicar tu acción de activación o desactivación, sin sobrescribir otros ajustes guardados recientemente. Si la versión vuelve a cambiar inmediatamente, la página indica que la configuración se actualizó; vuelve a intentarlo.

## Establecer límites de ejecución

La creación y configuración de agentes utilizan estos límites del equipo; no tienen una configuración de pasos independiente.

Los propietarios y administradores del equipo establecen límites para todos sus agentes, integrados y personalizados, en **Configuración del equipo › Límites de ejecución** (grupo «IA y datos», después de «Modelos»):

- **Tiempo límite del turno**: duración máxima de un turno de conversación. El valor predeterminado es 30 minutos; puedes establecer entre 10 minutos y 10 horas. Los ayudantes se detienen 5 minutos antes para que Lead pueda redactar la respuesta.
- **Tiempo de una llamada al modelo**: de forma predeterminada **Sigue el tiempo del turno**, usando el tiempo restante del agente. Selecciona **Como máximo** para un límite menor de entre 30 y 36.000 segundos. No puede prolongar el turno y el tiempo de espera propio de la conexión al modelo sigue aplicándose.
- **Límite de pasos por tarea**: número de pasos que un agente puede realizar en una tarea. El valor predeterminado del equipo es **Ilimitado**. Cuando se muestra una política efectiva del despliegue, se aplica el menor límite finito del equipo o del despliegue a Lead y a cada ayudante por separado. Un paso es una decisión del modelo; varias llamadas a herramientas en esa decisión no cuentan como varios pasos. El intervalo local de bloqueo mostrado protege las esperas sin operación activa ni progreso; las esperas del modelo y las herramientas tienen sus propios tiempos límite.
- **Llamadas a herramientas por turno**: total de llamadas a herramientas de todos los agentes en un turno. El valor predeterminado es 300; todas las herramientas cuentan igual.
- **Llamadas al modelo por turno**: total de llamadas de Lead y todos los ayudantes en un turno, incluidas su coordinación y la redacción de documentos. El valor predeterminado es **Como máximo 200**; puedes elegir **Ilimitado** o entre 1 y 10.000. Los ayudantes se detienen 2 llamadas antes del límite para que Lead pueda redactar la respuesta con sus resultados; con 1 o 2 llamadas, los ayudantes no pueden ejecutarse. Es distinto del **Límite de pasos por tarea**, que limita cada agente por separado.

1. Abre **Configuración del equipo › Límites de ejecución**.
2. Cambia los valores necesarios. Si un valor está fuera de rango, se muestra el rango permitido debajo del campo y no se puede guardar.
3. Selecciona **Guardar**. Los límites se aplican a partir del siguiente turno; los turnos en curso no se ven afectados. Para volver a los valores predeterminados, selecciona **Restaurar valores predeterminados**.

Cuando se alcanza un límite, la conversación muestra el motivo concreto y conserva los resultados conocidos. Una detención por límite finito de pasos también muestra las decisiones usadas y permitidas. Revisa los resultados antes de acotar la solicitud restante. Usa Continuar solo cuando la conversación ofrezca una continuación compatible; no está disponible para todas las detenciones. Restaurar los valores predeterminados del equipo no elimina el límite del despliegue mostrado. Los límites más altos permiten hacer más trabajo, pero aumentan la espera y el consumo de cuota.

Si un agente envía repetidamente la misma solicitud a una herramienta y obtiene la misma respuesta, se le informa; a partir de la octava solicitud idéntica consecutiva, esta no se ejecuta y, si el agente insiste, se detiene y muestra el resultado parcial como «detenido después de que varios pasos no produjeran resultados nuevos». Las solicitudes que cambian algo, como editar un archivo o gráfico, o comprobar el estado de una tarea en curso, no se ven afectadas.

## Establecer límites del sandbox y de HTML

En la misma página, **Configuración del equipo › Límites de ejecución**, los propietarios y administradores también pueden configurar:

- **Cálculo en sandbox**: tiempo de ejecución predeterminado (120 segundos inicialmente) y máximo (600 segundos inicialmente). El predeterminado no puede superar el máximo. El límite del despliegue mostrado es estricto; aumentarlo requiere al responsable del despliegue. El tamaño máximo de cada archivo generado es de 100 MiB por defecto y puede configurarse hasta 2 GiB.
- **Almacenamiento personal de archivos**. Introduzca la cuota total por miembro para cada plan, Pro y Ultra, en GiB enteros. Deje el campo vacío para heredar el valor predeterminado del despliegue, inicialmente 10 GiB para Pro y 50 GiB para Ultra. Los cambios se aplican a los archivos que se guarden después.
- **Informes HTML**: tamaño máximo de cada archivo HTML incrustado, incluidas imágenes y datos incorporados. El valor inicial es 25 MiB y el máximo es 50 MiB. Los archivos mayores y las tablas complejas necesitan más memoria y tiempo de procesamiento del navegador. Los valores del equipo guardados anteriormente y los valores predeterminados del despliegue siguen aplicándose: aumenta este campo y guarda si un límite anterior bloquea un informe. Esto controla todo el archivo, no la salida de tokens del modelo.

La página muestra los valores predeterminados del despliegue y los rangos permitidos. Edita los valores y selecciona **Guardar límites**. Para volver a heredar los valores del despliegue, selecciona **Usar valores predeterminados del despliegue**, revisa los valores y guarda. Los límites del tiempo de tarea se guardan por separado. Si otro administrador guardó antes, tus cambios siguen visibles; descártalos y vuelve a cargar la configuración actual antes de editar de nuevo.

Los cambios del sandbox se aplican a tareas nuevas; las tareas en curso conservan sus límites iniciales. Las vistas previas HTML usan la configuración del equipo del informe la próxima vez que se cargan. Aumentar la duración ayuda con cálculos lentos, pero no repara un ejecutor no disponible. Comprueba un resultado de ejecución desconocido antes de volver a intentarlo.

## Configurar la responsabilidad y las Skills automáticas

1. Selecciona **Configurar** para el subagente integrado correspondiente. El formulario agrupa los ajustes en **Nombre y propósito**, **Ejecución** y **Directrices del equipo**; **Cancelar** y **Guardar** permanecen visibles al desplazarte.
2. Actualiza el nombre mostrado, la descripción de enrutamiento o las directrices del equipo cuando se admita.
3. Elige una responsabilidad principal disponible y las Skills que el agente debe leer automáticamente.
4. Si es necesario, ajusta el **Nivel de modelo** (Análisis, Escritura, Modelado de datos o Tareas ligeras; solo afecta a este agente integrado). Los pasos, el tiempo y las llamadas a herramientas se establecen para todos los agentes en **Configuración del equipo › Límites de ejecución**.
5. Guarda, vuelve a abrir la configuración y confirma los valores.
6. Prueba una tarea dentro de su alcance con una cuenta que tenga acceso al espacio y a los datos correspondientes.

Para deshacer los cambios del equipo en un agente integrado, abre **⋯ → Restablecer valores predeterminados** en su fila personalizada. Para consultar el identificador y el modelo sin cambiar nada, abre **⋯ → Detalles** en su fila; está disponible para cualquiera que pueda ver la lista.

Si falla el guardado: cuando haya cambiado la versión de configuración, vuelve a intentarlo con la configuración más reciente; si la configuración del equipo no está preparada o disponible, pide a un administrador del sistema que compruebe el estado de actualización del servicio y vuelve a intentarlo cuando se haya recuperado; si el agente integrado se ha eliminado, su fila desaparece y no hay nada más que hacer. Si la página no puede leer de forma fiable la configuración del equipo, no permite hacer cambios, para evitar confundir los valores predeterminados del producto con la configuración actual del equipo.

Las opciones de responsabilidad y Skill ayudan al sistema a seleccionar un agente. No conceden permisos de datos a los miembros ni garantizan que una herramienta externa esté configurada. Las herramientas, los contratos de salida y las llamadas entre agentes definidos por el producto no se pueden sustituir arbitrariamente en esta configuración.

### Configurar en la página del agente

Si al elegir una fila de la lista se abre la página del agente en lugar de una ventana de configuración, sigue estos pasos:

1. En **Mis agentes → Agents integrados**, elige la fila del agente para abrir su propia página; **‹ Agents integrados** arriba a la izquierda vuelve a la lista. La cabecera de la página muestra su nombre y, debajo, **Personalizado** o **Desactivado** si tu equipo lo ha cambiado o desactivado.
2. En **Nombre y propósito**, cambia **Nombre visible** y **Cuándo recurrir a él**. El asistente principal usa este texto para decidir si le pide ayuda; admite hasta 200 caracteres.
3. En **Qué puede usar**, revisa sus Tools, agrupadas por el Plugin del que proceden. No se pueden cambiar; para usar otras Tools, crea un agente nuevo en **Mis Agents**.
4. Junto a **Skills**, elige **Añadir Skills**, busca o filtra por **Skill integrada** o **Skill del equipo**, marca las Skills y elige **Listo**. Solo aparecen las Skills disponibles para todo el equipo; **Cancelar** no cambia la selección. Elige **Quitar** para una Skill que el agente ya no necesite.
5. Si es necesario, ajusta **Responsabilidad principal** y **Nivel de modelo** en **Ejecución**, y **Complemento del equipo** en **Pautas del equipo** (se añade después de sus instrucciones originales y no las sustituye).
6. Cuando aparezca la barra de guardado al pie de la página, elige **Guardar**; **Descartar** vuelve a los últimos valores guardados. Si sales de la página con cambios sin guardar, primero te pregunta si quieres descartarlos.
7. **Desactivar**, **Activar** y **Restablecer valores predeterminados** están en el menú **⋯** de la cabecera. Guarda o descarta los cambios pendientes antes de restablecer.

La página del **Agent de configuración** tiene una sección más bajo **Qué puede usar**: **Ajustes que puede cambiar** enumera los tipos de ajustes que puede cambiar para los miembros, como la apariencia, el idioma de respuesta y las preferencias del espacio. Usa el interruptor de cada fila para activar o desactivar un tipo para el equipo. Bowra pide confirmación primero y enumera los Agents y tareas programadas afectados; el cambio se guarda en cuanto confirmas, sin pasar por la barra de guardado al pie de la página. Una vez desactivado un tipo, el Agent de configuración deja de cambiarlo para todos.

Los campos vacíos siguen el valor predeterminado del sistema, también en futuras actualizaciones. Si falla el guardado, la barra de guardado indica el motivo; si hay que cambiar un campo concreto, la explicación aparece debajo de él, por ejemplo cuando **Cuándo recurrir a él** usa palabras como «prioridad» o «debe» que inclinan al asistente principal hacia el agente.

## Encontrar tus Skills guardados

Abre **Centro de capacidades → Skills → Míos** para encontrar los Skills guardados para ti. El enlace personal de la descripción de la pestaña **Skills del equipo** abre esta misma lista filtrada. Tus interruptores afectan a tus propias sesiones; la administración del equipo es una acción independiente. Cuando el equipo desactiva un Skill del equipo, su fila indica **Desactivada para el equipo** y tu interruptor aparece desactivado y no se puede pulsar; tu elección vuelve a aplicarse cuando el equipo lo reactiva.

## Elegir una Skill de documentos

En **Documentos y exportación**, las Skills integradas se dividen por finalidad:

| Grupo                        | Uso                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Guías de edición y escritura | Métodos para leer, editar y escribir archivos; las operaciones reales dependen de las capacidades disponibles. |
| Crear documentos básicos     | Nuevos archivos de texto, listas y tablas; no edita las plantillas que hayas subido.                           |
| Exportar informes existentes | Descargar un informe que ya está en Canvas como Word, PDF, PowerPoint o Excel.                                 |

El grupo no concede acceso adicional ni activa funciones que falten. Tus Skills y las del equipo conservan sus grupos y nombres actuales.

En la traza, **Crear nueva presentación** significa que se está creando un PPTX editable a partir del contenido proporcionado. **Editar documento de plantilla** prepara un borrador privado a partir de una plantilla PPTX o DOCX compatible que hayas subido; Word requiere que su capacidad esté activada. Revisa el borrador en Canvas y confírmalo antes de publicar. Elige Word para publicar únicamente el archivo Word; un PDF opcional correspondiente procede de esa misma fuente revisada. Exportar un informe existente de Canvas sigue siendo una acción independiente.

## Encontrar al responsable de otras activaciones

| Necesidad                                                                              | Responsable                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modelo, búsqueda o servicio de imágenes del equipo                                     | Propietario o administrador en **Configuración del equipo → Modelos**                                                                                                                                                                       |
| Conexión del equipo                                                                    | Propietario o administrador en **Centro de capacidades → Conexiones → Conexiones del equipo**                                                                                                                                               |
| Fuente de datos Datarc (elegir y consultar un espacio de trabajo de Datarc en el chat) | Propietario o administrador en **Centro de capacidades → Conexiones → Conexiones del equipo → Servicios integrados**, **Fuente de datos del equipo** del bloque **Datarc**; los miembros siguen necesitando su propia autorización de datos |
| Conexión de Tool de Datarc asignada a un agente                                        | Propietario o administrador en **Centro de capacidades → Conexiones → Conexiones del equipo → Servicios integrados**; después selecciónala en **Qué puede usar** del agente                                                                 |
| Capacidad de licencia                                                                  | Responsable autorizado de licencias                                                                                                                                                                                                         |
| Instrucciones o Skills de un agente creado por un miembro                              | Autor del agente                                                                                                                                                                                                                            |
| Capacidad de plataforma no ofrecida por el producto                                    | Responsable del producto                                                                                                                                                                                                                    |

La página de detalles de un agente muestra primero qué puede hacer, qué se le puede preguntar, quién lo proporciona, con qué permisos trabaja y qué puede cambiar. El estado de verificación, la evidencia de implementación y la disponibilidad de cada responsabilidad (Resultado) están al final de la página en **Detalles técnicos**, contraídos de forma predeterminada, para administradores y creadores. Un Plugin del equipo agrupa herramientas y Skills para que los autores de agentes las seleccionen. Ni una responsabilidad ni un Plugin sustituyen la autorización de funciones, herramientas o datos.

## Administrar Skills del equipo

Los propietarios y administradores abren **Centro de capacidades → Skills** y seleccionan la pestaña **Skills del equipo** bajo el encabezado (**Administrar Skills del equipo** en la tarjeta Skills de la vista general también la abre). Revisa las aprobaciones de uso compartido pendientes y la lista de publicados. Usa la acción ofrecida para compartir, activar, desactivar o eliminar el Skill seleccionado. Antes de desactivar o eliminar uno, revisa cualquier impacto indicado sobre trabajo activo o programaciones. Tus propios Skills siguen en la pestaña **Todos los Skills**, en **Míos**.
