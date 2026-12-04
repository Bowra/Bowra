# Conectar Shopify para análisis y contenido

Una conexión de Shopify permite a los Agents seleccionados leer productos, pedidos, inventario actual, colecciones, páginas y artículos de su tienda. Se excluye la información de clientes. Las operaciones disponibles dependen de los permisos de lectura que Shopify conceda realmente a su aplicación.

El propietario o administrador del equipo gestiona la conexión. Los miembros usan sus Tools mediante un Agent configurado con el Plugin. El Plugin no amplía los permisos de los miembros.

## Conectar la tienda

1. Cree o use una aplicación de Shopify en la misma organización propietaria de la tienda. Publique su configuración e instálela en la tienda.
2. Conceda los permisos de lectura necesarios: productos, pedidos, inventario, ubicaciones y contenido de la tienda en línea. Los pedidos de más de 60 días también requieren acceso aprobado a todos los pedidos. Este Plugin no necesita permisos de clientes.
3. Abra **Centro de capacidades → Tools**, elija **Administrar conexiones de Tools del equipo** y **Añadir servicio integrado** en la pestaña **Servicios integrados**, seleccione **Shopify** e introduzca un nombre de conexión, el dominio `store.myshopify.com`, Client ID y Client secret.
4. Elija **Probar y guardar**. La aplicación verifica la tienda y guarda las credenciales cifradas. Los secretos guardados nunca vuelven a mostrarse.
5. Abra **Centro de capacidades → Plugins → Gestionar Plugins del equipo**, elija **Crear Plugin** y, en **Empezar desde una plantilla**, seleccione **Análisis de Shopify · <nombre de tienda>**. El formulario rellena nombre, presentación, Tools de esa tienda y Skill de análisis de Shopify; cambie lo necesario y guarde. En el editor del Agent seleccione el Plugin y siga los pasos existentes de validación y publicación.

Si Shopify no aparece en la lista de servicios integrados, contacte con el administrador de la instalación. La disponibilidad depende de la configuración de esta instalación.

## Hacer preguntas operativas

Por ejemplo: «Compara el volumen de pedidos del mes pasado con el mes anterior», «Busca SKU con seguimiento y pocas existencias disponibles» o «Extrae las descripciones de productos y el texto de la política de envíos». Indique la tienda y el período cuando haya varias conexiones.

Los resúmenes excluyen pedidos de prueba y, por defecto, cancelados. Usan la zona horaria de la tienda y las instantáneas actuales de los pedidos, con importes separados por moneda. El valor actual de pedidos y su promedio **no son ventas ni valor medio de pedido nativos de Shopify**. Los reembolsos corresponden a toda la vida de los pedidos seleccionados, no necesariamente al período solicitado.

Cada lectura tiene paginación limitada. Una lista incompleta no es un total completo. Los resúmenes rechazan totales que superen 1000 pedidos o el límite de tiempo; use períodos menores y sin solapamientos cuando sea necesario. El inventario refleja las existencias actuales; las existencias sin seguimiento son desconocidas, no cero. ShopifyQL, análisis de clientes, tráfico, conversión, atribución y beneficio histórico no están disponibles en esta versión.

## Mejorar textos de productos y páginas

Cuando esté disponible, créelo de la misma forma a partir de la plantilla **Optimización de contenido de Shopify · <nombre de tienda>**, guárdelo y selecciónelo en el editor del Agent. Usa un Skill de contenido independiente. El Plugin de análisis sigue destinado a lectura y análisis. Las actualizaciones de productos requieren permiso de escritura de productos; las de páginas ordinarias necesitan permiso de escritura de páginas o contenido de la tienda en línea. Después de cambiar y aprobar los permisos de la aplicación de Shopify, vuelva a editar y verificar la conexión. Sin escritura, el Agent aún puede preparar un borrador.

Pida sugerencias para recibir texto sin guardar o solicite explícitamente una actualización. Se admiten título, descripción y título y descripción SEO de productos; en páginas ordinarias se admiten título y cuerpo. El diseño del tema, estado de publicación, identificadores de URL, SEO de páginas, precio y existencias quedan fuera de este flujo. Una página con texto de envíos es una página ordinaria, no la configuración específica de política de envíos de Shopify.

Para actualizar, revise tienda, destino y contenido completo antes y después en la confirmación bajo el paso pendiente de la conversación; luego elija **Aplicar estos cambios** o **Rechazar actualización**. El HTML aparece como texto para poder inspeccionarlo. Si lo ignora, caduca sin actualizar. Solo el solicitante puede decidir. Las actualizaciones requieren una conversación web activa y acceso actual del miembro a su espacio. Si otro editor cambia el contenido original antes de enviar, prepare una nueva revisión; coordínense, ya que Shopify no puede hacer atómica la comprobación del contenido original con la actualización.

Después de decidir, la solicitud permanece como un registro de una línea en la conversación. Si está en otra página, un aviso enlaza a ella y el título de la pestaña indica cuántas acciones esperan.

Solo se comunica un resultado guardado después de volver a leer y verificar el contenido. Si el resultado de escritura es incierto o la verificación no coincide, inspeccione el objeto actual en Shopify antes de proponer una corrección; no repita a ciegas la misma actualización. La verificación no demuestra visibilidad en la tienda ni mejora de búsqueda o conversión.

## Mantener el acceso

Al editar la conexión, un Client secret guardado solo aparece como Guardado; elija **Reemplazar** para escribir uno nuevo; si no, se conserva el guardado. El dominio de la tienda no se puede cambiar después de guardar. Restablezca los secretos en la administración de la aplicación Shopify y luego actualice la conexión de Bowra. La rotación invalida solicitudes en ejecución y continuaciones de página antiguas. No se puede cambiar la identidad de tienda de una conexión existente; cree otra conexión para otra tienda.

Desactive o elimine una conexión para detener nuevos accesos. Los Agents y Plugins que conservan referencias a sus Tools no pueden usarla. Para restaurar el acceso, active y verifique la conexión deseada o actualice los recursos del Agent. La clave de cifrado de la instalación debe permanecer estable entre reinicios y copias de seguridad para que las credenciales guardadas sigan siendo legibles.
