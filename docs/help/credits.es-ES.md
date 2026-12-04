# Consultar y asignar créditos

Use esta guía cuando vea un mensaje de créditos agotados o necesite asignar créditos a un miembro. Los propietarios y administradores pueden asignar créditos del equipo.

## Cómo funcionan los créditos

- El análisis consume créditos por mensajes, continuación tras aclaraciones, preguntas desde canales conectados, pruebas de flujos y tareas programadas.
- Los cargos se basan en el contenido realmente procesado durante un turno y se aplican al finalizarlo.
- El trabajo nuevo cuenta por separado los tokens de entrada, entrada recuperada de caché y salida de cada modelo. Cada recuento se multiplica por la tarifa registrada para esa llamada; los recuentos ponderados se suman para todo el trabajo, se dividen entre 1000 y se redondean hacia arriba una sola vez. Los multiplicadores predeterminados son 1. Los registros antiguos conservan su cálculo original. Un proveedor que informe de los tokens en caché por separado de la entrada puede mostrar un cargo distinto con el cálculo nuevo incluso si los tres multiplicadores son 1.
- Una persona necesita créditos personales y créditos disponibles en el fondo del equipo para iniciar análisis nuevo.
- Al comienzo de cada período mensual, los saldos personales y el fondo del equipo se recargan hasta su cuota mensual. Los saldos iguales o superiores a esa cuota se conservan íntegramente.

## Comprobar y resolver créditos agotados

El indicador superior derecho muestra sus créditos restantes. Por debajo del 20 % cambia de color e indica la proporción restante; por debajo del 5 % adopta el color de aviso e indica que casi se han agotado. Una vez agotados muestra **Sin créditos**; si el saldo es negativo, el resumen indica cuánto uso superó la asignación del período. Seleccione el indicador, o pulse Intro cuando tenga el foco, para abrir un resumen con su plan, una barra de uso de la asignación, la fecha de reinicio y un aviso cuando quede poco crédito. Pulse Esc o seleccione fuera para cerrarlo. En un teléfono o ventana estrecha, el indicador está al final del menú de navegación y el resumen se abre desde abajo. Si su rol permite ver los créditos del equipo, también enlaza a sus propios detalles de uso. **Configuración personal → Cuenta** muestra el saldo y la asignación mensuales.

Cuando se agotan los créditos no se puede iniciar trabajo nuevo. En una conversación ya en curso, los Agents se detienen en su siguiente paso, indican qué terminaron y qué queda pendiente, y no se inicia ningún Agent nuevo en ese turno. La respuesta indica si se agotaron los créditos del equipo o los suyos y que un propietario o administrador debe añadir crédito. Puede continuar después; el uso realizado hasta ese momento todavía puede dejar el saldo mostrado ligeramente negativo. Una vez asignados créditos, vuelva a intentar la misma tarjeta de aclaración o el seguimiento fallido; no necesita recrear la pregunta.

Contacte con un propietario o administrador del equipo para solicitar crédito.

## Asignar crédito a un miembro

Para propietarios y administradores del equipo:

1. Abra **Consola de administración → Créditos y facturación**.
2. Busque al miembro en **Usuarios** y elija **Asignar créditos**.
3. Introduzca el importe, registre opcionalmente un motivo y confirme. El importe se descuenta del fondo del equipo.
4. Si el fondo es insuficiente, elija **Ajustar créditos del equipo**, establezca la nueva asignación y el motivo, y vuelva a asignar.

También puede cambiar directamente la asignación, el plan o el saldo de un miembro. Confirme que se haya actualizado su **Saldo / asignación**. Un saldo negativo se compensa primero. Un fondo del equipo en cero bloquea los análisis nuevos para todos, aunque una persona conserve saldo.

Para guardar una copia del historial de créditos de un miembro, abra sus detalles desde **Usuarios** y seleccione **Descargar libro de créditos CSV**. El archivo contiene el libro de ese miembro; el menú **Descargar CSV** de la página principal ofrece exportaciones de todo el equipo.

Los detalles de uso muestran el modelo registrado para cada cargo nuevo. Despliegue una fila para ver los recuentos de entrada, entrada en caché y salida y los multiplicadores usados. Si se usaron varios modelos, cada uno aparece por separado. Si una llamada no se puede asociar con un recibo confirmado del modelo, el uso restante aparece como desconocido y usa multiplicadores de 1; los registros antiguos también pueden carecer de modelo. El CSV del libro del miembro incluye los nombres de modelos y el uso registrado.

Use **Restablecimiento del periodo** para aplicar la misma regla de recarga al fondo del equipo y a los miembros activos. Puede usar sus cuotas actuales o actualizarlas según los valores predeterminados del plan. Revise la vista previa antes de confirmar. Si no se carga, seleccione **Reintentar**. Puede realizar un restablecimiento manual cada 24 horas.

Relacionado: [Roles y permisos del equipo](permissions/team-roles.en-US.md).
