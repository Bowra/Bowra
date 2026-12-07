# Gestionar miembros del equipo

Los propietarios y administradores pueden consultar miembros, invitar o añadir compañeros y gestionar los espacios a los que entran en **Configuración del equipo → Equipo y personas → Personas**. La página muestra por defecto la lista de miembros. Busque por nombre o correo, filtre por rol del equipo y recorra los resultados por páginas. La lista muestra el rol en el equipo, los espacios, el nivel y la última actividad de cada persona; la columna **Espacios** cuenta los espacios de la persona y cuántos administra. Los miembros y las invitaciones pendientes comparten **Por página**, en la paginación bajo la lista: por defecto 10 en teléfono y 25 en ordenador; puede elegir 10, 25 o 50. La paginación no aparece con 10 elementos o menos. Si hay varias páginas, use la paginación de arriba o abajo, que también indica qué filas está viendo. La búsqueda, los filtros, la página y su tamaño se conservan en el enlace. Cuando se pueden enviar invitaciones o quedan pendientes, la página tiene dos pestañas, **Miembros** e **Invitaciones pendientes**, y tras filtrar el contador de la pestaña muestra las coincidencias; si no, la lista de miembros sigue directamente a la cabecera. Cambie a **Invitaciones pendientes** para buscarlas por correo y gestionar las no terminadas página por página; si no hay coincidencias, cambie o borre la búsqueda. En un ordenador puede desplegar los grupos de configuración para encontrar una sección; en pantallas estrechas use el selector **Configuración**.

## Mantener el perfil organizativo de un miembro

Cuando esté disponible, un propietario o administrador del equipo puede abrir los detalles de la persona desde su fila y, en **Perfil y cuenta → Perfil organizativo**, elegir **Editar** para indicar departamento, cargo y responsable directo del mismo equipo por nombre o correo. Guarde un campo vacío para borrarlo. Guardar un traslado actualiza los grupos basados en reglas; quien solo tenía acceso mediante el grupo anterior lo pierde al volver a abrir el enlace original. Los administradores pueden previsualizar las condiciones en Consola de administración → Control de acceso. [Compartir material con un grupo](administration-console.es-ES.md).

## Invitar o añadir compañeros

- Edición en la nube: elija **Invitar personas** e introduzca un correo. Cuando la ventana ofrezca cómo se incorporan, puede hacer que entren a espacios concretos al aceptar o solo al equipo y asignar espacios después; sin esa opción, se unen solo al equipo y usted asigna espacios después. Si elige espacios concretos, se abre una lista que puede buscar; seleccione hasta 20 espacios a la vez, consulte el número de coincidencias y retire selecciones arriba. Todos usan el mismo rol inicial. Antes de enviar, compruebe correo, modo de incorporación, número de espacios y rol abajo; si falta el correo, no es válido o no seleccionó ningún espacio, al enviar la ventana indica qué falta en su lugar y lleva el cursor allí. Después lea el mensaje: si no se envió el correo, copie el enlace de invitación y entrégueselo a la persona por un canal adecuado.
- Varias personas a la vez: use **Añadir en bloque**, descrito más abajo.
- Instalación privada: elija **Añadir miembro** e introduzca nombre y correo. Si la ventana ofrece acceso inicial a espacios, elija los espacios (hasta 20) y el rol, o solo el equipo. La persona se une al equipo inmediatamente y, a continuación, a cada espacio elegido. En la página de finalización, copie el enlace de un solo uso para establecer la contraseña y entrégueselo por un canal seguro; caduca a los 15 minutos. La página también indica, para cada espacio elegido, si se añadió o por qué no; la cuenta se conserva en cualquier caso. **Listo** abre los detalles de la persona, donde puede añadir un espacio que falló; **Añadir otra persona** pasa a la siguiente.

Si el correo ya pertenece a un miembro del equipo, la página lo indica y no crea un duplicado.

## Añadir personas en bloque

En la parte superior de la página de miembros, seleccione **Añadir en bloque**. La edición en la nube ofrece dos formas: **Pegar correos** envía una invitación al equipo a cada dirección y **Subir una hoja de cálculo** (seleccionada primero) añade personas desde un archivo. Una instalación privada solo ofrece la hoja de cálculo.

### Pegar correos (edición en la nube)

