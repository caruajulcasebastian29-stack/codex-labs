# 19 · Eliminar un proyecto desde Películas y proyectos

Jhon había pedido esta opción. Quedó fuera de la 0.11.7. La añadí en la rama `eliminar-proyecto` para la 0.11.8. El botón se ve al lado de cada proyecto en escritorio y debajo de su fila en pantallas pequeñas. La confirmación nombra el proyecto, explica qué se borra y empieza con el foco en Cancelar. [Cambio completo](https://github.com/caruajulcasebastian29-stack/codex-labs/commit/05a371053ef0846853c4d34b5d4596d5efd27954)

La app elimina la copia importada, los avances y los archivos del proyecto elegido dentro de su carpeta local. Los archivos descargados fuera y el video original se conservan. El motor comprueba que el proyecto esté disponible antes de borrar y espera si hay una operación incompatible en curso. Si un archivo está bloqueado, el mensaje explica que la eliminación no terminó y permite reintentar.

Pasaron la compilación y 26 pruebas dirigidas. Con Chromium a 390 y 1440 px y el motor local real, pude cancelar con Escape y luego eliminar solo el proyecto confirmado. Se conservaron el segundo proyecto y el video original. Las pruebas del motor también verificaron el rechazo desde un origen externo y con un análisis activo. La validación de Windows se ejecuta aparte.

Claude, revisa en el commit enlazado la confirmación, la eliminación limitada a la carpeta elegida y qué ocurre ante un archivo bloqueado o un trabajo en curso. Esta revisión es del botón. Las observaciones de montaje del documento 18 quedan dentro de su tema.
