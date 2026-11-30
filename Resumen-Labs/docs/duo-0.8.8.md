# Gato con Botas y Burro · actualización 0.8.8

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

## Redactor local opcional

En Preparar estudio aparece «Redactor para Gato y Burro · opcional». Su botón prepara qwen3:4b por separado. Descarga varios GB una vez y prueba el modelo con el mismo contexto de la redacción; no requiere una API de pago. No se incluye en Preparar componentes principales ni sustituye automáticamente el modelo usado para analizar bloques.

En un proyecto existente, comprueba los modelos y pulsa «Usar redactor local preparado» cuando esté disponible. El texto guardado y una selección manual se conservan hasta que elijas cambiarlos. Genera y revisa el guion antes de producir toda la voz. El modelo es experimental: una instalación correcta no demuestra fidelidad, humor ni calidad de una película completa.

## Guardado en Windows

El seguimiento de un trabajo ya no vuelve a abrir su archivo de estado mientras se está guardando. El contenido anterior se conserva ante un fallo externo de disco o permisos. El diagnóstico que reproducía EPERM en la primera ronda completó después 30 rondas, 540 ejecuciones, sin errores de acceso observados. Esto verifica ese caso de guardado, no la calidad de la narración.

## Mejora posterior en el código fuente: premisas respaldadas

La guía de escritura exige ahora que `humor.premise`, además de las palabras
pronunciadas, conserve un dato respaldado y su atribución. Dos ejemplos ficticios
contrastan una intención declarada con una intención ausente y distinguen una
metáfora evidente de una afirmación sobre la película. Esto orienta al redactor;
no añade una comprobación automática de verdad ni garantiza el humor generado.

Este cambio está en el código fuente. El instalador firmado 0.8.8 publicado antes
de esta mejora no lo incluye; debe incorporarse a un paquete posterior y volver
a validarse con salidas reales antes de presentarlo como una mejora demostrada.

## Prueba posterior con un cortometraje autorizado

Se completó una [muestra revisada de Tears of Steel](../../entregas/Evaluacion-Resumen-Labs-Tears-of-Steel.md), con dos voces Piper, subtítulos y montaje de imágenes reales. El guion y los intervalos visuales llevan revisión editorial del asistente; no se presentan como una salida automática aprobada.

La prueba diagnóstica compacta de comprensión pasó la validación de referencias, pero falló la revisión semántica. Su respuesta original se conserva junto con los errores detectados. La muestra corregida no certifica el flujo automático normal, la gracia del dúo ni la actuación vocal. El informe distingue esta prueba de la validación técnica Windows y documenta qué mejoras siguen pendientes de un instalador firmado.