Introduzca un correo por línea o sepárelos con comas o punto y coma. **Importar CSV de correos de una columna** rellena la lista desde un archivo para que la revise. Cada lote admite hasta 25 direcciones distintas; abajo se indican las válidas y duplicadas. Debe corregir los formatos incorrectos antes de enviar. Cuando se ofrezca elegir cómo se incorporan, todos reciben el mismo acceso inicial a espacios seleccionado. Tras **Enviar invitaciones por lotes** se muestra el resultado de cada persona; si no se envió algún correo, copie su enlace desde los resultados. Si cierra la ventana antes de copiar todos esos enlaces, se le pide confirmación.

### Subir una hoja de cálculo

La ventana tiene tres pasos.

1. **Elegir el archivo.** Seleccione **Descargar plantilla de Excel (recomendada)** o **Descargar plantilla CSV**. Ambas plantillas usan encabezados en el idioma actual de la interfaz. Conserve los encabezados y suba el archivo Excel (.xlsx) o CSV UTF-8 completado. Cada archivo puede contener hasta 100 filas de datos y ocupar hasta 2 MiB. Después elija **Rol en los espacios de la hoja**: Miembro de forma predeterminada, o Administrador o Lector. Cada espacio del archivo se une con este rol; quien ya está en un espacio conserva el suyo. Seleccione **Vista previa**.
2. **Vista previa.** Todavía no ha cambiado nada. Los totales muestran las cuentas nuevas, las invitaciones (edición en la nube) o las incorporaciones al equipo (instalación privada), quienes ya son miembros y las filas con problemas; la línea siguiente indica las plazas usadas y los accesos a espacios concedidos u omitidos. **Con problemas** muestra solo las filas que hay que corregir, cada una con su motivo. Si al equipo le faltan plazas o no se puede importar ninguna fila, el botón de importar no está disponible y la ventana explica el motivo: libere plazas o aumente el límite y vuelva a generar la vista previa, o quite a esas personas del archivo. **Volver** permite cambiar el archivo o el rol; el botón de importar indica el número de filas.
3. **Resultado.** Las filas con problemas aparecen primero. **Importar otro lote** empieza de nuevo y **Listo** cierra la ventana.

El correo es obligatorio. El nombre visible y el espacio son opcionales. Separe los nombres completos de los espacios con punto y coma (`;` o `；`) en la misma celda, por ejemplo `Marketing; Atención al cliente`. Si todo el contenido de la celda coincide con el nombre de un espacio del equipo, ese espacio tiene prioridad. También puede repetir el correo en varias filas, con un espacio por fila. Deje Espacio en blanco para añadir a la persona solo al equipo. Una invitación pendiente admite hasta 20 espacios, incluidos los que ya contiene y los del archivo.

Cada cuenta nueva se incorpora como miembro y ocupa una plaza de inmediato. La persona puede usar el inicio de sesión único o seleccionar **Olvidé mi contraseña** para establecerla por correo. Si los espacios que se van a asignar cambian después de la vista previa, vuelva a subir el archivo y revise los espacios actualizados.

Los miembros existentes conservan su nombre visible y sus roles. Si la persona ya tiene una cuenta en la nube y todavía no pertenece al equipo, debe aceptar la invitación; puede copiar el enlace de invitación desde su fila. Los nuevos miembros de un espacio reciben el rol elegido. Los espacios desconocidos o archivados se omiten. Revise los resultados y vuelva a subir las filas corregidas.

### Gestionar miembros desde una hoja de cálculo en el chat

Adjunte una hoja de cálculo y pida al agente de configuración que sincronice los accesos a espacios. La vista previa cuenta por separado las incorporaciones al equipo y los accesos a espacios. Si faltan plazas, puede aplicar los cambios posibles o liberar plazas y pedir otra vista previa. Los propietarios y administradores del equipo pueden confirmar en una tarjeta aparte la creación de varios espacios con los nombres exactos. Después, pida otra vista previa de la importación.

### Consultar miembros o añadir todo el equipo a un espacio desde el chat

Pida al agente de configuración la lista de miembros y, si hace falta, filtre por nombre, correo o rol. Los propietarios y administradores del equipo pueden consultar los miembros activos del equipo y los miembros de cualquiera de sus espacios. Los administradores de espacio pueden consultar los miembros del espacio actual.

Si es propietario o administrador del equipo, puede decir «Añade a todos los miembros del equipo a Bowra Dev». Quienes ya están en el espacio conservan su rol y las nuevas incorporaciones reciben el rol de Miembro por defecto. Si todos están ya en el espacio, no hace falta confirmar.

