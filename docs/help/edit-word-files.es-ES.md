# Editar archivos Word en Resultados

La disponibilidad depende de esta instalación. Si no aparece la entrada, pregunte al administrador si está habilitada.

Cuando vea un archivo Word (.docx) en **Resultados**, verá sus páginas maquetadas. Si puede modificarlo, aparece **Editar** encima de la vista previa y puede cambiar el texto de los párrafos principales y las celdas de tablas sin descargarlo.

## Ver un archivo Word

- La primera vez que se abre una versión hay que crear sus páginas. Hasta que estén listas se muestra la vista de lectura con «Renderizando las páginas…» encima; después las páginas la sustituyen.
- Si no se pueden crear las páginas, permanece la vista de lectura y puede seguir leyendo y descargando el archivo.

## Quién ve Editar

**Editar** solo aparece si puede guardar una nueva versión del archivo:

- es propietario de la conversación y puede escribir en su espacio;
- el archivo se entregó en esta conversación o usted lo subió. Los documentos de plantilla no tienen **Editar**.

Si falta el botón, usted no puede modificar archivos en esta conversación. Para editar desde un teléfono, consulte «Editar en un teléfono» más abajo.

## El diseño del editor

**Editar** abre el editor en vista completa.

- **Barra superior**: nombre del archivo, estado de guardado (como «Editando · basado en la versión 2»), **Descartar cambios**, **Guardar como nueva versión** (**Guardar como archivo nuevo** para una subida) y **Dejar de editar**; después de guardar también aparece **Seguir editando**.
- **Barra de herramientas**: deshacer, rehacer, zoom (ajustar página / 100 % / 150 %), selección actual, acciones disponibles (como **Deshacer este cambio** o **Descargar archivo**) y una breve indicación.
- **Esquema a la izquierda**: encabezados del documento, cada uno con su nivel y página; un punto marca los que tienen cambios sin guardar debajo. Seleccione un encabezado para ir a él. En una ventana estrecha con un panel abierto se oculta el esquema; **Esquema** en la barra de herramientas vuelve a abrirlo.
- **Barra de iconos a la derecha** con tres paneles cerrados de forma predeterminada. Al abrir uno se reserva espacio junto a las páginas en vez de cubrirlas:
  - **Cambios**: todos los cambios, por página, cada uno con su propia opción de deshacer.
  - **En esta página**: párrafos, celdas y elementos que no se pueden editar aquí, en orden de tabulación. Con teclado o lector de pantalla puede elegir elementos de esta lista.
  - **Atajos**: las teclas disponibles durante la edición y consejos.

El editor de PowerPoint en un ordenador usa el mismo diseño, con una lista de diapositivas a la izquierda en lugar del esquema: los botones de guardado están en la barra superior, los cambios en **Cambios**, los elementos editables en **En esta página** y las indicaciones en la barra y **Atajos**. En un teléfono, la barra de guardado de PowerPoint muestra «N sin guardar · Ver cambios»; púlsela para abrir **Cambios**. Para editar una presentación, consulte [Diseño de la página de conversación](conversation-workbench.es-ES.md).

## Cambiar texto

1. Pulse una vez un párrafo o celda de tabla para seleccionarlo; después vuelva a pulsar, presione Intro o escriba para modificarlo en la página. También funcionan métodos de entrada como Pinyin. Tab recorre los párrafos y las celdas en orden y continúa en la página siguiente.
2. En un párrafo, Intro termina la edición, Mayús+Intro añade un salto de línea y Esc conserva el cambio y vuelve a la selección; pulse Esc de nuevo para anularla. Aquí no se puede iniciar un párrafo nuevo.
3. Un cambio corto aparece de inmediato dentro del párrafo. Si añade una línea, el párrafo se marca «Sin guardar · número · añade una línea» y el texto nuevo aparece en una tarjeta en el margen derecho; al guardar se redistribuyen las páginas y el texto inferior se desplaza. En una ventana estrecha o con un panel abierto solo permanece el número y el texto aparece en **Cambios**.
4. Si algunos párrafos no se encuentran en las páginas, el editor lo indica y puede cambiarlos en **En esta página**.
5. Pulse ⌘Z (Ctrl+Z en Windows) para deshacer el último cambio y ⇧⌘Z (Ctrl+Y en Windows) para rehacerlo; Re Pág / Av Pág (fn+↑ / fn+↓ en un portátil Mac) cambia de página; ⌘S (Ctrl+S en Windows) guarda.

