# Iniciar sesión, registrarse y restablecer la contraseña

Las páginas de inicio de sesión, registro, restablecimiento de contraseña e invitación muestran el nombre, el logotipo y los colores de tu equipo, y siguen el ajuste claro u oscuro de tu dispositivo.

## Iniciar sesión

1. Abre la dirección que te proporcionó tu equipo. Si usa cuentas de empresa o Feishu, los botones aparecen arriba: elige «Iniciar sesión con tu cuenta de empresa» o «Iniciar sesión con Feishu» y sigue las indicaciones.
2. Para usar correo y contraseña, introdúcelos debajo de «o inicia sesión con correo» y selecciona «Iniciar sesión».
3. El botón con forma de ojo al final del campo de contraseña permite mostrarla u ocultarla.

Si el formato del correo es incorrecto o falta un campo, aparece un mensaje debajo de ese campo. Si ves «El correo o la contraseña son incorrectos», el correo permanece escrito y la contraseña se borra; vuelve a introducirla. Para proteger las cuentas, la página no indica cuál de los dos datos era incorrecto. Después de demasiados intentos, espera el tiempo indicado y vuelve a intentarlo.

Tras iniciar sesión, regresarás a la página que intentabas abrir.

Si se indica que la dirección pública no está disponible, vuelve a abrir la dirección completa de la aplicación que te proporcionó tu equipo y usa el botón de inicio de sesión de esa página. Conserva cualquier ruta que aparezca después del dominio. Si el error continúa, pide al propietario del equipo que revise el acceso público del equipo. No añadas un puerto interno del servidor a la dirección.

## Correo aún sin verificar

«Verifica primero tu correo» significa que todavía no se ha abierto el correo de verificación de esta cuenta. Abre su enlace y después inicia sesión. Si no ha llegado, selecciona «Reenviar correo de verificación» (puedes volver a enviarlo después de 60 segundos) y revisa la carpeta de correo no deseado.

## Crear una cuenta

«Registrarse» solo aparece donde se permite el registro público. Si ves «Pide una invitación al administrador de tu equipo», solicita una invitación a un administrador.

1. Introduce tu correo y una contraseña. El nombre visible es opcional.
2. La contraseña necesita al menos 8 caracteres e incluir letras y números; cada requisito debajo del campo se marca a medida que escribes.
3. Vuelve a introducir la contraseña en «Confirmar contraseña» y selecciona «Crear cuenta».

Si debes verificar el correo, verás «Revisa tu correo». Si escribiste una dirección incorrecta, selecciona «Volver y cambiarla».

Si ves «Tu cuenta está lista», la cuenta se creó, pero todavía no se pudo enviar el correo de verificación. Selecciona «Reenviar correo de verificación» para volver a intentarlo; durante unos 15 minutos después del registro, la página muestra el resultado de cada intento. Después solo confirma que se solicitó el reenvío y debes esperar un minuto entre intentos. Si sigue sin llegar, pide al administrador del equipo que revise la configuración de correo (o la dirección de la aplicación, cuando la página lo indique) y facilítale la referencia mostrada.

## Olvidé mi contraseña

1. En la página de inicio de sesión, selecciona «¿Olvidaste tu contraseña?», introduce el correo con el que accedes y selecciona «Enviar enlace de restablecimiento».
2. Cuando veas «Revisa tu correo», abre el enlace del mensaje. Para proteger las cuentas, la página muestra el mismo mensaje tanto si el correo está registrado como si no.
3. En «Establecer una nueva contraseña», introduce la contraseña nueva dos veces y selecciona «Guardar nueva contraseña».
4. Verás «Contraseña actualizada». Al usar el enlace del correo «¿Olvidaste tu contraseña?», tu dirección queda verificada automáticamente y se inicia la sesión. Selecciona «Abrir» para continuar. Si el enlace lo creó un administrador, selecciona «Ir a iniciar sesión» y accede con la nueva contraseña.

Los enlaces de restablecimiento por correo son válidos durante 24 horas. Los enlaces de un administrador se pueden usar una sola vez y caducan. Si ves «Este enlace ya no funciona», selecciona «Solicitar un nuevo enlace de restablecimiento».

«No podemos enviar correo en este momento» significa que tu equipo no ha habilitado el envío de correo. Pide ayuda al propietario del equipo o a un administrador: pueden crear un enlace de restablecimiento para ti desde la página de miembros.

## Aceptar una invitación

Abre el enlace del correo de invitación. La página muestra el equipo o espacio al que te invitan, tu rol, el correo invitado y cuándo caduca la invitación. Si quien te invitó tiene un nombre visible, también lo muestra.

- Si aún no tienes cuenta, selecciona «Crear perfil», establece una contraseña para el correo invitado y continúa. El correo lo determina la invitación y no se puede cambiar.
- Si ya tienes cuenta, selecciona «Iniciar sesión» y vuelve a la invitación después de acceder.
- Si tu equipo usa cuentas de empresa, continúa con la cuenta que corresponda al correo invitado.
- Si accediste con otra cuenta, selecciona «Cerrar sesión y cambiar de cuenta» y usa la cuenta invitada.

Si la invitación ha caducado o se ha revocado, pide a quien te invitó que envíe otra. Si se indica que ya se aceptó, inicia sesión. Una invitación solo concede acceso al equipo o espacio; no cambia los permisos de fuentes de datos como Datarc.

## Cambiar el idioma

Usa el botón de idioma al pie de la página. La página se recarga en el nuevo idioma; se conserva el correo escrito, pero tendrás que volver a introducir la contraseña.

## Primer inicio de Bowra Community

Una instalación nueva de Community abre la página de configuración del primer propietario. Pide a la persona que administra el servidor la prueba de configuración e introduce el nombre del equipo, tu correo y una contraseña segura. Esa persona obtiene la prueba con `python -m bowhead_gateway.installation setup-token` en el entorno de la aplicación en ejecución. Mantenla privada.

Cuando termine la configuración, inicia sesión normalmente y configura los modelos del equipo. La configuración solo puede crear el primer propietario una vez; los demás miembros se unen mediante la administración del equipo. Community no necesita activación ni renovación comercial y no tiene un límite de usuarios integrado. Los permisos del equipo y los presupuestos de uso configurados siguen aplicándose.
