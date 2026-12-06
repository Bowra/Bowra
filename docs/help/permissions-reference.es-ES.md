# Referencia de permisos: roles y acciones

Use esta página para identificar rápidamente al responsable de una acción. Los permisos de equipo, espacio, recurso, plataforma y datos se comprueban por separado.

## Cuatro reglas que recordar

1. Un rol de equipo regula su administración general; no concede automáticamente pertenencia a espacios ni acceso a datos de negocio.
2. Un rol de espacio controla la colaboración allí; no convierte a la persona en autora de todos los Agents o Skills.
3. La audiencia y el estado de publicación de un Agent controlan quién puede encontrarlo y usarlo; la edición corresponde al autor o a un administrador designado.
4. Los datos se consultan con la identidad de datos propia del miembro actual. Compartir un informe o Agent nunca delega esa identidad.

## ¿Quién gestiona cada cosa?

| Objeto o acción                                      | Responsable principal                                               | Notas                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Miembros, servicios y aprobaciones del equipo        | Propietario o administrador del equipo                              | Los auditores tienen el alcance de auditoría asignado por el equipo.                             |
| Miembros y configuración del espacio                 | Administrador del espacio                                           | Los administradores del equipo no se unen automáticamente a todos los espacios.                  |
| Contenido y versiones de Agents creados por miembros | Autor del Agent                                                     | El autor elige la audiencia y publica; puede requerirse aprobación.                              |
| Activación y configuración de Agents integrados      | Propietario o administrador del equipo                              | Las herramientas y contratos de salida definidos por el producto no se sustituyen libremente.    |
| Edición y activación personal de Skills              | Autor del Skill o miembro                                           | Un interruptor personal solo cambia el uso de ese miembro.                                       |
| Aprobación o estado de Skills del equipo             | Propietario o administrador del equipo                              | Un miembro no puede anular una desactivación del equipo.                                         |
| Definiciones de Outcomes                             | Responsable del producto o de la instalación                        | Los roles del equipo configuran funciones admitidas; no crean contratos de Outcome no admitidos. |
| Plugins del equipo                                   | Propietario o administrador del equipo                              | Los miembros pueden explorar y elegir estos conjuntos de Tools y Skills para sus Agents.         |
| Datos externos de negocio                            | Administrador del sistema de datos e identidad de datos del miembro | Compruebe por separado la fuente y la autorización de la persona.                                |

Cuando un miembro envía un Skill del equipo a revisión, queda como pendiente en las notificaciones del propietario y administradores y en **Por gestionar** del inicio. Desaparece cuando alguien lo aprueba o rechaza, o su autor lo retira o elimina.

## Configurar Agents integrados

Los propietarios y administradores pueden abrir **Agents → Mis agentes → Agents integrados**. Cada fila muestra un resumen localizado de su propósito; elija **Configurar** para revisar la descripción completa de enrutamiento y los ajustes del equipo. Cambiar el idioma de la lista no reescribe la configuración guardada.

Si falla la carga de Skills, elija **Reintentar Skills** en el diálogo. Se conservan los Skills seleccionados y los demás campos sin guardar. Un catálogo vacío tiene su propio mensaje y las selecciones existentes siguen visibles. Revise antes de guardar; **Cancelar** deja la configuración del equipo sin cambios.

## Agent, Plugin, Outcome y Skill

Un **Agent** reúne un rol de trabajo y sus dependencias. Un **Plugin** agrupa Tools y Skills reutilizables para Agents y lo administran propietarios y administradores. Un **Outcome** describe el tipo de resultado que promete un Agent y puede mostrar evidencia o disponibilidad. Ninguno concede permisos. Un **Skill** es un método reutilizable. Guardar un borrador, publicar una versión, aprobar una publicación del equipo y activar un método para la sesión de una persona son acciones distintas con responsables distintos.

Si se deniega una acción, identifique el recurso y la operación exactos y compruebe, en ese orden, los límites de equipo, espacio, recurso, capacidad y datos. Consulte [Resolver problemas de acceso](permissions/troubleshoot-access.en-US.md).
