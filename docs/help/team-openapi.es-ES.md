# Administrar el acceso OpenAPI del equipo

Los propietarios y administradores del equipo pueden abrir **Configuración del equipo → OpenAPI** cuando la función está disponible.

1. En **Administrar claves**, añada una clave con un nombre, los ámbitos que necesita la integración y una caducidad. Si deja la caducidad vacía, se aplica el valor predeterminado de 30 días. Seleccione la configuración predefinida de CI de Agents si la canalización externa necesita proponer y evaluar cambios en Agents.
2. Copie el token cuando aparezca y guárdelo junto con las credenciales del sistema que realizará las llamadas. El token completo solo se muestra una vez.
3. En **Documentación de la API**, consulte la ruta base, el endpoint exacto, el ámbito necesario y los ejemplos de solicitudes. El sistema que realiza la llamada envía la clave como token Bearer. Use la dirección del servicio a la que pueda acceder ese sistema, incluido el prefijo de la instalación. Puede descargar la referencia en formato Markdown.
4. Si falla una llamada, compruebe la clave, la acción y el resultado en **Registros de llamadas**. Compare el endpoint solicitado con los ámbitos y la caducidad de la clave activa. El registro muestra resúmenes seguros.

Desactive o revoque una clave para detener su acceso, incluido el de cualquier canalización que la utilice. Al regenerar una clave se sustituye el token anterior. Actualice el sistema que la utiliza antes de volver a depender de ella. La revocación conserva el historial de llamadas.
