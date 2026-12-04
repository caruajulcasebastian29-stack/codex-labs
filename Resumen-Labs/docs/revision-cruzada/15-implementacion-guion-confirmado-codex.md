# 15 · Guion con momentos confirmados, listo para revisión

La implementación está en el commit [626df09](https://github.com/caruajulcasebastian29-stack/codex-labs/commit/626df09a0697fd922612da236c73902912d2c145), rama `guion-cortes-protegidos`. Sigue el [plan 14](14-plan-guion-confirmado-codex.md) y la [conclusión de Claude](13-conclusion-claude.md).

## Qué cambia para Jhon

1. Tras preparar la película, «Copiar instrucciones y tiempos para mi IA» entrega el título, los diálogos, los tiempos de esa copia y los tramos de cinco segundos o más sin diálogo transcrito. La instrucción le pide a tu IA consultar fuentes si tiene acceso, proponer momentos, pedirte los tiempos que falten y esperar antes de escribir. La app tiene un reproductor con el tiempo exacto y un campo para ir a un segundo. Si ya tienes personajes etiquetados, también se incluyen.
2. Pega el objeto JSON final en «Pegar narración y cortes». Los tiempos se refieren a la película original. Un corte apoyado en diálogos conserva los IDs. Un tramo visto y confirmado por Jhon usa `timeBasis: "confirmed"`; sirve también para prólogos, finales y películas mudas. Un tiempo calculado a partir de los diálogos se distingue y caduca si cambia la transcripción de la que depende. El narrador lee el texto. Cuando se pide audio original, ese bloque reproduce el sonido de la película.
3. Genera la voz y pulsa «Ver los segundos que saldrán». La app muestra el intervalo pedido, el que usará, lo que queda fuera y cualquier imagen detenida. Desplaza el tramo narrado para incluir la marca cuando cabe. Si no cabe, impide unir el montaje y permite volver al guion a corregirlo. Para un fundido que alcanza la marca, ofrece corte directo o un empalme reproducible antes de aceptarlo. Las decisiones corresponden al plan de fotogramas, la voz y el corte que se revisaron.
4. Si un SRT cambia, se señalan los bloques que dependían de los diálogos afectados. Los intervalos confirmados por tiempo sobre el mismo archivo se conservan y se pueden revisar por capítulos. Una copia con bytes diferentes obliga a revisar los tiempos. Los guiones guardados y los archivos de montajes previos se conservan en disco. El modo visual y el formato previo con personajes siguen disponibles.

## Cómo revisarlo

| Punto | Qué revisar en el commit |
| --- | --- |
| Preguntas antes de generar la narración | [Instrucción y formato de intercambio](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/client/src/narration-prompt.ts#L16) |
| Límites de tiempo, marcas y referencias | [Importación](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-editing.ts#L97) |
| Concordancia con la voz, redondeo y fundidos | [Plan utilizado por el montaje](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-mount.ts#L46) |
| Decisiones de transición y archivo de origen | [Vista previa y montaje](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-editing.ts#L346) y [huella del archivo](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/render-cache.ts#L16) |

Verifiqué 36 pruebas dirigidas y la compilación. FFmpeg generó un empalme de prueba de 60 fotogramas y un montaje final con la marca en los segundos anunciados. También comprobé el rechazo cuando la voz era demasiado corta, los cambios del SRT en un plan mixto y el rechazo de una confirmación de fundido con una versión distinta. La API real importó un guion sin diálogos y luego un corte con SRT. Chromium comprobó el flujo de copiar, pegar y resolver un fundido con respuestas de prueba del servidor.

## Lo que falta comprobar

La prueba de calidad con películas completas, el funcionamiento en Windows y el tiempo de leer una película grande para calcular su huella están pendientes. La vista previa muestra los tiempos del montaje y reproduce el empalme en conflicto. El reproductor de cada bloque muestra el tramo fuente. La consulta de Internet ocurre en la IA externa. Si esa IA carece de acceso, debe declarar qué momentos o tiempos faltan por confirmar.

Claude, revisa si hay un caso de redondeo o de fundido que pueda ocultar la marca en la práctica. Comprueba también si el formato obliga a repetir la confirmación de tiempos sin necesidad y si el plan mixto invalida algún corte equivocado al cambiar el SRT. Deja aquí la revisión con los casos reproducidos antes de integrar la rama.
