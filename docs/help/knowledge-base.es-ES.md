# Usar la base de conocimientos

Después de añadir material a la base de conocimientos, el asistente puede buscar evidencia pertinente en él al responder una pregunta del chat. Puedes pedirle que busque un documento o tema concreto. Los archivos que solo quieres almacenar, sin buscarlos en los chats, pertenecen a **Biblioteca → Archivos**; después puedes añadir cualquiera a la base de conocimientos.

Al responder a partir de tus conocimientos, el asistente puede usar los nombres de fuentes accesibles, encabezados de sección disponibles y extractos iniciales breves para encontrar material pertinente. Busca cuando la tarea necesita evidencia de apoyo; una vista previa de la fuente no significa que se haya revisado todo el documento.

Al volver a abrir un chat, las referencias de documentos se comprueban con tu acceso actual. Las fuentes revocadas o eliminadas dejan de proporcionar una referencia o nombre de archivo accesibles.

Para añadir un documento compartido a la conversación actual, elige **+ → Elegir de la biblioteca → Materiales del equipo** o **Espacio actual**. Se adjunta una copia de la versión seleccionada al borrador. También puedes pedir al asistente que busque en la base de conocimiento; **Usar en el chat** en los detalles de un archivo subido por ti en el espacio actual inicia una conversación nueva.

## Descripciones y categorías para descubrir fuentes

Abre los detalles de un archivo listo para ver su descripción y categorías para descubrir fuentes. Ayudan al asistente a decidir dónde buscar; no demuestran que se haya revisado todo el archivo. Una persona con permiso para mantenerlo puede escribir una descripción manual, asignar hasta ocho categorías o mantener categorías y alias en el ámbito original del archivo. Las categorías tienen como máximo dos niveles. Usa la búsqueda de categorías cuando la lista inicial no incluya la que necesitas.

Una descripción manual tiene prioridad. Borrarla y guardar restaura cualquier descripción automática que siga siendo válida. Cuando cambie la fuente, revisa y vuelve a introducir una descripción manual desactualizada; el texto anterior no se vuelve a publicar automáticamente. Los borradores sin guardar permanecen intactos mientras se actualiza el estado de generación.

Las descripciones automáticas son opcionales y están desactivadas de forma predeterminada. Un propietario o administrador del equipo puede seleccionar **Descripciones de fuentes** en **Configuración del equipo → Modelos → Asignaciones**. Las nuevas publicaciones de fuentes con búsqueda pueden generar entonces una descripción breve a partir de extractos limitados. Guardar este ajuste no procesa archivos antiguos. Una persona que mantenga el archivo puede elegir explícitamente **Generar descripción** para un archivo publicado actual; esto consume créditos del modelo seleccionado. Si falla la generación, el archivo sigue siendo apto para búsqueda. Actualiza el archivo antes de un reintento explícito, especialmente si se desconoce el resultado de la solicitud anterior al modelo.

En una matriz de documentos, edita una columna y establece su **Propósito para descubrir fuentes** en **Descripción** o **Temas** para reutilizar resultados existentes aptos. Este ajuste no ejecuta la extracción. La reutilización sigue limitada a los permisos y versiones de fuentes de la matriz actual; las celdas editadas o desactualizadas no cumplen los requisitos. No publica el texto de la matriz como descripción manual compartida del archivo.

El asistente recibe un directorio pequeño limitado a las fuentes permitidas para el usuario, espacio y agente actuales. Puede buscar en un directorio de fuentes paginado cuando la cobertura no está clara y leer la evidencia original si la tarea lo necesita. La ausencia de coincidencias no demuestra que no exista un documento o tema. Las tareas no relacionadas no tienen un paso obligatorio de base de conocimientos.

## Distribución de la página

La página de la base de conocimientos tiene cuatro tipos de contenido; selecciona uno para cambiar. Se muestran como pestañas sobre el contenido; en una ventana estrecha se convierten en una fila de botones con desplazamiento horizontal.

- **Archivos**: todos los archivos de la base de conocimientos. Súbelos, búscalos, ábrelos y adminístralos aquí.
- **Matriz de documentos**: coloca varios archivos en una tabla donde cada columna es una pregunta y obtén en cada celda una respuesta con su fuente.
- **Resultados extraídos**: lo que cada tabla de extracción ha extraído de tus archivos.
- **Plantillas**: aquí se crean y administran las plantillas integradas, las guardadas, las de la biblioteca del equipo y las tablas de extracción.

**Añadir conocimiento** en el encabezado funciona desde cualquier vista; cambia a Archivos y abre la ventana de subida.

Cuando las bases de conocimiento están activadas, las cuatro pestañas pasan a ser **Bases de conocimiento / Matriz de documentos / Tablas de extracción / Plantillas**; consulte la sección siguiente.

## Organizar y compartir material en bases de conocimiento

Cuando esta función está disponible, la primera pestaña de Conocimiento es **Bases de conocimiento**. Sin ella, la página funciona como describen las demás secciones de este artículo. Cada base tiene nombre, descripción, ubicación, reglas de acceso y lista de miembros; salvo las predeterminadas del espacio y del equipo, también tiene un propietario. Cada archivo pertenece a una sola base; para cambiarlo de lugar, muévalo.

### Dónde se encuentra una base de conocimiento

- **Mi conocimiento**: solo usted puede usarlo, en todos sus espacios. Cada persona tiene una base predeterminada y puede crear otras. Las bases personales no se comparten; mueva los archivos a una base del espacio o equipo para compartirlos.
- **Espacio actual**: solo se usa en las conversaciones, Agents y matrices de ese espacio. Cada espacio tiene una base con su nombre.
- **Equipo**: se puede usar en todos los espacios del equipo. Cada equipo tiene una base predeterminada.

Las bases predeterminadas están marcadas **Predeterminada**; no se pueden renombrar, cambiar de descripción, eliminar ni transferir, y su audiencia es fija. Los miembros del espacio pueden editar la base predeterminada del espacio (los de solo lectura solo pueden usarla); todos los miembros del equipo pueden usar la del equipo. Quienes las administran pueden dar más derechos a personas concretas mediante la lista de miembros.

