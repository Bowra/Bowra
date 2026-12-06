# Seguridad y cálculo aislado

La ejecución de código necesita un entorno aislado y un ejecutor compatibles, configurados por separado. Esta versión de código de Community no incluye un despliegue de ejecución validado. Consulte al administrador sobre los límites y las bibliotecas disponibles en la instalación.

Los propietarios y administradores del equipo ajustan la duración predeterminada y máxima en **Configuración del equipo › Límites de ejecución › Cálculo en entorno aislado**. La página muestra el límite de la instalación; el máximo del equipo no puede superarlo. Guarde los cambios para tareas nuevas o elija **Usar valores predeterminados de la instalación**, revise y guarde para volver a heredarlos. Las tareas en curso conservan sus límites iniciales.

Los propietarios y administradores ajustan la duración en **Configuración del equipo → Agents → Límites de ejecución → Cálculo en entorno aislado**. Guarde los cambios para las tareas nuevas; las tareas en curso conservan sus límites iniciales.

El código se ejecuta sin acceso general a la red, con archivos limitados a la tarea y límites de recursos y duración. Una tarea no recibe las credenciales ni el sistema de archivos del host. El administrador debe verificar el aislamiento, las imágenes y la recogida de archivos con el ejecutor instalado. Un tiempo de espera agotado no es lo mismo que un ejecutor inaccesible.

Proporcione solo los datos necesarios y no incluya secretos. Use integraciones explícitas para servicios externos. Revise los resultados antes de compartirlos. Para abrir un archivo ya generado, pida reutilizarlo: sigue requiriendo acceso al archivo original en el mismo espacio y no se hace público.
