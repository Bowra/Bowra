# Conceder acceso a un espacio

Use esta guía cuando un compañero necesite colaborar en un espacio. Debe tener permiso para administrar el espacio de destino; ser administrador del equipo no lo convierte por sí solo en administrador de ese espacio.

## Antes de empezar

Confirme el equipo y el espacio correctos, la cuenta de la persona y el trabajo que debe realizar. Elija el rol con menos privilegios que cubra ese trabajo. Añadir a alguien a un espacio no le concede acceso a datos externos de negocio ni a recursos privados.

## Añadir un miembro

1. Abra el espacio de destino y elija **Configuración del espacio → Miembros**.
2. Seleccione **Añadir miembro**, busque a la persona y elija un rol.
3. Guarde el cambio.
4. Pida a la persona que actualice la página, seleccione el espacio y confirme que puede ver las entradas necesarias.

Use **Colaborador** para el trabajo habitual, **Lector** para la revisión de solo lectura y **Administrador del espacio** solo para quien deba gestionar miembros o configuración admitida del espacio.

## Cambiar o retirar el acceso

Abra la lista de miembros, seleccione al miembro existente, cambie su rol o retire su acceso y guarde. Vuelva a abrir la lista para confirmarlo. La retirada termina el acceso futuro a través de ese espacio. No elimina el trabajo propio de la persona ni revoca automáticamente permisos independientes de equipo, recursos o datos.

## Gestionar espacios en la configuración del equipo

Los propietarios y administradores del equipo pueden crear espacios en **Configuración del equipo → Espacios** y ver el número de miembros y administradores y el estado de cada uno. El contenido de un espacio sigue disponible solo para los miembros con el acceso correspondiente.

- Si hay muchos espacios, busque por nombre o identificador interno, filtre por todos, activos o archivados y use la paginación inferior. **Por página** permite mostrar 20, 50 o 100 espacios; cambiar la búsqueda, el estado o el tamaño de página vuelve a la primera página.
- Si falla la carga, la página muestra un error y el botón **Reintentar**. Una búsqueda fallida no significa que no haya coincidencias; elija **Buscar** para repetirla con las mismas condiciones.
- Desde la fila de un espacio puede gestionar sus administradores, archivarlo o restaurarlo. El archivado se ejecuta de inmediato y muestra **Deshacer** en la parte superior para restaurarlo al instante. Archivar pausa el trabajo nuevo, los cambios de miembros y las tareas programadas del espacio. Para restaurar un espacio sin administrador activo debe elegir primero un miembro activo del equipo; la restauración reactiva las tareas programadas pausadas por el archivado. Estas siguen su horario desde la restauración y no recuperan las ejecuciones perdidas durante el archivo; las tareas que un miembro pausó por sí mismo siguen pausadas. Si el propietario ya alcanzó el máximo de tareas programadas activas, esa tarea permanece pausada y muestra el motivo.

Si no ve la opción para gestionar miembros, consulte a un administrador actual del espacio. Si la persona puede entrar, pero no puede usar un Agent o consultar datos, siga [Resolver problemas de acceso](troubleshoot-access.en-US.md).

## Gestionar una notificación de asignación de espacio

La notificación identifica al miembro que solicita un espacio; si no tiene nombre visible, muestra el nombre de su cuenta. Los propietarios y administradores del equipo pueden seleccionarla para abrir los permisos de espacio de ese miembro en **Configuración del equipo → Miembros**, aunque esté en otra página de la lista. Las notificaciones antiguas también usan este destino después de actualizar.

Compruebe la identidad y los permisos existentes del miembro, elija **Añadir espacio**, busque el espacio, seleccione un rol y elija **Conceder**. Abrir la notificación no concede acceso. Tras concederlo, la notificación pendiente se resuelve y la persona recibe una notificación de asignación. Pídale que actualice su lista de espacios. Si la notificación procede de otro equipo, cambie a ese equipo y vuelva a abrirla; el diálogo de concesión permanece cerrado en un equipo distinto. Si el miembro ha dejado el equipo o usted ya no tiene permiso de administración, compruebe el equipo y la pertenencia antes de continuar.

## Salir de un espacio

Abra el selector de espacios en la parte superior y elija **Más configuración del espacio → Salir del espacio actual…**. Revise el nombre y las consecuencias y confirme con **Salir del espacio actual**. Atienda cualquier aviso de contenido sin guardar antes de continuar; cancelar no retira el acceso.

Los miembros, lectores y administradores que cuenten con otro administrador activo pueden salir. El último administrador activo ve la acción desactivada y una explicación. Antes de salir debe asignar a otro miembro activo del equipo como administrador en **Acceso al espacio**. El servidor vuelve a comprobarlo al confirmar, por lo que las salidas simultáneas no pueden dejar el espacio sin administrador.

Después de salir vuelve al inicio y cambia a otro espacio disponible. Si no queda ninguno, la página sin espacios permite solicitar acceso; salir no envía una solicitud automáticamente. La cuenta del equipo y el contenido existente del espacio se conservan. Para volver, un administrador debe conceder acceso de nuevo.

El submenú muestra el nombre del espacio actual. Los administradores del espacio también pueden abrir allí **General**, **Instrucciones de trabajo de IA** y **Acceso al espacio**; los miembros y lectores ordinarios no ven esas opciones de administración. Si no se puede comprobar si puede salir, elija **Reintentar comprobación** o actualice la lista de espacios. Si el espacio está archivado, pida a un administrador que revise su estado.