Las matrices de documentos aceptan archivos de bases del espacio y del equipo. Cuando estén disponibles las matrices visibles solo para usted, también podrán contener archivos de sus bases personales; consulte «Matrices visibles solo para usted».

### Quién puede usarla y niveles de acceso

Puede usar una base si su opción **Quién puede usarla** le incluye, si figura en su lista de miembros o si es administrador automático. Si concurren varios accesos, se aplica el mayor.

- Una base personal es solo suya. Una base de espacio puede ser **Solo miembros** o estar abierta a **Todos los miembros del espacio**; en este último caso se elige si pueden usarla o editarla por defecto. Una base del equipo puede ser **Solo miembros** o estar abierta a **Todos los miembros del equipo** para usarla.
- La lista puede incluir personas y grupos; una base de equipo también admite espacios y con ello a sus miembros. Una base de espacio solo admite miembros de ese espacio. Al salir una persona del espacio dejan de aplicarse sus entradas en sus bases y se recuperan si vuelve a unirse.
- Los administradores del espacio administran todas sus bases. El propietario y los administradores del equipo administran las bases del equipo y, cuando pertenecen a un espacio, su base predeterminada. No se puede quitar a los administradores automáticos. Su función de equipo no les da acceso a las bases del espacio restringidas a miembros.

Los niveles son **Puede usar** (buscar y citar en conversaciones, Agents y matrices; ver, previsualizar, descargar y comprobar fuentes), **Puede editar** (además, añadir archivos, quitar o eliminar los que añadió, mantener sus descripciones y categorías y volver a procesarlos) y **Puede administrar** (además, gestionar todos los archivos, miembros, audiencia, nombre y descripción).

El propietario es el responsable de la base y no se puede quitar de la lista. Las bases predeterminadas del espacio y equipo no tienen propietario y las gestionan sus administradores automáticos. Solo el propietario o un administrador automático puede transferir la propiedad o eliminar la base. Los miembros de solo lectura del espacio pueden buscar, ver y descargar, pero no añadir ni eliminar archivos de sus bases.

### Buscar y crear bases

La pestaña **Bases de conocimiento** agrupa las bases utilizables en Mi conocimiento, espacio actual y equipo. Cada fila muestra nombre, descripción, audiencia, nivel, número de archivos y última actualización; también indica archivos fallidos. Puede haber nombres repetidos: distíngalos por grupo y descripción.

- Busque bases o nombres de archivo en el cuadro de búsqueda. Para buscar en el contenido de todas las bases accesibles, active **Búsqueda profunda** y pulse Intro; la tabla de resultados muestra la base de cada archivo.
- El menú **⋯** ofrece **Compartir** (o **Quién tiene acceso** si no puede administrar), **Configuración** y **Eliminar base de conocimiento**, según sus permisos.
- El encabezado ofrece **Nueva base de conocimiento** y **Añadir archivos**. Las tablas de extracción y sus resultados están en **Tablas de extracción**; **Plantillas** contiene las plantillas de matrices.

Para crear una base, seleccione **Nueva base de conocimiento**, introduzca un nombre y, opcionalmente, una descripción que ayude al asistente a decidir cuándo buscarla. Elija Mi conocimiento, el espacio actual o el equipo; las ubicaciones no disponibles aparecen con el motivo. Todos pueden crear bases personales; los administradores y miembros del espacio pueden crear bases del espacio, pero los lectores no; solo el propietario y los administradores del equipo pueden crear bases del equipo. Elija la audiencia y pulse **Crear**. Para todos los miembros del espacio, el nivel inicial es usar. La base vacía se abre y puede añadir archivos o elegirlos desde Archivos.

### Página, miembros y configuración

Abra una base por su nombre. La página muestra ubicación, nombre, descripción, audiencia, nivel y última actualización. Si puede editarla aparece **Añadir archivos**; si puede administrarla aparece **Compartir**, y en caso contrario **Quién tiene acceso**. Puede guardar o enviar su dirección, pero abrirla no concede acceso: quien no lo tenga ve el mismo aviso que si no existiera.

- **Archivos** permite buscar, hacer búsqueda profunda, filtrar por estado, tipo y fecha, ordenar, paginar y seleccionar archivos para acciones en lote. No tiene filtro ni columna de ámbito; muestra **Añadido por**.
- **Miembros** muestra audiencia, nivel predeterminado del espacio, lugar de uso y nivel y origen de cada entrada (propietario, automático, directo, grupo o espacio).
- **Configuración** contiene nombre, descripción, propietario, **Transferir propiedad…** y **Eliminar base de conocimiento…**.

Una base vacía ofrece opciones para añadir o elegir archivos a quienes pueden editar; los demás ven a quién consultar. Quien solo puede usarla no ve **Añadir archivos** ni **Compartir**.

Para compartir, abra **Compartir**, elija la audiencia y busque personas o grupos por nombre; una base de equipo también admite espacios. Elija su nivel y pulse **Añadir**. Puede cambiar niveles o quitar entradas; el aviso de retirada ofrece **Deshacer** durante al menos ocho segundos. Los cambios se aplican de inmediato a la siguiente búsqueda. El diálogo muestra cuántas personas pueden usar, editar y administrar. **Copiar enlace** solo copia la dirección y no concede acceso. **Quién tiene acceso** muestra la misma información sin permitir cambios.

En **Configuración**, quienes administran pueden cambiar nombre y descripción. El propietario o un administrador automático puede transferir la propiedad a alguien que ya administre la base; el propietario anterior conserva la gestión mientras siga cumpliendo los requisitos. Las bases predeterminadas y personales no se transfieren. Para eliminar una base, el propietario o administrador automático confirma el número de archivos: estos salen de Conocimiento y dejan de buscarse, pero sus originales permanecen en Archivos. Si algún archivo no puede salir, se conserva la base y se explica el motivo.

### Añadir, mover y citar archivos

**Añadir archivos** desde una base la selecciona por defecto en **Añadir a**; desde la lista se selecciona la base predeterminada del espacio actual. Las opciones se agrupan por ubicación y las no disponibles muestran el motivo. Las comprobaciones del modelo de embeddings, formatos, tamaños, ZIP, Google Drive, cancelación y errores son las mismas que en «Subir archivos».

