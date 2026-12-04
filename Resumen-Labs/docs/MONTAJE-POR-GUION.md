# Montaje por guion · 0.11.6

## Montar con los tiempos de diálogo

Inserta la película y abre «Extraer y copiar diálogos». Transcribe la pista seleccionada o importa un SRT de la misma película. «Copiar los diálogos para la IA» incluye las indicaciones para etiquetar a los personajes. La descarga de texto incluye las horas para consultar el material. Cuando responda la IA, guarda su JSON en «Pegar diálogos con personajes».

En «Pegar narración y cortes», copia los diálogos ordenados para pedir una narración a la IA. Pega su respuesta como lista JSON. Cada bloque indica el primer y último ID de diálogo del corte. Los tiempos se toman de la transcripción original.

```json
[
  {"first":"line-18","last":"line-21","text":"Al fin llega a la casa.","transition":"cut"},
  {"first":"line-22","last":"line-23","text":"(audio original 01:35.000–01:35.230)"}
]
```

Usa una acotación en un bloque propio cuando quieras conservar el audio de la película. También puedes usar `"audio":"original"` y precisar `sourceStart` y `sourceEnd` en segundos dentro de los diálogos seleccionados. La voz deja una pausa en esos intervalos. `fade` añade un fundido breve en la unión.

Revisa el orden y los recortes, exporta los cortes y prepara la voz. La app usa directamente las referencias de tiempo de esta ruta. El reproductor y los fotogramas sirven para revisar el contexto visual.

## Guion libre con búsqueda visual

Escribe primero lo que contará la narración. Un solo personaje narra todos los bloques. Ejemplo de formato (adáptalo a hechos reales de tu película):

```
El piloto entra en la nave y revisa los controles antes del despegue.

Afuera, su familia observa cómo la nave abandona la plataforma.
```

«Organizar» conserva las frases completas. Cada bloque incluye una búsqueda visual editable, por ejemplo «Un piloto sentado ante los controles de una nave». Si una frase contiene demasiados hechos, escribe una búsqueda breve de la imagen principal sin borrar la narración. No describas objetos que no aparezcan en la película.

## Preparar y buscar

Importa la película, detecta sus planos y prepara el buscador local desde el botón correspondiente. No es necesario transcribir para utilizar un guion propio. Se descargan SigLIP2 INT8, el verificador textual y Qwen-VL, además de sus herramientas locales. No hay claves de API ni cargas de la película a una nube.

SigLIP2 compara texto e imágenes para obtener candidatas. Su primer resultado puede equivocarse: no autoriza un corte. Qwen describe las imágenes y un verificador independiente comprueba la búsqueda. No se acepta una escena por semejanza numérica solamente.

El índice y las comprobaciones completas se guardan. Al retomar se reutilizan. El progreso distingue indexación y búsqueda por bloque. Una sola búsqueda analiza todo el guion y amplía automáticamente la comprobación hasta 64 escenas candidatas por bloque. Si una descripción queda sin coincidencia tras todas las comprobaciones, puedes precisarla y retomar desde los resultados guardados. Para exportar el guion completo, resuelve todos los bloques pendientes. Si quieres avanzar con una parte, abre «Exportar solo un capítulo», indica un intervalo de bloques con escenas comprobadas y confirma la revisión. Los bloques fuera del intervalo quedan disponibles para continuar.

## Revisar y exportar

Revisa las tres imágenes de cada coincidencia y, si el formato es reproducible en el navegador, su fragmento de película. Confirma las escenas y exporta el MP4 sin audio original. El orden sigue el guion, aunque no sea cronológico en la película.

Elige la voz local del personaje y genera la narración. Si revisaste un capítulo, la voz y los cortes se limitan a sus bloques. Puedes descargar WAV, guion TXT y mapa JSON. «Unir» alinea la imagen con la duración real de cada bloque. Si un plano es demasiado corto, puede mantener su último fotograma. El WAV separado contiene la narración y sus pausas. El montaje final añade el sonido de la película en los intervalos expresamente marcados.

Modificar el guion invalida los montajes anteriores para evitar descargar una combinación de revisiones distintas. Los archivos y proyectos anteriores se conservan.

## Límites

Los modelos pueden rechazar una imagen válida o no encontrar una escena. No se garantiza entender toda la trama ni producir cortes dramáticamente perfectos. La validación técnica utiliza material de referencia licenciado; no sustituye la revisión de tu película. La segunda aplicación y el personaje todavía no forman parte de este flujo.
