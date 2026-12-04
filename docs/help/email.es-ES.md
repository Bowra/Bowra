# Enviar correo electrónico

Cuando su equipo haya guardado su propia configuración en **Configuración del equipo → Servicio de correo**, puede pedir a Bowra en una conversación que envíe un correo con cuerpo de texto sin formato y archivos adjuntos opcionales. En una conversación con Lead, cada correo se envía solo después de que usted lo confirme en la página. La primera parte de esta guía es para quienes envían correo; la segunda, para propietarios y administradores que configuran el servicio.

## Enviar un correo desde una conversación

Indique en la conversación el destinatario, el asunto y el cuerpo, y pida a Bowra que lo envíe. Por ejemplo: «Envía un correo a customer@example.com con el asunto Actualización del proyecto y el siguiente cuerpo: …». También puede pedir que convierta los resultados del análisis de la conversación actual en un correo.

Cuando diga «envíalo a mi correo», Bowra puede buscar el correo de su propia cuenta sin pedirle que lo escriba de nuevo. Una dirección proporcionada explícitamente tiene prioridad. Si su cuenta no tiene correo, Bowra pedirá un destinatario. La confirmación de envío sigue mostrando la dirección exacta; compruébela antes de enviar.

### Confirmar antes de enviar

Antes de enviar cada correo aparece una confirmación bajo el paso de envío con la lista completa de destinatarios, el asunto, el cuerpo y los nombres y tamaños de los adjuntos. Revísela y elija **Enviar**. Si elige **No enviar**, o no hace nada durante el tiempo indicado, el correo no se envía y Bowra lo comunica en la conversación. Un correo enviado no se puede recuperar.

Después de decidir, la solicitud permanece en la conversación como un registro de una línea con su decisión. Si está en otra página, un aviso enlaza a la conversación y el título de la pestaña del navegador muestra cuántas acciones están pendientes.

Solo usted, quien inició la conversación, puede ver y confirmar el correo. Lead no puede enviarlo desde tareas programadas, Feishu u otros lugares donde no pueda confirmar en la página web.

### Cifras del correo

Los importes, porcentajes y otras cifras del cuerpo deben proceder de datos realmente recuperados en la conversación actual o de números que usted escribió en sus mensajes. Si una cifra del borrador de Bowra no se encuentra en los datos de esta conversación, no aparece la ventana de confirmación; Bowra corrige primero las cifras y después pide su confirmación.

Para enviar resultados de una conversación anterior, pida a Bowra que consulte de nuevo los datos pertinentes en la conversación actual y luego envíe el correo.

### Adjuntar un informe u otro archivo

Pida a Bowra que adjunte un archivo ya subido o generado en la conversación actual, por ejemplo: «Envía este informe PPT a mi correo como adjunto». El archivo debe pertenecerle y estar disponible en esta conversación y espacio. Para enviar un informe del lienzo, pida primero que se exporte a un archivo compatible; el lienzo en sí no es un adjunto.

Se admiten PPTX, DOCX, XLSX, PDF, CSV, TXT, PNG y JPEG. Puede enviar hasta 5 archivos con un tamaño conjunto de 10 MiB. Para archivos mayores, reduzca su tamaño o envíelos por separado. Un archivo inexistente, eliminado, no compatible o ilegible detiene todo el correo; Bowra no lo envía silenciosamente sin los adjuntos solicitados. Su proveedor de correo puede imponer límites adicionales.

Antes de confirmar, revise el destinatario, los nombres y tamaños de los archivos y los propios archivos. La comprobación numérica del asunto y del cuerpo no verifica el contenido de los documentos adjuntos. Tras confirmar se envía el contenido revisado, aunque el archivo guardado cambie mientras decide; si deja de estar disponible antes del envío, se impide la entrega.

Un Agent personalizado cuyo propietario seleccionó y publicó el recurso de correo envía bajo esa autorización sin pedir confirmación en cada ejecución. Se aplican los mismos límites de acceso y adjuntos.

### Cuando no hay servicio de correo configurado

Si el equipo no ha guardado su propia configuración, Bowra indica que el servicio no está disponible. También ocurre cuando **Configuración efectiva de entrega** muestra que se hereda la predeterminada de la instalación: esta solo se usa para correos del sistema, como invitaciones, verificación y restablecimiento de contraseñas, no para enviar desde conversaciones. Pida a un propietario o administrador del equipo que la configure como se explica a continuación.

## Configurar el servicio de correo del equipo

Los propietarios y administradores pueden configurar un servicio SMTP en **Configuración del equipo → Servicio de correo**. Después, las invitaciones, verificaciones, restablecimientos de contraseña y notificaciones usan primero la configuración propia del equipo, y sus miembros pueden enviar correo desde conversaciones como se describió antes.

### Pasos de configuración

1. Abra **Configuración del equipo → Servicio de correo**. **Configuración efectiva de entrega** indica si el equipo tiene configuración propia, hereda la predeterminada de la instalación o no tiene ninguna.
2. En **Conexión SMTP**, introduzca el servidor, puerto y cifrado proporcionados por su proveedor. Los puertos habituales son 465 (SSL/TLS) y 587 o 2525 (STARTTLS).
3. En **Autenticación**, introduzca el usuario SMTP y la contraseña o contraseña de aplicación. La mayoría de los servicios requieren una contraseña SMTP o de aplicación específica, no la contraseña de inicio de sesión. Una contraseña guardada no vuelve a mostrarse: el campo indica **Guardado**. Para cambiarla, elija **Reemplazar** e introduzca la nueva; **Mantener el valor guardado** conserva la anterior.
4. En **Identidad del remitente**, introduzca la dirección y el nombre visible. Al cambiar algo aparece una barra de guardado en la parte inferior: elija **Guardar**, o **Guardar y probar** para guardar y enviar un correo de prueba inmediatamente. Un valor que falta o no es válido se indica debajo de su campo, y si sale de la página con cambios sin guardar se le pregunta antes.
5. En **Configuración de envío efectiva**, elija **Enviar correo de prueba**. Se envía a su propio buzón y el resultado aparece debajo con la hora de la prueba. Si llega, la configuración funciona; si no, revise también la carpeta de correo no deseado.

Cuando el equipo ya no necesite configuración propia, elija **Borrar configuración…** al final de **Configuración de envío efectiva** y confirme; la opción solo aparece cuando el equipo tiene una guardada. El correo del sistema pasa a usar la configuración predeterminada de la instalación, si existe, y el envío desde conversaciones deja de estar disponible.

### Notas

- La edición en la nube (SaaS) solo puede usar servidores accesibles desde Internet público en los puertos 25, 465, 587 o 2525. Si introduce una dirección interna u otro puerto, al guardar se informa de que la política de seguridad bloquea la dirección o de que el puerto no es compatible. Use la dirección SMTP pública de su proveedor.
- Las instalaciones privadas pueden usar servidores internos y otros puertos.
- Solo los propietarios y administradores del equipo pueden ver y modificar la configuración del servicio de correo. Los demás miembros no ven esta entrada.