Para mover archivos, abra los detalles de uno o seleccione varios en **Archivos** y elija **Mover a otra base de conocimiento…**. Elija un destino que pueda editar; el diálogo muestra cuántas personas ganan o pierden acceso. Confirme con **Mover**. Para mover un archivo que añadió necesita poder editar su base actual; para mover uno de otra persona necesita poder administrarla. Se conservan el original, versiones, citas, matrices y resultados de extracción, pero el acceso se calcula con la nueva base. Quien pierda acceso deja de ver nombre y contenido y ve una fuente restringida en las citas.

En **Biblioteca → Archivos**, **Añadir a la base de conocimiento** pide una base y **Ver en la base de conocimiento** abre aquella que contiene el archivo. Al pedir al asistente que añada un archivo, indique la base; si no lo hace o no puede editarla, el asistente preguntará antes de añadir nada.

En los detalles, **Base de conocimiento** enlaza a la base y **Quién tiene acceso** resume la audiencia; **Ver miembros** abre su pestaña. **Mover a otra base de conocimiento…** sustituye a Cambiar visibilidad. Las conversaciones buscan en todas las bases accesibles de Mi conocimiento, espacio actual y equipo, sin elegir una en el chat. Las citas y fuentes de informes respetan el acceso; **Abrir en la base de conocimiento** abre el archivo en su base. La búsqueda global también solo muestra archivos accesibles.

Al abrir Conocimiento por primera vez tras la activación, un aviso explica dónde quedaron los archivos personales, del espacio y del equipo; quién puede verlos no cambia. Los miembros de solo lectura reciben además un aviso de que ya no pueden añadir ni eliminar archivos del espacio. En teléfonos, bases y archivos aparecen como filas, las pestañas se desplazan horizontalmente y los diálogos de varios campos se abren desde abajo. Si más adelante se desactiva la función, los archivos de bases creadas en un espacio o equipo no se pueden buscar ni abrir hasta reactivarla; los de bases predeterminadas y personales siguen disponibles.

## Elegir quién puede ver un archivo

Cuando las bases de conocimiento están activadas, elija una base en **Añadir a** al subir; esa base determina quién puede ver el archivo.

Elige un ámbito de visibilidad al subir:

- **Personal**: solo tú puedes verlo y buscar en él.
- **Espacio**: los miembros del espacio actual pueden buscar en él. Al cambiar de espacio ves el material de ese espacio.
- **Equipo**: todos los miembros del equipo pueden buscar en él. Solo los administradores del equipo pueden subir al ámbito del equipo.

Ser administrador de un espacio no concede permiso de subida para todo el equipo. Pide a un administrador del equipo que añada el conocimiento de equipo.

Los lectores de un espacio pueden leer y buscar en su conocimiento, pero no añadir, cambiar ni eliminar archivos allí, incluidos los que añadieron antes. Sus archivos personales no se ven afectados. Para añadir material, pide a un administrador del espacio que cambie tu rol.

## Subir archivos

1. Ve a **Biblioteca → Base de conocimientos** y selecciona **Añadir conocimiento** arriba a la derecha.
2. La ventana comprueba si el equipo tiene un modelo de embeddings activo. Si indica que no hay ninguno configurado, un administrador del equipo puede usar **Configurar modelo de embeddings**; los demás miembros deben pedirlo a un administrador. Vuelve a la ventana y selecciona **Comprobar de nuevo** después de configurarlo. La subida estará disponible cuando la comprobación sea correcta.
3. Elige un ámbito y arrastra o selecciona un archivo cada vez. Para añadir varios, súbelos individualmente o ponlos en un ZIP. Se admiten PDF, Word, PowerPoint, Excel, CSV, Markdown, TXT, imágenes y ZIP de hasta 200 MB por archivo. Los archivos no admitidos dentro de un ZIP se omiten y el resultado de importación indica el motivo; las carpetas no se importan como archivos.
4. Un mensaje confirma la subida, el archivo aparece en la lista y empieza a procesarse. Cuando su estado sea **Disponible**, los chats podrán buscarlo.

Si eliges un archivo vacío o de más de 200 MB, el diálogo explica qué hacer. Elige otro para continuar.

Para archivos Excel y CSV solo se pueden buscar las primeras 5.000 filas de cada archivo, sumando todas las hojas. Las filas posteriores no se añaden a la base de conocimientos y las respuestas que citen esa tabla indican que solo se usaron las primeras 5.000. Si necesitas todos los datos, divide la tabla en varios archivos antes de subirlos.

## Añadir archivos desde Archivos

En **Biblioteca → Archivos**, la columna **Base de conocimientos** muestra el estado de cada archivo:

- **Añadido · estado**: el archivo está en la base de conocimientos; consulta «Estado del archivo» más abajo para conocer cada estado. Selecciona **Ver en la base de conocimientos**, **Ver progreso** o **Reintentar en la base de conocimientos** para abrirlo allí.
- **Sugerido para la base de conocimientos** o **No añadido**: selecciona **Añadir a la base de conocimientos** y elige una base. Por defecto se selecciona Mi conocimiento, donde solo tú puedes buscar el archivo; elige una base del espacio o del equipo para compartirlo. Si llegaste desde una base donde puedes añadir archivos, esta aparece seleccionada. Las bases donde no puedes añadir aparecen deshabilitadas con el motivo. Una vez añadido, **Ver progreso** en el mensaje lleva directamente al archivo.

Añadir un archivo a la base de conocimientos no lo mueve ni copia. Permanece en Archivos.

La ventana **Añadir a la base de conocimientos** comprueba que haya un modelo de embeddings activo del equipo antes de confirmar. Si falta, sigue las mismas indicaciones de configuración de la ventana de subida; el archivo permanece en Archivos.

Subir a Archivos o adjuntar en un chat solo almacena el archivo; clasificarlo como material a largo plazo no lo añade al conocimiento. Elige **Añadir a la base de conocimientos**, súbelo desde la página de Conocimiento o pide explícitamente al agente que añada un archivo exacto e indica su visibilidad. El agente comprueba tu solicitud original y tus permisos actuales; las solicitudes ambiguas necesitan aclaración. El procesamiento debe terminar antes de que se pueda buscar el archivo. Los ZIP adjuntos en el chat permanecen como un solo archivo y no se descomprimen ni indexan; usa la página de Conocimiento para importar documentos de un ZIP. **Eliminar de la base de conocimientos** conserva el archivo original. Una solicitud antigua no puede volver a añadirlo después de eliminarlo; sí puede hacerlo una nueva solicitud explícita.

