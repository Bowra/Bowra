# Google Workspace

Con Google Workspace conectado, los Agents pueden leer los documentos, hojas y presentaciones de Google que usted comparta, ver su calendario y escribir resultados en Google cuando lo pida expresamente, sin una confirmación separada. Todo ello usa su propio acceso de Google. Cada miembro usa exclusivamente su propia autorización; nadie más, incluidos los administradores del equipo, puede leer o usar sus datos de Google.

## Administradores: configurar la conexión del equipo

Solo los propietarios y administradores pueden configurar la conexión. Se usa la aplicación de Google Cloud de su empresa; Bowra no proporciona una compartida.

1. En la consola de Google Cloud, cree un cliente OAuth de tipo «Aplicación web» con tipo de usuario «Interno», solo para su organización.
2. Abra **Centro de capacidades → Conexiones → Conexiones del equipo**, elija **Añadir conexión** arriba a la derecha y después Google Workspace en **Servicios integrados**. Copie la **URI de redirección autorizada** mostrada en las URI autorizadas del cliente y el **origen JavaScript autorizado** en sus orígenes autorizados. Use una dirección HTTPS estable aceptada por Google. Se prefiere una entrada pública verificada del equipo; de lo contrario se usa la dirección de acceso actual. Registre en Google la URI de retorno completa mostrada.
3. Declare los permisos indicados en la pantalla de consentimiento OAuth.
4. De vuelta en Bowra, introduzca Client ID, Client Secret y el dominio de Google Workspace y active las capacidades necesarias:
   - Básica, obligatoria: leer y escribir archivos elegidos por miembros en Bowra y crear nuevos Docs, Slides y Sheets.
   - Lectura mediante enlace: leer cualquier archivo Doc, Sheet o Slides enlazado por un miembro.
   - Editar Docs y Slides existentes y escribir en Sheets existentes: modificar archivos que el miembro pueda editar.
   - Calendario: ver los eventos del calendario propio del miembro; desactivado por defecto.
5. Para usar **Seleccionar de Google Drive** en conversaciones y la base de conocimiento, cree una clave API de navegador en Google Cloud cuyas restricciones de sitios incluyan la dirección de su equipo y `https://docs.google.com/*`; introduzca la clave y el número de proyecto en Bowra.
6. Elija **Autorizar con mi cuenta de Google**, complete una autorización con su propia cuenta empresarial para confirmar la configuración y active la conexión.

La tarjeta muestra cuántos miembros autorizaron. Cambiar Client ID o Client Secret revoca las autorizaciones de Google de todos; cada persona debe volver a conectarse. Bowra nunca solicita leer correo ni explorar todo Drive.

Si su proxy inverso o pasarela de seguridad establece una política de seguridad de contenido, permita `accounts.google.com`, `apis.google.com` y `docs.google.com`; de lo contrario, **Seleccionar de Google Drive** no podrá abrirse.

## Miembros: conectar su cuenta de Google

Cuando el equipo active Google, elija **Conectar Google** en **Centro de capacidades → Conexiones → Mis conexiones** y autorice con la cuenta empresarial cuyo correo coincida con el de inicio de sesión de Bowra. La autorización se rechaza si los correos difieren o la cuenta queda fuera del dominio de la empresa.

Puede desconectarse en cualquier momento en Mis conexiones. Cuando caduque la autorización o un administrador active una capacidad nueva, la tarjeta pedirá volver a conectarse o actualizarla.

## Usarlo en una conversación

- Leer archivos: pegue el enlace a un Google Doc, Sheet o Slides, o elija **Seleccionar de Google Drive** en el menú **+** del cuadro de mensaje; los archivos elegidos se insertan en el cursor como líneas de «nombre enlace». El Agent los lee con su acceso; los archivos largos se leen por partes. Un enlace de Google Doc que seleccione una pestaña lee esa pestaña; uno sin selección lee todas, incluidas las anidadas.
- Ver su calendario: pregunte, por ejemplo, «¿Qué reuniones tengo la semana que viene?». El equipo debe tener activa la capacidad Calendario.
- Escribir en Google: solicítelo expresamente, por ejemplo «Escribe este análisis como Google Doc» o «Añade los resultados a esta hoja». El Agent escribe directamente; si no sabe con certeza qué archivo o sección cambiar, o el rango de una hoja ya tiene datos, pregunta primero. La escritura solo ocurre en conversaciones web. Después aparece a la derecha una tarjeta del archivo en el lienzo con la hora de escritura; por defecto muestra una instantánea del contenido en ese momento. Cambie entre **Instantánea** y **Vista previa en directo** para ver la vista actual de Google: el navegador debe tener iniciada la cuenta correspondiente y algunos navegadores no pueden mostrarla. Una línea bajo la vista explica que Google puede impedir la inserción o necesitar inicio de sesión; vuelva a la instantánea o abra el archivo en Google. También puede elegir **Abrir en Google** para abrirlo en otra pestaña.

Antes de escribir, Bowra comprueba que las cifras procedan de datos recuperados en ese turno y rechaza la escritura si no es así. Si se envió una solicitud de escritura y su resultado es desconocido, la respuesta indica que compruebe Google; nada se reintenta automáticamente. Puede deshacer errores desde el historial de versiones de Google Docs o Slides.

Para un Google Doc con varias pestañas, comparta el enlace de la que quiera cambiar. Si el enlace no selecciona una, el Agent pide elegirla antes de escribir. El reemplazo de texto solo afecta a esa pestaña. En Sheets, una fórmula cuenta como dato existente aunque su resultado parezca vacío; los valores vacíos de una sobrescritura acordada borran las celdas correspondientes.

## Importar a la base de conocimiento

En la base de conocimiento, abra el diálogo de carga y elija **o Importar de Google Drive** bajo la zona de archivos; después elíjalos. Se importan hasta 20 a la vez; repita para los demás. Google Docs, Sheets y Slides se convierten a los archivos Office correspondientes; Google no puede exportar archivos de más de 10 MB, por lo que debe dividirlos o guardarlos por separado. Los archivos importados no se sincronizan con el original; vuelva a importarlos si cambia.

## Preguntas habituales

- No aparece **Conectar Google**: el equipo aún no ha activado Google. Consulte a un administrador.
- No se puede abrir un archivo: es posible que no tenga acceso o que el equipo no haya activado **Lectura mediante enlace**. Elíjalo con **Seleccionar de Google Drive**.
- **Seleccionar de Google Drive** no se abre: abra Bowra desde la dirección registrada del equipo o pida a un administrador que revise las restricciones de sitios de la clave API.

Use el origen mostrado en el navegador para los orígenes JavaScript, incluido cualquier puerto no estándar. Si accede a Bowra desde varias direcciones, incluya cada origen en las restricciones de la aplicación y la clave API de Google. Los metadatos de entradas públicas no bloquean la página de configuración ni el inicio de autorización; Google sigue exigiendo que el retorno registrado coincida exactamente.