Revise el espacio, el rol y las cantidades en la tarjeta y confirme una vez. La tarjeta muestra el progreso y el resultado de cada persona, aunque haya varios lotes. Si el estado tarda en aparecer, actualícelo en la misma tarjeta. Tras corregir un problema, puede volver a enviar solo a las personas afectadas.

## Abrir los detalles de una persona

Seleccione la fila de una persona, o el número de espacios que aparece en ella, para abrir sus detalles junto a la lista; **Administrar espacios** en el menú **Más** de la fila abre lo mismo. Los detalles tienen dos pestañas, **Espacios** y **Perfil y cuenta**. El enlace de la página conserva la persona y la pestaña abiertas; **Cerrar** o el botón Atrás del navegador vuelve a la lista.

En **Espacios**:

- Para añadir a la persona a un espacio, elíjalo en **Añadir a un espacio** (no aparecen los espacios en los que ya está), elija un rol (Miembro de forma predeterminada) y seleccione **Añadir**.
- Cambie un rol directamente en su fila. Un rol superior se aplica al instante; uno inferior pide confirmación antes. El único administrador de un espacio conserva su rol y la fila explica el motivo: nombre antes a otro administrador de ese espacio.
- Para quitar a la persona de un espacio, elija **Quitar del espacio** en el menú **Más** de ese espacio. Añadir y quitar se aplican al instante y ofrecen **Deshacer** durante unos segundos.
- Seleccione el nombre de un espacio para abrirlo en **Espacios**. Con más de 8 espacios aparece una búsqueda sobre la lista. Los espacios archivados aparecen aparte en **Espacios archivados** y no se pueden cambiar hasta restaurar el espacio.

Retirar acceso afecta solo a ese espacio y no elimina al miembro del equipo. Después, generalmente ya no puede ver ni cambiar conversaciones, informes y planes de ese espacio, incluidos los propios, y la búsqueda global deja de mostrarlos; los archivos que subió a su base de conocimiento personal no se ven afectados. Puede seguir deteniendo sus propias conversaciones en curso. Los informes que otros compartieron con él siguen siendo legibles según su configuración de uso compartido. Volver a conceder acceso al espacio restaura todo ello.

**Perfil y cuenta** reúne las acciones de la cuenta: **Rol del equipo** (solo el propietario puede cambiarlo), **Créditos**, **Inicio de sesión** (un enlace para restablecer la contraseña y, en Business, información de inicio de sesión único y canales de mensajería una vez configurados por el equipo), **Perfil organizativo** si está disponible y, al final, **Transferir propiedad** (solo el propietario) y **Retirar del equipo**. Una acción que no puede realizar sigue visible con el motivo.

## Retirar miembros

En el menú **Más** de la fila, o en **Perfil y cuenta** dentro de los detalles de la persona, elija **Retirar del equipo** y revise la confirmación. En la edición en la nube se retira a la persona del equipo actual y se revoca su acceso a sus espacios; en una instalación privada también se desactiva su cuenta en esa instalación y se cierran sus sesiones actuales. No se puede retirar directamente al propietario, a usted mismo ni a algunos administradores únicos; la página indica qué transferencia se necesita primero. Si la limpieza de la cuenta no está disponible en una instalación privada, el miembro conserva su cuenta y acceso. Pida al administrador de la instalación que restablezca el servicio antes de volver a intentarlo.

Para retirar varios miembros, seleccione los de la página actual o use **Seleccionar miembros retirables de esta página** (en teléfonos, encima de las tarjetas), elija **Retirar seleccionados**, revise la lista y el impacto y escriba el número de personas para confirmar. La selección se limita a la página actual; después de cambiar búsqueda, rol o página, o actualizar la lista, vuelva a seleccionar. Al terminar se muestran por separado los éxitos y fallos; los miembros fallidos no se reintentan automáticamente. No se puede seleccionar al propietario ni a usted mismo, y las demás protecciones de administradores se comprueban para cada persona.

## Ver los créditos de un miembro

Si tiene permiso para ver créditos, **Ver créditos** aparece en **Perfil y cuenta → Créditos** dentro de los detalles de la persona y abre sus detalles de saldo y uso. Las transacciones se muestran por páginas y pueden filtrarse por tipo; reservas, reembolsos, cargos adicionales y reservas liberadas de generación de borradores tienen etiquetas distintas. Los cargos nuevos muestran modelos y categorías de tokens y tarifas desplegables; consulte [Consultar y asignar créditos](credits.en-US.md). Las cuentas sin permiso no ven esta entrada.