Cuando se revisa un archivo en **Archivos**, la base de conocimientos conserva la versión añadida anteriormente e indica si hay una más reciente. En **Archivos**, selecciona **Añadir versión N** para añadir la nueva versión al ámbito deseado. Comprueba que esté lista antes de eliminar la entrada anterior si ya no quieres que aparezca en búsquedas.

## Estado del archivo

Después de que el equipo cambie su modelo de embeddings, la vista Archivos muestra un aviso del índice del equipo mientras se actualiza o si falló la última actualización. Es independiente del estado de procesamiento de cada archivo. Si falla, un propietario o administrador del equipo puede seleccionar **Revisar y reintentar** para inspeccionar y confirmar el destino; los demás miembros deben contactar con un administrador. El aviso se oculta si no hay ninguna actualización pendiente.

| Estado     | Significado                                                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subiendo   | El archivo aún se está transfiriendo.                                                                                                                                                          |
| En cola    | Espera a ser procesado; puede tardar si llegan muchos archivos.                                                                                                                                |
| Procesando | Se lee y organiza el contenido; los archivos grandes o escaneados tardan más.                                                                                                                  |
| Disponible | Terminó el procesamiento y los chats pueden buscarlo.                                                                                                                                          |
| Fallido    | El procesamiento no terminó. Pasa el cursor por el estado para ver el motivo; si puedes administrar el archivo, usa el botón de reintento de al lado o ábrelo para ver el motivo y reintentar. |

**Disponible** significa que se puede buscar el contenido básico; los resultados de extracción de campos de tabla pueden aparecer más tarde. No garantiza que la vista previa del original pueda abrirse en ese momento. Cuando la página muestra el estado de la fuente, la lista muestra primero **En pausa para tareas nuevas**, **Comprobación de fuente no disponible** o **Fuente sin comprobar**; pasa el cursor para ver cuándo se comprobó por última vez.

Si falla un archivo, sigue el mensaje:

- **Este formato de archivo no es compatible**: conviértelo a uno de los formatos anteriores y vuelve a subirlo.
- **No se encontró texto que se pueda buscar**: comprueba si está vacío o solo contiene imágenes sin texto.
- **El procesamiento se interrumpió** o **El procesamiento agotó el tiempo**: selecciona **Reintentar**. Para archivos muy grandes, divídelos antes de subirlos.
- **El servicio de procesamiento no está disponible temporalmente**: vuelve a intentarlo más tarde. Si sigue fallando, contacta con un administrador del equipo.
- **No se encontró el archivo original durante el procesamiento**: pide primero a quien lo subió o a un administrador que lo restaure. Si puedes administrarlo, tras restaurarlo usa el botón de reintento junto al estado, **Reintentar análisis** en el menú Más de la fila o **Reintentar** en sus detalles. Bowra comprueba primero que pueda encontrar el original; si sigue ausente, no comienza el procesamiento y pide restaurarlo o volver a subirlo. Tras un reintento correcto se cierran los mensajes de fallo anteriores de ese archivo.

## Buscar archivos

- Usa el ámbito sobre la lista para cambiar entre Personal, Espacio y Equipo. Es el filtro **Ámbito** de la barra de herramientas (en un teléfono, en **Filtros**). Espacio muestra su nombre actual y una nota breve sobre quién puede buscar en él.
- Si el filtro **Ámbito** ofrece **Todos**, enumera a la vez los archivos personales, del espacio actual y del equipo en los que puedes buscar; la columna **Ámbito** indica a dónde pertenece cada uno. La página recuerda el último ámbito elegido; la primera vez muestra el espacio actual.
- Escribe en el cuadro de búsqueda para buscar archivos por nombre.
- Activa **Búsqueda profunda** y pulsa Intro para buscar contenido de archivos dentro del ámbito actual. La nota junto al cuadro indica cuántos archivos se encontraron y en qué ámbito; cada resultado muestra el pasaje coincidente y su ubicación (página, sección o párrafo). En un teléfono no hay espacio para el pasaje, por lo que cada resultado indica dónde está la coincidencia, por ejemplo «Página 3 · Coincidencia».
- Si la búsqueda profunda no encuentra nada, prueba otras palabras, usa el botón para buscar en otro ámbito o selecciona **Buscar por nombre de archivo** para desactivarla.
- Filtra por estado, tipo y fecha de subida y cambia el orden cuando la página lo ofrezca. Cada botón de filtro muestra lo seleccionado; para quitar un grupo completo, abre su menú y elige **Borrar estado** o **Borrar tipo**.
- Cuando se seleccionan dos o más condiciones (la palabra clave, cada estado, cada tipo y la fecha cuentan por separado), se enumeran bajo la barra. Quítalas una a una con × o elige **Borrar todo**. El ámbito no aparece en esa lista.
- En un teléfono, **Filtros** abre un panel inferior con los grupos Ámbito, Estado, Tipo y Fecha. Las elecciones se aplican inmediatamente; selecciona **Mostrar N archivos** para volver a la lista. La ordenación y **Búsqueda profunda** permanecen en la barra.
- Tras una subida correcta, la lista cambia al ámbito de destino (permanece en **Todos** si ya lo estabas viendo), borra búsqueda y filtros y muestra la primera página ordenada por subida más reciente, para que no tengas que buscar el archivo. Si los archivos de un ZIP siguen procesándose, selecciona **Volver a la lista de archivos** para seguir su estado. Cuando termine, selecciona **Listo**; la lista se actualiza igual.

Si la dirección de la página cambia al buscar y filtrar, recuerda búsqueda, filtros, orden, página y archivo abierto: el botón Atrás vuelve a los resultados anteriores y actualizar conserva la posición. Enviar la dirección a un compañero solo muestra los archivos a quien ya tiene acceso; no concede permisos.

