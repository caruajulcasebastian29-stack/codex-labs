# Gato con Botas y Burro · actualización 0.8.7

## Uso

1. En el guion, elige **Gato con Botas y Burro** o uno de sus modos individuales. Elige humor juguetón o con descaro. Conserva la selección de acontecimientos respaldados por las fuentes.
2. Genera y revisa el borrador. Cada intervención muestra quién habla y permite editar únicamente ese turno, conservando las referencias. Editar el párrafo completo lo convierte en narración sencilla; la interfaz avisa antes de hacerlo. Las versiones anteriores siguen disponibles.
3. Prepara y asigna una voz local a cada personaje. El dúo requiere dos voces diferentes. Escucha las muestras antes de generar el audio completo.
4. Prepara, revisa y exporta el montaje. Un turno marcado como sketch pausa un fotograma citado y después continúa la imagen. El límite de 30 segundos se comprueba con el audio generado, no con una estimación del texto.
5. Opcionalmente, en **Presentadores 2D**, importa los PNG de los personajes y genera otro MP4 con los recortes en las esquinas. Un episodio individual solo necesita la imagen de quien habla. Las imágenes sustituidas se conservan en el historial del proyecto.

## Escritura implementada

La guía de personajes se basa en el [estudio de diálogos](estudio-dialogos-duo.md), con fuentes identificadas. Burro combina asociaciones rápidas, confianza y observaciones prácticas. Gato combina aplomo teatral, réplicas breves, vulnerabilidad y lealtad. Son pautas de escritura: no una certificación de imitación exacta del doblaje.

Cada escena recibe un plan cómico ligado a su evidencia. No hay un saludo, gag de spoiler, frase famosa ni intervención obligatorios. Una memoria local acotada conserva los remates publicados entre proyectos; evita duplicados textuales y similitudes léxicas fuertes. No garantiza detectar toda repetición de significado. El relato mantiene sus referencias y la escritura por personajes no recibe descripciones de acontecimientos futuros.

Las escenas identificadas como duelo, trauma o miedo serio reciben un tratamiento sin intervenciones cómicas. Esta detección por texto es conservadora y requiere revisión humana. No demuestra que todas las interpretaciones del modelo sean correctas.

## Límites visibles

- Las voces son modelos Piper elegidos por el usuario. No se han clonado las voces de los actores. La emoción escrita y los ajustes de ritmo no garantizan interpretación actoral.
- No se incluyen imágenes de personajes por defecto. Los PNG importados se mueven y se acercan según los turnos. No hay sincronía labial, manos articuladas ni una animación real de agarrar la cabeza del compañero.
- El resultado con presentadores es una exportación adicional; el montaje original se conserva. Una cancelación o fallo conserva el último resultado terminado.
- Las pruebas controladas verifican estructura, conservación y fallos. Las pruebas con FFmpeg verifican archivos, tiempos, audio y movimiento. Ninguna de ellas certifica que un chiste haga reír ni la calidad de una película completa.
- Continúan pendientes la revisión narrativa de películas completas y la evaluación humana de las voces y del humor.

## Datos conservados

La actualización sustituye la aplicación. No cambia los transcriptores ni las claves de análisis de bloques, y conserva películas, modelos, guiones y avances. La memoria de humor se guarda localmente junto a los proyectos y solo incorpora guiones publicados correctamente.

## Revisión de narración directa

La generación distingue las palabras de cada presentador de sus gestos. Ejemplos ficticios enseñan réplicas habladas; sus hechos no son fuentes de la película. La revisión identifica algunas descripciones de presentadores y oraciones repetidas, e intenta una reescritura acotada conservando las fuentes. Si no se corrige, conserva el borrador completo con avisos y evita añadirlo a la memoria de chistes. Son comprobaciones de patrones: no certifican la fidelidad de todos los hechos ni la gracia de un diálogo.

## Repeticiones literales recuperables

La limpieza automática se aplica solo a guiones recién generados por personajes y dentro del mismo acontecimiento. Retira copias literales de oraciones largas, conservando una aparición y todas las palabras nuevas y referencias. Da prioridad a conservar el relato obligatorio. Preguntas, acentos, puntuación e importes diferentes no se consideran la misma frase. No limpia automáticamente tus ediciones manuales.

Antes de publicar el texto limpio, conserva la versión completa en Historial de guiones con la etiqueta «Borrador original antes de retirar repeticiones». Puedes restaurarla y editarla. Las repeticiones literales se resuelven localmente; otros defectos detectados, como las acotaciones de presentadores, siguen recibiendo una reescritura acotada.

La generación de diálogo por personajes utiliza una variación moderada del modelo local. El análisis de hechos mantiene sus ajustes anteriores. Estos ajustes y comprobaciones no certifican la fidelidad ni el atractivo de una película completa.

## Estado y recuperación

Las consultas vuelven a leer el resultado si durante la consulta empieza o termina una redacción. Un fallo real al guardar el estado final se muestra explícitamente y conserva los guiones ya escritos; una redacción nueva elimina ese aviso anterior solo después de iniciar correctamente.

## Comentarios respaldados

Las opiniones de los presentadores tampoco deben atribuir olvidos, intenciones o sentimientos a los personajes sin evidencia. El tono con descaro se apoya en el contraste y la réplica; una grosería automática no sustituye un remate. Las metáforas y las reacciones propias del presentador siguen siendo posibles. Esta guía exige revisión del resultado real.
