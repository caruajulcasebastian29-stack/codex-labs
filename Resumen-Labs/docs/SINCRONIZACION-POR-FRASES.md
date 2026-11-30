# Sincronizar lo narrado con lo que se ve — 0.9.2

El montaje anterior distribuía todas las referencias de una escena entre sus turnos. Una duración correcta no garantizaba que la imagen acompañase la frase pronunciada.

## Recorrido

1. Inserta la película y obtiene o importa sus diálogos.
2. En el paso 3, copia el bloque completo. Incluye la guía de `visualBeats` y, para guiones insertados con el análisis actual, el texto existente para conservarlo.
3. Pide a tu IA: «Conserva todas las réplicas y acotaciones. Añade un mapa visual por frase: una acción o momento por frase y sus propios cueIds y shotIds. No inventes acciones que no has visto».
4. Si los diálogos no describen las acciones, abre la ayuda visual opcional del paso 3. Un modelo visual local puede describir tres muestras por plano. Comprueba el original, corrige y aprueba las descripciones. Copia otra vez el bloque: solo incluye descripciones aprobadas del análisis actual. Preparar el modelo visual es opcional y no usa una API de pago.
5. Inserta y revisa el guion. Cada frase muestra sus referencias y permite ver su imagen. La app valida los IDs y deriva los intervalos; no acepta tiempos ni etiquetas de «verificado» inventados por otra IA.
6. Genera la narración. Se sintetiza cada intervención completa; después se alinean sus frases con ese WAV mediante el Whisper local. Cambiar solo imágenes permite reutilizar el audio. Una única frase usa la duración medida del turno, sin necesitar alineación interna.
7. Prepara el montaje y revisa cada frase con su imagen y voz. La reproducción espera ambos archivos y sigue el reloj del audio. Después exporta y continúa con los avatares.

## Alcance y límites

- `visualBeats`: `{text, cueIds, shotIds}` por turno. Sus textos unidos con espacios deben reproducir exactamente el texto completo del turno. Cada ID debe pertenecer a esta escena y análisis. Un plano explícito restringe la selección; no se mezcla con todas las fuentes de la escena.
- El alineador fuerza el texto conocido sobre las atenciones de Whisper y calcula una ruta DTW. No usa reconocimiento libre ni reparto por número de letras. Reutiliza el modelo `small` y componentes ya preparados. CPU int8, dos hilos, sin descarga automática al alinear.
- La ventana de alineación interna admite hasta 30 segundos y el contexto de tokens de Whisper. Si se supera, o hay correspondencia incierta, se solicita dividir o revisar la intervención. No se publica una narración parcial y se conserva la anterior.
- Las imágenes permanecen hasta el inicio medido de la frase siguiente, incluyendo pausas. Las fronteras del video se redondean una vez a 30 fps. Los subtítulos respetan esas frases; el reparto de líneas dentro de cada frase sigue siendo aproximado.
- Si faltan imágenes citadas, la propuesta se detiene. Repetir requiere activar la opción existente y revisar el resultado. Los sketches mantienen un fotograma pertinente de sus propias referencias.
- Una frase debe describir un solo momento. Si agrupa varias referencias, las imágenes dentro de esa misma frase aún se distribuyen por duración. Divídela para controlar cada cambio de acción.
- Los guiones y montajes antiguos se conservan, señalados como aproximados; no se presentan como sincronizados. Editar el texto de una intervención retira su mapa para evitar reutilizar tiempos o imágenes de otras palabras.
- Los cortes vinculados pueden ajustarse dentro de su intervalo. Para escoger otra escena, corrige las referencias del mapa y vuelve a importarlo. Dividir y deshacer conservan la asociación.
- Una cita de diálogo y un ajuste temporal no certifican el significado de una imagen. Las descripciones de muestras tampoco prueban acciones entre ellas. La revisión visual sigue siendo necesaria.

## Verificación

Compilación y comprobación TypeScript aprobadas. Suite local completa: 590 pruebas aprobadas y 8 omitidas (598 en total), más ocho comprobaciones del navegador real. La publicación requiere además la validación nativa de Windows.

- Pruebas de importación, referencias ajenas, texto incompleto/reordenado, tiempos inventados, edición, caché de audio y conservación del resultado anterior ante fallos.
- Alineador TypeScript → Python → modelo real CT2 Tiny fijado a `d90ca5fe260221311c53c58e660288d3deb8d356`, sobre la muestra existente de Max y Rex. Es una prueba técnica separada; producción usa el Small preparado por la app.
- FFmpeg real: fuente sintética AZUL → ROJO → VERDE y frases asignadas ROJO → AZUL → VERDE. Se verifican fotogramas del MP4 exportado, duración, audio y reutilización de cortes. No demuestra comprensión de una película real.
- Navegador real: importación y revisión, mapa visible, conservación del guion en el bloque de copia, reproducción de imagen/voz tras ambos seeks, parada en el límite y diseño móvil.
- La validación Windows ejecuta el worker instalado con Whisper Small y un WAV español generado por Piper real.

Esta edición no instala el prototipo de voces expresivas Chatterbox: el motor de voz de la app continúa siendo Piper. La sincronización funciona sobre la narración realmente generada.

La comprobación Windows inicial detectó un bloqueo `EPERM` al reemplazar `montage-job.json` durante consultas frecuentes de progreso. Voz y montaje ahora comparten la cola de lectura/escritura por archivo que ya usaba el guion: un lector termina antes del reemplazo y las consultas siguientes esperan el documento completo. Se conservan los reintentos acotados de Windows y nunca se borra el destino antes de publicar. Se añadieron pruebas de orden, documento anterior intacto, recuperación tras error e independencia entre archivos.