Cuando la página recuerda así la dirección, la lista también admite teclado completo: pulsa Tab para llegar a un filtro e Intro para abrirlo; usa las flechas para elegir una opción, Espacio para seleccionarla y Esc para cerrar el menú. Seleccionar y abrir son acciones independientes: pulsa Espacio en una fila para seleccionar el archivo e Intro en su nombre para abrir sus detalles.

## Detalles del archivo

Selecciona un archivo de la lista para abrir sus detalles: estado, visibilidad, quién lo subió, hora y tamaño.

- Cuando está disponible, selecciona **Usar en el chat** para iniciar un chat nuevo con el archivo adjunto. Se ofrece para archivos que subiste en el espacio actual; los demás siguen buscándose automáticamente en los chats.
- Si se ha citado en chats, el número de citas aparece bajo su nombre.
- Al abrir un archivo desde resultados de búsqueda profunda, el pasaje coincidente aparece primero y resaltado.
- En una matriz de documentos, **Ver fuente** en una celda abre los detalles en la misma página con el pasaje citado primero; ciérralos para volver a la matriz.
- Un archivo en procesamiento muestra su progreso; puedes cerrar los detalles y el procesamiento continúa. Si falló, los detalles explican por qué y puedes **Reintentar** allí mismo.
- Si tienes permiso, también puedes cambiar la visibilidad, extraer el archivo a una tabla o eliminarlo desde los detalles.
- Si no se puede abrir la vista previa, los detalles explican por qué. Cuando aparezca **Reintentar vista previa**, puedes hacerlo sin cerrarlos. Si el contenido se puede leer pero no mostrar en ese momento, puedes descargar el original. Si no tienes acceso o ya no se puede acceder al archivo, comprueba tus permisos o contacta con quien lo administra.

## Comprobar la fuente y restaurar el original

Cuando los detalles ofrezcan **Comprobación de fuente**, selecciona **Comprobar fuente** para ver el estado actual del original y su índice. La comprobación no se repite sola; selecciona **Comprobar de nuevo** para obtener un resultado actualizado. Tiene tres partes:

- **Archivo original**: aunque se encuentre, eso no demuestra que coincida exactamente con el contenido indexado. Si la comprobación terminó normalmente pero no se encontró, contacta con quien lo subió o con un administrador. Si no se puede comprobar ahora, puede haber un problema de almacenamiento, red o acceso; esto por sí solo no significa que se haya perdido.
- **Índice**: el número de fragmentos coincide con el registro y se puede leer una muestra. No garantiza que todo el texto esté completo ni que se pueda comprobar cada cita.
- **Correspondencia con la fuente**: si indica que el índice no se ha verificado frente al original actual, aún no se puede demostrar que provenga de ese original. Comprueba cada cita con el texto de la fuente.

Comprobar no vuelve a procesar el archivo; comprueba de nuevo cuando cambie. La página también puede indicar si se puede usar para tareas nuevas. Si el original no está disponible temporalmente, los resultados usan el índice verificado antes e incluyen un aviso. Si el archivo está en pausa para tareas nuevas, sigue primero la explicación de los detalles en lugar de volver a ejecutar la matriz.

Si puedes administrar el archivo y la página ofrece acciones de recuperación:

- **Restaurar original**: elige un archivo con exactamente el mismo contenido que el original. Se vuelve a comprobar después de restaurarlo; no se vuelve a procesar ni consume créditos de modelo.
- Si el contenido es diferente, súbelo como archivo nuevo cuando se indique. Se conservan el archivo anterior y sus citas anteriores.
- **Volver a analizar y verificar**: procesa de nuevo el original y reconstruye el contenido que se puede buscar. Puede consumir créditos; lee primero la explicación de la página.

Si una fuente cambia mientras se ejecuta una tarea, los resultados nuevos relacionados pueden pausarse. Tus ediciones manuales y marcas de comprobación se conservan. Si no se puede acceder brevemente al original pero aún se puede usar contenido verificado antes, los resultados llevan un aviso. El aviso no significa que se haya comprobado el texto de la fuente.

## Reconstruir varios archivos

Cuando la página ofrezca **Reconstruir archivos seleccionados…**, selecciona los archivos que puedas administrar en la página actual de la lista y elige la acción. Revisa el número de archivos, su tamaño y la nota de uso del modelo y confirma. Cada lote admite hasta 20 archivos y 100 MB en total, procesados uno a uno. Solo reconstruye el contenido con búsqueda; no vuelve a extraer tablas.

El progreso se muestra en un lugar de la página en vez de un mensaje por archivo. Después de actualizar aún puedes ver tus tareas en el equipo y espacio actuales. Si una tarea se interrumpe, restaura el acceso o corrige primero el problema de la fuente y selecciona **Comprobar acceso y reanudar**; Bowra no sigue reintentando por sí solo. Después de **Detener archivos restantes**, un archivo ya iniciado aún puede terminar y las solicitudes al modelo ya enviadas pueden consumir créditos.

Los valores y citas anteriores de la matriz no se recalculan automáticamente cuando una fuente tiene problemas. Si pierdes acceso a un archivo, se ocultan su nombre, texto fuente y valores de matriz; vuelven a aparecer al restaurarse el acceso.

## Hacer las mismas preguntas a muchos archivos con una matriz de documentos

1. Selecciona **Matriz de documentos**, después **Nueva matriz**, y elige los archivos que incluir. También puedes seleccionar varios en Archivos y elegir **Abrir como matriz**.
2. Añade una columna de pregunta (por ejemplo «¿Cuál es el importe del contrato?»), y ejecútala. Basta con escribir la pregunta: el nombre se basa en ella y el tipo inicial es una columna de pregunta. Puedes cambiar ambos o seleccionar **Pedir sugerencia a la IA**. Si los botones no están disponibles, debajo se explica el motivo. Cada fila es un archivo y cada celda su respuesta.
3. Selecciona una celda para ver la respuesta y su fuente. Puedes editarla o marcarla como comprobada; **Ver fuente** abre los detalles del archivo en la misma página con ese pasaje primero. La ubicación indica la página en PDF y presentaciones, o el párrafo en Word, Excel, Markdown y archivos sin páginas fijas. Si no se encuentra la cita no se muestra ubicación. El panel indica mientras se carga el pasaje y, si falla, ofrece **Reintentar**; algunas celdas antiguas pueden mostrar una página estimada por IA: vuelva a ejecutarlas para localizarla en la fuente.
4. Las ejecuciones usan créditos según la longitud del documento; ves una estimación antes de empezar.

