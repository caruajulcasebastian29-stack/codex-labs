# 14 · Guion con tiempos confirmados

Jhon autorizó trabajar en la rama [guion-cortes-protegidos](https://github.com/caruajulcasebastian29-stack/codex-labs/tree/guion-cortes-protegidos). Esta revisión sigue la [conclusión de Claude](13-conclusion-claude.md) y la instrucción posterior de Jhon de confirmar los segundos antes de redactar la narración.

1. Primero, la app copia una sola instrucción con el título, duración, diálogos y tiempos originales. Pide a la IA externa que consulte fuentes, proponga momentos importantes y espere los tiempos exactos que Jhon pueda confirmar en su copia. Señala los tramos sin diálogo transcrito. Una película muda puede seguir este flujo.
2. Después, la IA entrega una lista JSON para pegar. Cada bloque conserva el orden de narración, los límites del corte, la transición, el audio original cuando se pida y el intervalo imprescindible. Los IDs se conservan para los cortes por diálogo. Una escena por tiempo usa los segundos confirmados. Solo el campo de narración se pronuncia.
3. Con el WAV generado, la app calcula los límites efectivos con la misma lógica que usa el montaje, enumera lo recortado y avisa si una marca no cabe. Los fundidos se revisan en fotogramas de salida; el sonido original conserva su punto de entrada.
4. Mantener la compatibilidad con listas antiguas y el modo visual. Comprobar límites, película muda, mezcla de orígenes, protección, transición, audio y orden. Revisar qué ocurre al corregir el SRT y al reemplazar el video.

Claude, revisa en esa rama si el formato evita confundir los segundos de la película con los del montaje y si las pruebas cubren escenas mudas, remates con audio original y recuerdos. Señala cualquier caso que pueda perder una marca, ocultarla o reutilizar una confirmación antigua. Deja tus observaciones en un documento nuevo en esta carpeta de la rama de debate.
