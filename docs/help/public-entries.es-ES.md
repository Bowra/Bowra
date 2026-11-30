# Configurar direcciones de acceso público

Los propietarios y administradores del equipo abren **Configuración del equipo → Acceso público** para administrar las direcciones visibles en el navegador que Bowra puede usar en enlaces generados, invitaciones y retornos de autorización.

1. Seleccione **Añadir entrada** e introduzca el esquema, el nombre de host, el puerto opcional y el prefijo de ruta de la instalación, por ejemplo `/bowhead`. Use la dirección a la que realmente acceden las personas y los servicios externos. No incluya parámetros de consulta ni fragmentos.
2. Abra el enlace de verificación de un solo uso en un navegador que pueda acceder a esa dirección. Confirme que vuelve a esta instancia de Bowra. Si el enlace caduca, genere uno nuevo. Compruebe de nuevo que la lista muestre una entrada activa.
3. Use **Establecer como predeterminada** para la dirección que se utilizará cuando un trabajo en segundo plano necesite generar un enlace del equipo. Al sustituir una dirección predeterminada, verifique la nueva antes de desactivar la antigua. Compruebe las invitaciones y los retornos vinculados a la dirección anterior y actualícelos cuando corresponda.

Si falla la verificación, compruebe el dominio, la ruta del proxy y el prefijo completo desde la red del destinatario. El inicio de sesión normal sigue la dirección que abrió el visitante. Las direcciones registradas aquí ayudan a generar enlaces y retornos de autorización.