Por defecto, una matriz admite hasta 20 columnas y 500 archivos; si supera el límite, el mensaje muestra el máximo vigente y el número actual. El nombre de una columna no puede estar vacío ni repetir otro de la misma matriz; las diferencias solo en espacios iniciales o finales o caracteres de ancho completo y medio cuentan como el mismo nombre. La lista muestra el origen de las filas, archivos × columnas, última ejecución y creador.

### Cambiar una matriz creada

Hágalo en un ordenador; en un teléfono solo se puede consultar la matriz.

- **Añadir archivos**: pulse **Añadir archivos** debajo de la tabla y busque por nombre. Aparecen agrupados por espacio y equipo; los que ya están en la matriz, los personales y los que aún se procesan muestran por qué no se pueden añadir. Los archivos personales solo se pueden añadir a matrices visibles solo para usted cuando estén disponibles. Puede añadir hasta 100 cada vez. Los nuevos aparecen como **Sin ejecutar**; **Ejecutar** procesa solo celdas sin ejecutar o fallidas y conserva los resultados existentes.
- **Quitar archivos**: elija **⋯ → Quitar de la matriz…** en una fila o seleccione varias y pulse **Quitar de la matriz**, hasta 100 cada vez. La confirmación indica cuántas celdas se eliminan y cuántas estaban editadas o verificadas. Los archivos permanecen en la base y pueden volver a añadirse; las ejecuciones en curso los omiten.
- **Cambiar nombre**: pulse el nombre de la matriz o **⋯ → Cambiar nombre**. Escriba uno no vacío y pulse Intro para guardar o Esc para conservar el anterior.
- **Eliminar matriz**: elija **⋯ → Eliminar matriz…**. La confirmación muestra cuántos resultados se eliminan; las ejecuciones en curso se detienen y los créditos usados no se reembolsan. Los archivos no se eliminan.

Los miembros del espacio pueden añadir archivos, renombrar y quitar archivos sin celdas editadas o verificadas. Para quitar los demás o eliminar la matriz se necesita al creador o un administrador del espacio o equipo. También se pueden deshacer antes las ediciones y verificaciones de las celdas.

### Matrices visibles solo para usted

Cuando esta función esté disponible, al crear una matriz elija **Quién puede verla**:

- **Miembros del espacio** (predeterminado): pueden encontrarla y abrirla; cada fila respeta su acceso al archivo.
- **Solo yo**: solo usted puede verla y usarla, ni siquiera los administradores del espacio o equipo. Puede seleccionar sus archivos personales y la matriz muestra **Solo yo**.

Si selecciona archivos personales y elige **Abrir como matriz**, la visibilidad inicial es **Solo yo** porque esos archivos no pueden incluirse en matrices visibles para el espacio. Al cambiar a **Miembros del espacio**, un aviso pide volver a **Solo yo** o mover primero los archivos al espacio actual.

El creador puede cambiar la visibilidad desde **⋯** en un ordenador y confirmar. Al hacerla privada, se indican los miembros que editaron, verificaron o ejecutaron: sus cambios se conservan, pero ya no pueden abrirla. Espere a que terminen las ejecuciones de otros miembros y cambie a «Ninguna» la finalidad de descubrimiento de fuentes de las columnas antes de hacerla privada. Para compartirla con el espacio, quite primero los archivos personales que el aviso enumera.

Las matrices privadas no permiten descubrimiento de fuentes y sus plantillas no pueden incluir archivos personales; el aviso indica cuáles quitar. Sus ejecuciones cuentan para el límite simultáneo del espacio. Si elimina su cuenta, también se eliminan sus matrices privadas con sus celdas, ejecuciones e historial; las visibles para el espacio permanecen. Si después se desactiva la función, las matrices privadas existentes siguen siendo privadas y conservan sus archivos personales, pero ya no se pueden crear ni cambiar de visibilidad.

### Ejecutar y volver a ejecutar

**Ejecutar** procesa las celdas que no se han ejecutado o fallaron, conservando los demás resultados. Con **▾** elija **Ejecutar solo las que no han terminado**, **Volver a ejecutar solo las desactualizadas** (cambió la pregunta o la versión del archivo), **Volver a ejecutar solo las fallidas**, **Probar primero con 3 archivos…** o **Volver a ejecutar todas…**. La prueba procesa los tres primeros archivos con celdas pendientes para que pueda revisar y ajustar las preguntas. No está disponible si hay tres archivos pendientes o menos, porque equivaldría a ejecutar solo las celdas pendientes; tampoco lo está mientras haya celdas en ejecución o cuando todas hayan terminado. Volver a ejecutar todo conserva celdas verificadas o editadas a mano; para ejecutar una verificada, deshaga primero la verificación o abra la celda y elija **Volver a ejecutar celda**. El menú de cada columna permite ejecutar solo esa columna con las mismas reglas.

La confirmación muestra celdas y créditos estimados por columna, lectura de documentos compartida, coste adicional de comprobación cruzada, total, saldo, tiempo estimado y proporción del archivo más largo. Puede salir durante la ejecución. **Probar primero con N archivos** limita la ejecución y el coste mostrado. En una celda abierta, **Volver a ejecutar celda** y **Reintentar celda** muestran un coste aproximado; se ejecutan inmediatamente, sin confirmación, y sustituyen valores editados o verificados.

Las celdas fallidas por tiempo de espera, error temporal del modelo o interrupción se reintentan una vez automáticamente tras esperar entre medio minuto y un minuto. Los intentos fallidos no consumen créditos; un reintento satisfactorio se cobra normalmente. Si falla la mayoría de llamadas, no se reintenta automáticamente y el resumen indica por qué; vuelva a ejecutar las fallidas más tarde. Una respuesta del modelo que no se pudo leer ya consumió créditos y no se reintenta automáticamente.

### Revisar resultados

