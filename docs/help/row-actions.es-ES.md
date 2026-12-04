# Más acciones en las listas

Las listas, tablas y tarjetas muestran el contenido; las acciones de cada fila (editar, establecer como predeterminado, descargar, eliminar y otras) están en el menú «⋯» (Más acciones) al final de la fila. Las filas sin acciones disponibles no muestran «⋯».

## Cómo utilizarlo

1. Busque «⋯» al final de la fila deseada. En un ordenador, el menú de las filas de tablas (por ejemplo, miembros del equipo, miembros en Acceso al espacio y Acceso de la Consola de administración) aparece al pasar el puntero o llegar a la fila con el teclado; en otras listas siempre aparece. En teléfonos y tabletas siempre aparece. En tarjetas (por ejemplo, entradas de acceso público, claves OpenAPI y conexiones de modelos), «⋯» está siempre visible en la esquina superior derecha.
2. Seleccione «⋯» y elija la acción.
3. Las acciones rojas al final del menú, bajo un separador, eliminan contenido, retiran acceso o invalidan de inmediato credenciales en uso (por ejemplo, eliminar, retirar, revocar, regenerar una clave o desactivar una entrada pública). Sus nombres terminan en «…». Cada una pide confirmación y explica las consecuencias; elegir **Cancelar** o pulsar Esc no cambia nada. Las eliminaciones reversibles (**Mover a la papelera** para una memoria y **Eliminar** en Archivos) no terminan en «…» ni piden confirmación; después aparece **Deshacer**. Las acciones que pueden revertirse en cualquier momento, como activar o desactivar una clave OpenAPI, no son rojas ni piden confirmación. Archivar un espacio tampoco es rojo: se ejecuta inmediatamente y ofrece **Deshacer**; consulte [Diálogos móviles y deshacer](mobile-dialogs-undo.en-US.md).

Los controles que muestran estado o revelan contenido, como interruptores de activación o desplegar el historial, y la acción principal de una tarjeta (por ejemplo, **Aplicar y editar** para un tema del equipo o **Autorizar** por primera vez una herramienta) siguen apareciendo directamente en la fila o tarjeta.

## Dónde se utiliza

- Configuración del equipo: Personas (cambiar rol, ver créditos, gestionar acceso a espacios y más), invitaciones pendientes (reenviar, revocar), Espacios (administradores, archivar, restaurar), conexiones de modelos (editar, eliminar), fuentes de datos (reemplazar clave, archivar), fuentes de herramientas (probar conexión, editar, eliminar y más), Agents integrados (configurar, activar o desactivar; restablecer valores predeterminados en filas personalizadas), flujos del equipo (compartir, activar o desactivar, eliminar), plantillas DAX de Power BI (retirar), claves OpenAPI (editar, activar o desactivar; regenerar y revocar están en la zona roja), entradas públicas (emitir enlace de verificación, establecer como predeterminada, desactivar o eliminar) y biblioteca de temas del equipo (renombrar, copiar, eliminar).
- Tareas programadas: ejecutar ahora, editar, eliminar.
- Configuración del espacio: miembros en Acceso al espacio (retirar).
- Configuración personal: otros dispositivos con sesión iniciada en Seguridad (revocar), memorias (editar, mover a la papelera; en la papelera, restaurar o eliminar permanentemente) y borrados recientes (restaurar, eliminar permanentemente el registro).
- Biblioteca: archivos (descargar, usar en la conversación, eliminar; en la papelera, restaurar o eliminar permanentemente) y tablas de extracción de la base de conocimiento (ver resultados, editar, eliminar).
- Skills: Skills (compartir, eliminar).
- Mis informes: filas de informes (marcar como revisado, archivar, copiar enlace con permisos, eliminar). Un informe en estado activo predeterminado no muestra etiqueta de estado; solo la muestran los revisados, posiblemente desactualizados o archivados, y puede cambiarlos desde esa etiqueta. En pantallas anchas **Abrir**, **Compartir** y **Descargar** aparecen en la fila; en teléfonos pasan al menú «⋯» y el título abre el informe.
- Administración de Agents: Agents en **Contratados por mí** y **Compartidos conmigo** (dejar de contratar); **Empezar a usar**, **Pausar** y **Activar** siguen apareciendo directamente en la fila.
- Consola de administración: miembros de grupos (retirar) y concesiones de recursos (revocar) en Acceso.

## Listas de administración en un teléfono

En un teléfono, las tablas de administración (miembros y concesiones de recursos en Acceso, registro de auditoría, eventos en Reproducción de turnos, lista de usuarios de créditos, libro de créditos de un usuario y miembros en Acceso al espacio) se convierten en una lista con un elemento por fila para evitar el desplazamiento horizontal. Cada fila comienza con el nombre; la segunda línea muestra el detalle más útil, como nombre visible, actor u hora; la tercera, más pequeña, muestra el resto; el estado o importe aparece al final y «⋯» a la derecha.

- Registro de auditoría: seleccione una fila para mostrar u ocultar los datos originales del registro.
- Lista de usuarios de créditos: seleccione una fila para abrir los detalles de créditos de ese usuario, igual que **Ver libro** en «⋯»; debajo aparecen avisos y acciones sugeridas. Un miembro que dejó el equipo y no tiene uso no tiene detalles, por lo que no se puede seleccionar su fila y debajo se muestra el motivo. Un saldo inferior al 20 % de la cuota aparece en rojo.
- Reproducción de turnos: los datos de cada evento aparecen directamente debajo de su fila.
- Acceso al espacio: cada fila muestra el nombre y correo del miembro; cambie el rol al final (un rol inferior pide confirmación primero) o retire al miembro desde «⋯». Si un nombre o correo es demasiado largo, pase el puntero por encima para verlo completo.

En ordenadores y tabletas siguen siendo tablas.

## Notas

- En un teléfono, un menú «⋯» con más de 6 acciones (por ejemplo, el menú de miembros que ve el propietario) se abre desde abajo; los demás se abren junto al botón. Para el comportamiento general, consulte [Usar menús](menus.en-US.md).
- Un elemento gris que no se puede seleccionar no está disponible en ese momento y debajo se muestra el motivo, por ejemplo que el rol del propietario solo puede cambiarse mediante transferencia de propiedad, que usted es el único administrador del espacio o que otra acción aún no ha terminado.
- Mientras se revoca otro dispositivo con sesión iniciada o se restaura un borrado reciente, «⋯» indica que la acción está en curso y vuelve a su aspecto normal al terminar.
- **Aprobar** y **Rechazar** en las bandejas de aprobaciones y comentarios son resultados, por lo que siguen apareciendo juntos en la fila.
- Revocar o regenerar una clave OpenAPI, retirar una plantilla DAX, retirar un miembro de un grupo y revocar una concesión de recurso requieren confirmación. Después de regenerar, la clave anterior deja de funcionar inmediatamente; actualícela donde se use. Para detener una integración externa, desactive o revoque su clave en Configuración del equipo › OpenAPI. Revocar una concesión de «denegación» elimina una restricción, por lo que la persona puede recuperar acceso mediante otras concesiones. Cuando la acción se completa y la fila desaparece, el foco del teclado pasa al encabezado de la lista.
