# Herramientas gratuitas de la app 1

Se revisaron fuentes oficiales el 29 de noviembre de 2026 (America/Lima).

## Integrado: FFmpeg

- `select`/`scene`: cambios visuales de plano.
- `blackdetect`: intervalos con casi toda la imagen negra durante al menos 0,5 s; umbral de píxel 0,1.
- `silencedetect`: intervalos por debajo de -35 dB durante al menos 0,5 s, en la pista elegida o la primera disponible.
- `metadata`/`ametadata`: marcas numéricas conservadas en el análisis del proyecto.

Documentación: https://ffmpeg.org/ffmpeg-filters.html

Se mide en la misma pasada de preparación de planos; no se invoca un modelo generativo. Los análisis anteriores siguen funcionando, sin obligar a repetirlos. Para obtener estas mediciones en uno antiguo, actualiza sus planos/diálogos y revisa después la selección.

La selección penaliza intervalos negros, silencios y límites que atraviesan una frase. No borra automáticamente escenas oscuras o silenciosas: pueden ser importantes. El silencio no identifica emociones ni distingue música de habla. La revisión del usuario sigue siendo necesaria.

## Evaluado, no instalado: PySceneDetect

Software gratuito, código abierto, licencia BSD-3-Clause. Su detector adaptativo puede reducir cambios falsos debidos a movimiento de cámara. Es una alternativa para comparar posteriormente. No se añadió Python/OpenCV para duplicar el detector existente sin una prueba comparativa que justifique el coste de instalación.

Fuentes oficiales: https://www.scenedetect.com/download/ y https://www.scenedetect.com/features/

## Diálogos

Se conserva la transcripción local existente basada en faster-whisper. Si se dispone de un SRT fiable, puede evitarse esa transcripción. No se afirma aceleración GPU nueva ni transcripción infalible.

## Fuera de la app 1

No se automatizan interfaces web gratuitas ni se suben películas a servicios externos. Gemini, análisis de voz, referencias y el personaje se reservaron para una segunda app. No hay entrenamiento con YouTube implementado.