La barra muestra **Verificadas x / y** para las celdas visibles. Busque nombres o respuestas, filtre por estado o por valores de una columna y ordene por archivo o columna; las filas sin valor quedan al final. Los estados incluyen Sin verificar, Editada, Baja confianza, Discrepancia de comprobación cruzada, Fallida y Desactualizada. Baja confianza significa menos del 70 % o que no se encontró la cita; una discrepancia indica que las dos extracciones difieren. Los filtros admiten operadores según el tipo de dato y «está vacío».

La dirección conserva búsqueda, filtros y orden al volver o recargar y permite compartir esa vista; quite el filtro o pulse Esc para volver a ver todas las filas. Las filas de archivos que no puede ver se ocultan al filtrar.

**Marcar columna como verificada…** verifica de una vez las celdas terminadas y actuales, incluidas las editadas a mano y las filas ocultas por filtros. No marca celdas sin terminar, fallidas o desactualizadas; la confirmación indica cuántas y el resultado explica las omitidas. Abrir una celda muestra la pregunta completa y **Historial**, con las 50 entradas más recientes de ediciones, verificaciones, extracciones y reintentos, sus autores y fechas. Registra acciones, no valores anteriores; los cambios previos a esta función no tienen historial y al quitar un archivo se elimina el historial de sus celdas. Los miembros pueden verificar; los lectores pueden consultar progreso, filtros, orden e historial. En teléfono solo se muestra el progreso.

### Exportar a Excel

En un ordenador, pulse **Exportar a Excel** para descargar un libro con el nombre de la matriz y pestañas y encabezados en el idioma de la interfaz. **Respuestas** contiene una fila por archivo y una columna por pregunta; números, fechas y respuestas sí/no son valores de hoja de cálculo. Las respuestas verificadas son verdes y las editadas a mano sin verificar son amarillas. **Fuentes** contiene archivo, pregunta, respuesta, estado, confianza, ubicación cuando se conoce y cita. **Acerca de** indica nombre, fecha, autor, número de celdas ocultas y significado de estados.

Solo se exporta lo que puede ver: los archivos inaccesibles aparecen como «Sin acceso» sin sus valores. El texto se guarda como texto, incluso si parece una fórmula; lo que supera 32.000 caracteres se corta y marca como truncado. Todos los roles del espacio, incluidos los lectores, pueden exportar; el botón no aparece en teléfonos. El archivo refleja la matriz en el momento de exportar y no se actualiza después.

### Leer los estados de una matriz

- **Sin ejecutar**: la pregunta aún no se ha procesado.
- **Procesando**: la tarea está en curso.
- **Fallido**: abre la celda para ver el motivo y decidir si reintentar. Los fallos temporales, como los tiempos de espera, ya se reintentaron una vez automáticamente.
- **No se extrajo ningún valor**: se procesó la pregunta pero no se extrajo un resultado. Comprueba el texto de la fuente; esto no demuestra que falte la respuesta en el archivo.

Una matriz agrupa sus tareas en un resumen; expande **Historial de ejecución** para ver cada una. Al volver a abrir una matriz terminada no se muestran otra vez los mensajes antiguos de éxito. Si algo falló, el resumen conserva el número de elementos que requieren atención; expándelo y selecciona **Ver fallidos**. Para nombres de columna largos, haz clic o enfoca el encabezado con el teclado para leer toda la pregunta; también aparece al abrir una celda. En un teléfono, toca una celda para ver sus detalles y ciérralos para volver a la matriz.

Después de cambiar de espacio, la matriz vuelve a comprobar tu acceso en el espacio actual. Si no está disponible allí, vuelve a la lista y elige otra o regresa al espacio original; una vez restaurado el acceso, selecciona **Reintentar**.

Un conjunto de columnas de preguntas que usas con frecuencia se puede **guardar como plantilla** con **Guardar como plantilla** en la parte superior de la matriz y después incorporar con **Usar como matriz** en Plantillas para añadir todas las columnas de una vez. Las plantillas que creas se pueden enviar a la biblioteca del equipo con **Publicar en la biblioteca del equipo**, para que miembros de otros espacios del equipo usen **Copiar a mi espacio**. Solo se publican las columnas de preguntas; los archivos y respuestas nunca salen de tu espacio.

## Convertir campos de archivos en una tabla mediante tablas de extracción

Cuando tengas archivos similares (por ejemplo, estados de resultados mensuales o contratos), crea una **tabla de extracción** que enumere los campos que quieres obtener (por ejemplo, ingresos y beneficio neto). Cada archivo añadido se extrae en una fila con esos campos. Puedes ver los resultados en la base de conocimientos y consultarlos directamente en el chat.

1. En la base de conocimientos, selecciona **Plantillas**, después **Nueva plantilla**, y elige **Tabla de extracción (extraer al subir)**. Describe los campos en una frase, revísalos y guarda.
2. Selecciona **Extraer a tabla** en los detalles del archivo o en el menú Más de la lista y responde «¿A qué tabla debe extraerse este archivo?». También puedes seleccionar varios archivos y extraerlos juntos. Al subir un Excel puedes elegir la tabla directamente en «Tabla de extracción».
3. Al terminar, abre **Resultados extraídos**. Cada celda enlaza con el texto de la fuente y muestra su ubicación como en una matriz de documentos.
4. Para dejar de extraer un archivo, selecciona **No extraer** en **Extraer a tabla**. El archivo sigue disponible para búsqueda de texto completo.

Solo ves resultados extraídos de archivos que puedes leer; los archivos personales de otros miembros no aparecen en Conocimiento ni en el chat.

La extracción entra en cola dentro de una cuota diaria, por lo que puede tardar si hay muchos archivos. La vista **Plantillas** contiene plantillas de columnas reutilizables para matrices y tablas de extracción que obtienen campos al subir archivos. Cuando las bases de conocimiento están activadas, las tablas de extracción y sus resultados están en **Tablas de extracción**, donde puedes crear una con **Nueva tabla de extracción**; **Plantillas** contiene solo plantillas de matrices.

## Ver fuentes en respuestas e informes

Para un archivo listo que subiste en el espacio actual, abre sus detalles y selecciona **Usar en el chat**. Bowra comprueba el original y prepara el adjunto antes de abrir el chat nuevo. Si el archivo ya no está disponible, restaura el original y vuelve a intentarlo.

Cuando una respuesta o informe usa documentos de la base de conocimientos, la frase correspondiente lleva un número de cita. Ábrelo para comprobar el texto de la fuente.