El texto que modifica se muestra con la fuente del navegador, que difiere ligeramente del diseño final; las páginas nuevas después de guardar son las definitivas. No se puede eliminar ni añadir contenido generado en un párrafo, como números de página, índices o referencias.

## Qué no se puede editar aquí

No se puede cambiar lo siguiente. Al seleccionar uno, la barra de herramientas indica «No se puede editar aquí» y explica el motivo; **En esta página** también lo muestra. **Descargar archivo** permite modificarlo en Word:

- encabezados y pies de página;
- notas al pie y al final;
- párrafos con control de cambios (acéptelos o rechácelos primero en Word);
- contenido generado que atraviesa varios párrafos;
- texto de controles de formulario;
- texto de cuadros de texto;
- las partes de una celda combinada posteriores a la primera (edite la primera parte).

Si todo el documento tiene control de cambios activado, restringe la edición o tiene firma digital, no se puede editar aquí. El editor explica por qué y ofrece tres opciones: **Descargar archivo** y editarlo en Word (con el control activado se conservan los cambios registrados); **Referenciar el archivo completo** e indicar en el chat qué cambiar para que lo haga la IA; o **Dejar de editar**.

## Guardar

- Seleccione **Guardar como nueva versión**. Cada guardado crea una versión y las anteriores se pueden descargar desde el **Historial de versiones**. Cada archivo conserva sus tres versiones más recientes; si al guardar deja de conservarse una anterior, el estado indica cuál antes de guardar.
- Después de guardar, las páginas se crean de nuevo a partir de la nueva versión; hasta que estén listas se muestran sus cambios tal como están. Seleccione **Seguir editando** para continuar en la versión nueva o **Dejar de editar** para volver a la página anterior.
- Guardar un archivo subido crea uno nuevo llamado «nombre original (edited).docx» y deja intacta la subida; los guardados posteriores añaden versiones al archivo nuevo. Si ya existe un archivo editado así, creado por usted o por la IA, el editor lo indica al abrirse y puede continuar editándolo.
- **Descartar cambios** elimina todos los cambios sin guardar: uno solo se elimina de inmediato y el aviso ofrece **Deshacer**; si hay varios, se pide confirmación.
- Con cambios sin guardar, cualquier forma de salir —dejar de editar, abrir otra conversación, recargar la página o usar Atrás o Adelante del navegador, incluido el gesto de volver en el teléfono— pregunta primero «¿Dejar de editar?» e indica cuántos cambios faltan por guardar. Un navegador antiguo, o pulsar Atrás dos veces seguidas, puede salir sin preguntar, así que guarde al terminar.
- Después de guardar, la IA lee la versión que usted editó y sabe que los cambios son suyos.

## Cuando la IA guardó antes una versión más reciente

Si la IA u otra ventana de edición guarda una versión más reciente mientras usted edita, su guardado no escribe ni sobrescribe nada y conserva todos sus cambios. Se abre **Cambios** e indica cuáles pueden **volver a aplicarse** a la versión nueva. Cuando la versión nueva cambió el mismo texto, elija **Usar mi versión** (su texto) o **Conservar versión N** (descartar su cambio). Los cambios reaplicados siguen sin guardar; revíselos y guarde de nuevo. También puede elegir **Copiar mi texto** y gestionarlo por su cuenta.

Mientras la IA trabaja en esta conversación, el editor le recuerda que puede guardar una nueva versión.

## Referenciar un párrafo o páginas en el chat

Para que la IA lea o cambie solo una parte de un archivo, haga referencia a esa parte en el chat e indique qué debe hacer en el cuadro de mensaje:

