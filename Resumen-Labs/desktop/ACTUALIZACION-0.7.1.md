# Actualización 0.7.1: referencias de diálogo

Corrige el bloqueo «La IA citó un diálogo ajeno a este tramo» durante la
comprensión automática de bloques. El validador detectaba correctamente la
referencia inválida, pero el formato pedido al modelo permitía escribir
cualquier identificador y el contexto anterior exponía referencias antiguas.
La captura del usuario no incluye la respuesta del modelo ni permite identificar
el ID concreto que produjo el rechazo.

Ahora el esquema de cada petición limita las citas a los IDs exactos de sus
diálogos actuales. El contexto conserva nombres, dudas y acontecimientos, sin
presentar sus IDs anteriores como posibles citas. La memoria guardada mantiene
sus referencias originales y los tiempos de revelación.

Una respuesta con formato o citas inválidos se vuelve a solicitar, con un máximo
de tres intentos. No se sustituyen IDs por aproximación, no se eliminan citas
incorrectas para aceptar el resto y no se omiten acontecimientos como reparación.
Si los intentos se agotan, se informa del fallo y se conservan los avances. La
cancelación y los errores de conexión no se convierten en reintentos de citas.
La pantalla muestra el tramo actual y los reintentos durante la comprensión.

La revisión global también limita sus referencias a los acontecimientos y
diálogos que recibe. La validación del servidor sigue comprobando existencia de
fuentes, duplicados y orden de revelaciones.

## Recuperación del proyecto

La estructura de los checkpoints no cambia. Los análisis físicos y los bloques
terminados compatibles siguen siendo reutilizables. No se borran películas,
proyectos, modelos ni ediciones manuales. Una prueba reproduce el rechazo,
reinicia el procesador y demuestra que retoma sin repetir la transcripción.

Para actualizar, cerrar Resumen Labs desde su icono junto al reloj, ejecutar el
nuevo instalador en la misma carpeta y abrir el proyecto existente. Usar
**Retomar procesamiento** con las mismas opciones y el mismo modelo. No es
necesario volver a importar la película ni preparar de nuevo los componentes
que ya estén disponibles.

## Comprobación

La compilación y las 245 pruebas de desarrollo pasaron; otras 3 están omitidas.
Las pruebas nuevas incluyen referencias antiguas, respuestas mixtas, formato
inválido, agotamiento de intentos, cancelación, esquema enviado a Ollama,
revisión global y recuperación conservando el análisis.

El flujo de Windows aprobó las 245 pruebas, con 3 omitidas, y las 18
comprobaciones de la aplicación instalada. Ejecutó inferencia real con
`qwen2.5:3b` sobre seis diálogos sintéticos en tres ventanas y dos bloques. Los
seis acontecimientos conservaron citas válidas y tiempos absolutos. También
pasaron la revisión e integración global, con referencias válidas y orden de
revelación, además de instalación, voz, exportación, cierre y conservación de
proyectos al reinstalar y desinstalar.

Código comprobado: `ca4ef4edcebbe83dfb771e91980f60b3f71a8c53`.
Ejecutable e informe: carpeta `entregas` del commit
`4bf5857f3134b49f2af72663220dfc51c6a4d304`.
El instalador ocupa 652.417 bytes y su SHA256 es
`ba6c2bedf5f410d8298b75cd10e0c52180630dac08429f3ac132fdd827d6dbc7`.

Esa comprobación técnica no valida la película del usuario ni la comprensión
semántica o calidad narrativa de películas completas. La interacción manual,
SmartScreen y un PC limpio sin prerrequisitos siguen pendientes. El ejecutable
continúa sin firma de editor.