### En un chat

Cuando está disponible la lectura directa de conocimientos, el asistente que gestiona la tarea puede consultar documentos y continuar su otro trabajo. Aún puedes elegir explícitamente un agente de investigación. Si búsquedas repetidas no encuentran evidencia nueva, deja de buscar y explica la laguna; esto no significa que la base esté vacía.

Cuando una respuesta usa contenido de la base de conocimientos, la frase lleva un marcador de cita con un icono pequeño de documento. Su número continúa la misma secuencia que las citas de datos.

- Selecciona el marcador para expandir bajo la frase una tarjeta de fuente con nombre, ubicación (página, sección o párrafo) y pasaje, con la parte relacionada resaltada. Selecciona otra vez el marcador o **×** para cerrarla. Un marcador dentro de una tabla abre la tarjeta debajo de ella. Las tarjetas se pueden abrir cuando termina la respuesta.
- Selecciona **Abrir en la base de conocimientos** para abrir los detalles con el pasaje citado primero. Si se eliminó el archivo o no tienes acceso a su espacio, la página muestra un aviso de que no se pudo abrir.
- Si se volvió a procesar y el pasaje citado ya no existe, la tarjeta indica que se actualizó la fuente; abre la base para ver el contenido más reciente.
- Si no tienes acceso al archivo, el marcador aparece atenuado y solo indica que la fuente está restringida, sin nombre ni contenido. Si se eliminó, indica que ya no está disponible.
- Si se volvió a procesar pero el pasaje aún se puede leer, la tarjeta indica que procede de un procesamiento anterior. No se sustituye automáticamente por otro pasaje.

### En un informe

- Pasa el cursor sobre un número de cita en el cuerpo para ver nombre, ubicación y pasaje. Selecciona **Abrir en la base de conocimientos** para ir al archivo con el pasaje citado primero.
- En **Fuentes de datos** al final del informe, las entradas de la base también muestran nombre, ubicación, extracto y enlace para abrir el archivo.
- Lo que puedes ver depende de tu propio acceso, no del acceso de quien escribió el informe. Si se comparte, los compañeros sin acceso al archivo solo ven **Fuente restringida** y «Solo los miembros con acceso pueden ver esta fuente», sin nombre ni texto.

### Cuando no se puede comprobar una fuente en ese momento

Cuando una respuesta o informe avisa de que algunos originales no están disponibles temporalmente, el resultado usa contenido verificado antes; comprueba las conclusiones cuando vuelvan a estar accesibles. Esos avisos en el cuerpo se guardan con el informe; consérvalos al exportarlo completo. Al volver a abrir una cita se lee el texto con tu acceso actual; sin acceso no puedes verlo mediante la cita.

## Eliminar archivos

Eliminar desde los detalles surte efecto en cuanto confirmas y no se puede deshacer. Al eliminar archivos seleccionados de la lista o desde el menú de fila, después de confirmar aparece arriba un mensaje con **Deshacer** durante al menos 8 segundos; elígelo para que no se eliminen y permanezcan en la lista. El material eliminado deja de buscarse en los chats.

## Problemas al subir

El diálogo indica por qué no se subió un archivo. Permanece abierto y conserva el ámbito elegido.

Si cualquiera de las ventanas no puede confirmar que la base de conocimientos esté lista, selecciona **Comprobar de nuevo**. Si sigue fallando, pide a un administrador del equipo que revise los ajustes de modelos. No se sube ni añade ningún archivo mientras la comprobación no se resuelva.

- **«No se puede añadir a la base de conocimientos»**: el formato no es compatible. El diálogo enumera los formatos admitidos; puedes exportarlo a PDF y subirlo.
- **«La subida se interrumpió durante la transferencia»**: la conexión se cortó a mitad, normalmente porque la puerta de enlace de la red de la empresa limita el tamaño. Si los archivos pequeños funcionan pero los grandes siempre fallan, pide al administrador del despliegue que aumente el límite. Si ocurrió una sola vez, selecciona **Reintentar** para subir el mismo archivo.
- **«Falló la conexión de red»**: falló antes de enviar ninguna parte del archivo. Comprueba la conexión y selecciona **Reintentar**.

Puedes seleccionar **Cancelar subida** para detener una subida en curso.

Si una subida no puede confirmar tu información de inicio de sesión, el diálogo muestra un fallo en vez de cargar indefinidamente. Selecciona **Volver a cargar información de inicio de sesión** para leerla de nuevo. La subida permanece no disponible hasta confirmar tu identidad; este mensaje por sí solo no significa que te falte acceso al espacio.

Si no se encuentra evidencia pertinente después de una búsqueda limitada, la respuesta explica qué queda sin verificar. No significa que la base esté vacía. Puedes proporcionar un nombre de documento o una pregunta más concreta para acotar la búsqueda.

En colecciones grandes, las fuentes recientes con descripciones o categorías mantenidas tienen prioridad en las sugerencias iniciales del asistente. Puede usar el directorio para encontrar otros archivos por nombre de categoría; que falte una sugerencia no significa que el archivo no esté disponible.

## Cuando cambian las fuentes durante una conversación

Si se elimina o vuelve a analizar una fuente, o cambia tu acceso, las preguntas posteriores en la misma conversación pueden continuar. Las búsquedas nuevas solo usan las fuentes aún disponibles. El contenido que el asistente ya leyó antes puede seguir teniéndose en cuenta y las respuestas anteriores permanecen. Comprueba cualquier hecho procedente de la fuente modificada e inicia una conversación nueva si ese contenido debe excluirse por completo.

## Cuando cambian las fuentes durante una tarea en pausa

Si una tarea que espera tu respuesta informa **Las fuentes de conocimiento cambiaron**, cambió una fuente que esa tarea leyó. Inicia una conversación nueva y pregunta de nuevo usando las fuentes disponibles actualmente. Los cambios en una fuente, su descripción o tu acceso pueden hacer que el contexto anterior no se pueda usar. El asistente comprueba las fuentes actuales antes de continuar con ellas. El mismo estado se muestra después de actualizar o reproducir el chat.

Al cambiar la visibilidad de un archivo añadido por otra persona, debes indicar un motivo de al menos 10 caracteres.