- **Hacer referencia a esta página** aparece debajo de cada página de la vista previa de **Resultados** y en la barra del editor cuando no hay ninguna selección. Vuelva a seleccionarlo para quitar la página. Puede referenciar hasta 10 páginas de un archivo; la tarjeta sobre el cuadro de mensaje muestra cuáles son y permite quitarlas una por una.
- **Hacer referencia a este párrafo** o **Hacer referencia a esta celda** aparece en la barra del editor al seleccionar un párrafo o una celda.
- Un archivo solo admite un tipo de referencia a la vez: una referencia a un párrafo sustituye a las páginas referenciadas y viceversa. El aviso ofrece **Deshacer**.
- La referencia apunta a la versión que estaba viendo. La IA lee el texto de esas páginas o de ese párrafo en esa versión, incluidos los encabezados y pies de página, sin leer el archivo completo. Los números corresponden a las páginas que vio; Word puede distribuirlas de forma ligeramente distinta.
- Si el párrafo o la página ya no existe al enviar, por ejemplo porque hay una versión más reciente, el mensaje no se envía y se conserva el borrador. Abra el archivo, vuelva a seleccionar la referencia y envíe el mensaje.

## Comentar y pasar los cambios a la IA

Para que la IA cambie varios lugares de una vez, selecciona **Comentar** encima de la vista previa, escribe comentarios en las páginas y pásaselos juntos. El proceso completo (cómo llegan los comentarios al cuadro de mensaje, **Resultado de los comentarios** debajo de la respuesta y qué hacer cuando el archivo recibe una versión más reciente) está en «Comentar y pasar los cambios a la IA» de [Diseño de la página de conversación](conversation-workbench.es-ES.md). En un archivo Word eliges el lugar así:

- **Un párrafo**: haz clic en él.
- **Una frase**: selecciónala en el texto de la página y luego selecciona **Comentar esta frase** junto a la selección; el comentario se refiere solo a esa frase. Si la selección abarca varios párrafos o no coincide con el texto de ninguno (puede pasar en líneas que mezclan texto chino y latino), el botón pasa a ser **Comentar este párrafo**, el comentario se coloca en el párrafo y el cuadro de comentario muestra su texto para que elijas ahí la frase.
- **Una tabla**: haz clic en cualquier punto de la tabla; el comentario se refiere a toda la tabla.
- **Un punto de una página**: haz clic en una parte vacía de la página; el comentario guarda la página y el punto, útil para observaciones como «esta página se ve vacía».

Ten en cuenta:

- Los comentarios se refieren a las páginas maquetadas de la versión que estabas viendo. Los números de página son los de esas páginas; Word puede paginar algo distinto.
- En un teléfono, tocar un párrafo o una tabla abre un panel desde abajo para el comentario; para una frase, selecciónala en el texto del párrafo que muestra el panel.
- Los comentarios no se escriben en el archivo ni se convierten en comentarios de revisión de Word.

## Editar en un teléfono

En un teléfono, **Editar** muestra las páginas una debajo de otra:

1. Debajo de cada página aparecen **Editar página N**, con el número de elementos editables, y **Hacer referencia a esta página**. La primera opción muestra los párrafos y celdas que puede modificar; elija uno. También puede pulsar un párrafo en la página. Si hay varios juntos, se elige el más cercano al dedo.
2. El párrafo se edita en un panel que se abre desde abajo. La tecla de retorno añade un salto de línea; **Listo** termina la edición; **Deshacer este cambio** la descarta y **Hacer referencia a este párrafo** lo referencia en el chat. Si el cambio añade una línea, la página marca provisionalmente el lugar con un número y se redistribuye al guardar.
3. Debajo de cada página aparecen sus cambios. La barra inferior muestra «N sin guardar · Ver cambios»; púlsela para abrir **Cambios**, donde puede deshacer cada cambio o guardar. La barra también ofrece **Descartar cambios** y **Guardar como nueva versión**.
4. Al pulsar un elemento que no se puede editar aquí, como un encabezado o pie de página, se explica el motivo y se ofrece **Hacer referencia a esta página** o **Hacer referencia a este párrafo**, además de **Descargar archivo**.
5. Después de guardar, la barra indica qué versión se guardó; pulse **Seguir editando** para continuar en la versión nueva.
