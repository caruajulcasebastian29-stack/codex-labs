# Narración y voces 0.8.3

La referencia recibida deja claro el problema: el guion debe contar una historia a una persona que no conoce la película, en vez de listar menciones y preguntas. Se inspeccionaron imágenes y se transcribieron realmente 31,5 segundos con un modelo español local abierto; el ritmo estimado fue de 181 palabras por minuto. El entorno no admite escuchar el audio de forma subjetiva, por lo que no se afirma haber evaluado la interpretación emocional de esa voz. El clip no se distribuye con la aplicación.

## Cambios implementados

- Seis estilos de guion: historia cercana, comedia, romance, suspenso, drama y acción. La instrucción pide objetivos, obstáculos y consecuencias respaldados, comentarios breves y tono conversacional. Incluye ejemplos didácticos separados de la evidencia de la película. No adopta nombres ni chistes del canal de referencia.
- Detección de plantillas de informe y fórmulas repetidas. Una reescritura adicional por tanda intenta corregirlas usando las fuentes originales. Si no puede, conserva el borrador completo y señala lo pendiente. No se sustituye fidelidad por lenguaje más directo: una afirmación de un personaje sigue atribuida.
- Historial del guion antes de regenerar o restaurar, con recuperación desde la interfaz cuando las fuentes siguen siendo compatibles. Las correcciones manuales de versiones anteriores se conservan.
- Catálogo de cuatro voces Piper ya compatibles con el preparador existente. Los botones de la aplicación permiten elegir cuáles descargar; no se prepara todo sin solicitarlo.
- Muestras cortas por voz y estilo, con cancelación. No sustituyen la narración ni su caché. El texto de muestra es ficticio y está identificado; también se puede probar el primer párrafo del proyecto.
- Síntesis Piper por frases con una sola carga de modelo por párrafo, pausas según puntuación, variaciones moderadas de velocidad y entrada UTF-8 para Windows. No se altera artificialmente el tono ni se pretende clonación o actuación emocional.
- La caché de voz cambia de versión porque cambió la forma de sintetizar. Los archivos anteriores se conservan; al actualizar una narración se generan los fragmentos que requieren el tratamiento nuevo. La caché de bloques de película y transcribe.py no cambian.

## Qué debe comprobarse

Las pruebas controladas verifican instrucciones, reescritura acotada, preservación de fuentes e historial, validación de solicitudes, cancelación, muestras PCM y tiempos. No demuestran que un guion de un modelo real sea entretenido. Las muestras reales de Piper deben escucharse para evaluar claridad, pronunciación y gusto; una señal audible o una pausa más larga no prueba naturalidad.

Piper no tiene un control fiable de emoción o interpretación según el género. Los perfiles de voz disponibles ajustan ritmo y pausas. Una voz que actúe de forma expresiva requerirá evaluar otro modelo local; no se presenta esa capacidad como terminada. Tampoco se garantiza aprobación de YouTube, monetización, calidad narrativa de una película completa ni reconocimiento continuo de personajes.

## Validación local de esta entrega

Compilación correcta y 355 pruebas aprobadas, 3 omitidas. Incluye límites de prompts, reescritura acotada, historial/restauración, peticiones locales, FFmpeg/FFprobe reales, continuidad de tiempos, cachés y cancelación. La prueba del helper ejecuta Python/NumPy y el escritor WAV reales con inferencia Piper controlada; no equivale a escuchar un modelo real. Las pruebas de integración de modelos reales no se dan por aprobadas cuando sus modelos no están disponibles.

La prueba de navegador abrió un proyecto real de la aplicación con proveedores controlados: seis estilos, opciones antiguas sin campos nuevos, redacción en comedia, historial y restauración, muestra con el perfil seleccionado y narración guardada intacta. No hubo excepciones de ejecución ni desbordamiento horizontal en la vista móvil de 390 px. Esa prueba de interfaz emplea audio de prueba controlado y no evalúa naturalidad.

## Entrega verificada en Windows

La actualización nativa de 0.8.2 a 0.8.3 pasó, con cuatro archivos de avance de prueba, narración y notas anteriores conservados, herramientas y transcriptor intactos. Se prepararon realmente Davefx y Daniela desde los botones del motor y se sintetizaron dos muestras PCM mono a 48 kHz, con duraciones medidas de 5,908 s y 4,303 s. Las muestras no cambiaron voice.json. El commit f63521f292b9b739517b40501fc79599faa454c8 contiene el ejecutable probado y las dos muestras. Su SHA256 es 68f4eaf0d31ba4a5ccbcab5d050b215b719605158cdb34c94d8efbe8746daaf8 (755043 bytes).

La transcripción local adicional de las muestras generadas tuvo errores de reconocimiento, especialmente con nombres propios y la voz argentina. Se conservan los textos reconocidos en el informe; esta comprobación no se presenta como prueba de pronunciación perfecta ni naturalidad. La interpretación emocional, la fidelidad y la calidad narrativa de una película completa siguen sin certificarse.
