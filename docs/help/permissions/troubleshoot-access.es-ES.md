# Resolver problemas de acceso

Si falta una entrada, un Agent contratado no puede ejecutarse o se deniega una consulta de datos, parta del síntoma observado y contacte con el responsable de ese ámbito.

## Confirme primero estos tres puntos

1. Compruebe la cuenta, el equipo y el espacio actuales.
2. Identifique la acción fallida: encontrar un recurso, editar, publicar o ejecutar una tarea.
3. Anote el mensaje exacto, el nombre del recurso y la hora. No envíe contraseñas, secretos ni datos de negocio completos en una solicitud de asistencia.

## Un Agent es visible, pero no se puede ejecutar

Abra **Mis Agents contratados**. Vuelva a activar el Agent si aparece desactivado. Si se revocó el acceso, pida al autor que revise su audiencia y a un administrador que compruebe la pertenencia al equipo y al espacio. Si está contratado pero no disponible, revise el aviso: el autor comprueba la publicación y las dependencias, mientras que un administrador del equipo revisa las conexiones. Vuelva a intentarlo en un espacio autorizado después de corregir el problema.

## Un Agent se ejecuta, pero no puede consultar datos de Datarc

1. Un propietario o administrador del equipo confirma que haya una **Fuente de datos del equipo** activa en **Centro de capacidades → Conexiones → Conexiones del equipo**, en el bloque **Datarc** del grupo **Servicios integrados**.
2. El responsable de la integración de Datarc confirma que su usuario de Bowra tenga una identidad de datos válida. Nunca use la cuenta de otra persona como prueba de acceso.
3. Si se le solicita, elija un workspace de Datarc de los disponibles para su identidad. Si no aparece, el responsable de permisos de datos debe actualizar el acceso de esa identidad.
4. Repita la consulta original en el espacio correcto y compruebe el alcance de los datos. Un resultado vacío también puede deberse a filtros, período o calidad de los datos.

El espacio de Bowra y el workspace de Datarc son objetos distintos. El acceso a uno no implica acceso al otro.

Un problema de acceso a Datarc no impide consultas de Power BI autorizadas por separado, análisis de archivos subidos ni cálculos. Indique en su solicitud la fuente que desea usar. Una tarea que solo use Power BI no requiere elegir un workspace de Datarc, y el análisis de archivos utiliza los datos subidos sin sustituirlos silenciosamente por resultados de una base de datos.

## No puede editar o publicar

Compruebe que sea el autor del recurso, que use la versión personal en lugar de la página de detalles del equipo y que haya guardado el cambio. Una aprobación pendiente significa que sus compañeros siguen usando correctamente la versión anterior. Un propietario o administrador del equipo gestiona las aprobaciones y la configuración general; el responsable de la instalación gestiona las funciones no disponibles o problemas de licencia.

## Un informe es visible, pero sus adjuntos o datos de origen no

Compruebe por separado los permisos del informe, los adjuntos y los datos de origen. Un informe compartido puede incluir su contenido generado sin conceder acceso a la conversación privada, archivos o identidad de datos del autor. Pregunte al propietario del archivo o informe por los adjuntos y al responsable de permisos de datos por una consulta nueva.

Si una regla de política parece guardada, pero se sigue realizando una llamada, confirme el recurso y la acción de la regla y pregunte al responsable de la instalación si el modo de aplicación está activado. Verifique la acción corregida con la identidad restringida.
