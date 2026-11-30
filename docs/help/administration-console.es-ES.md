# Usar la Consola de administración

Abra **Consola de administración** desde el menú de la cuenta. La barra lateral muestra las páginas disponibles según su rol de equipo y la instalación.

- **Aprobaciones.** Abra un elemento pendiente y compruebe solicitante, espacio, acción y argumentos propuestos antes de aprobar o rechazar. Consulte el historial para ver la decisión y el resultado de ejecución. Una confirmación solicitada a un miembro en una conversación se gestiona en la tarjeta de esa conversación.
- **Trazas de turnos.** Busque el identificador del turno en el diagnóstico e introdúzcalo en la búsqueda. Revise el estado y los resultados de los pasos a los que tenga acceso. Si necesita ayuda, proporcione al soporte el identificador y el paso fallido.
- **Uso y créditos.** Abra la entrada de un miembro para consultar su saldo y libro de créditos. Use las acciones disponibles de exportación o ajuste. [Consultar y asignar créditos](credits.en-US.md)
- **Control de acceso.** Seleccione el equipo y espacio correctos al gestionar grupos, miembros o una concesión de recursos. Busque el recurso y destinatario por nombre, elija permiso, efecto y caducidad opcional y revise el resumen antes de guardar. Use el identificador exacto si el destino no aparece en el directorio autorizado. Consulte la explicación de acceso para revisar una decisión existente antes de cambiar una regla. [Referencia de permisos](permissions-reference.en-US.md)
- **Registro de auditoría.** Cuando esté disponible en Business, filtre los eventos del equipo por acción. Para encontrar un cambio de permisos, busque en **Acceso y uso compartido** la concesión añadida o actualizada, o revocada. Despliegue el registro para ver el código del evento y los detalles de permisos.

Un rol de equipo puede autorizar una acción administrativa. El acceso al espacio y contenido subyacentes se comprueba por separado.

## Compartir un informe o archivo HTML con un grupo

1. Para mantener miembros manualmente, el propietario o administrador del equipo puede crear un grupo en **Control de acceso**, dejar vacío el espacio y añadir miembros existentes mediante su ID. Cuando cambien las responsabilidades, quite a quien sale y añada a su sustituto. Cambiar departamento o cargo no actualiza automáticamente una lista manual.
2. Abra el informe o resultado HTML compatible, elija **Compartir**, seleccione el grupo y confirme. Un miembro nuevo puede usar el enlace existente. Al retirar a alguien se elimina el acceso concedido por ese grupo en su siguiente solicitud; una concesión personal, de otro grupo o del equipo aún podría darle acceso.
3. Para mantener los grupos automáticamente en Business, use **Sincronización de directorio (SCIM 2.0)** cuando esté disponible. Cree una credencial de aprovisionamiento y copie la **URL del inquilino** y el **Token secreto** mostrado una vez en su proveedor de identidad. Elija solo los usuarios y grupos que desea sincronizar. Para Entra, active ambas asignaciones en **Aprovisionamiento** de la aplicación empresarial, pruebe la conexión e inicie el aprovisionamiento. Use una entrada HTTPS del equipo accesible desde fuera. [Configuración de aprovisionamiento de Microsoft Entra](https://learn.microsoft.com/en-us/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups).
4. Para una cuenta existente, confirme el ID verificado del miembro del equipo y vincúlelo antes de aprovisionar. Actualice la lista del directorio y elija **Publicar para compartir** en el grupo deseado; use su ID para distinguir nombres similares. Mantenga sus miembros directos en el proveedor. Un traslado surte efecto cuando Bowra recibe y guarda la actualización; cambiar solo el cargo no modifica la lista de miembros.
5. Rote la credencial antes de la caducidad indicada y actualícela en el proveedor. Desactivar la sincronización detiene futuras actualizaciones y mantiene los últimos miembros confirmados. Para retirar acceso inmediatamente, revoque la concesión del grupo en el diálogo de compartir del material. Las copias ya descargadas permanecen en poder de sus destinatarios.

## Agrupar personas por departamento o cargo

1. En Configuración del equipo → Equipo y personas → Miembros, mantenga el [perfil organizativo](team-members.es-ES.md) de cada persona.
2. En Control de acceso → Grupos y miembros, seleccione **Crear grupo basado en reglas**, indique nombre y condiciones, previsualice las personas que cumplen todos los campos y guarde. Un solo campo se evalúa por separado; los departamentos con el mismo nombre coinciden.
3. Abra **Compartir** en el informe o archivo HTML compatible y elija el grupo. Actualice el perfil tras un traslado: la lista y su acceso cambian juntos. Para modificar condiciones, elija **Editar regla de membresía**. Otras concesiones de la persona se aplican independientemente.

Este flujo funciona con cuentas locales cuando están disponibles los perfiles organizativos locales.

## Revisar concesiones de bases de conocimiento

Cuando las bases de conocimiento están activadas, **Control de acceso** muestra al propietario y a los administradores del equipo la sección de solo lectura **Concesiones de bases de conocimiento**. Enumera las concesiones de recursos sobre ámbitos y archivos de conocimiento:

- **Se aplica a** identifica la persona, grupo, miembros de espacio o equipo; se señalan las personas que salieron y los grupos o espacios eliminados.
- **Destino** muestra archivos de conocimiento de un espacio o equipo, o un archivo y su base. No se nombran archivos que usted no puede abrir, archivos del conocimiento personal de otra persona ni bases del espacio solo para miembros. Los archivos y espacios eliminados se señalan.
- **Qué restringe** explica que una concesión de permiso convierte el destino en una lista de permitidos y bloquea a los demás, mientras que una denegación bloquea al destinatario. Se indica si el despliegue aplica las concesiones o solo las registra.
- **Miembros de la base de conocimiento (sugerencia)** muestra qué nivel necesitaría el destinatario para conservar su acceso o cuándo se necesitaría una base solo para miembros para excluir a alguien.

Las concesiones siguen aplicándose después de las reglas de la base y solo pueden bloquear acceso, nunca concederlo. Esta sección no cambia nada. Para cambiar o revocar una concesión, use **Concesiones de recursos**; también se pueden revocar las que tengan destinatario o destino inexistente.
