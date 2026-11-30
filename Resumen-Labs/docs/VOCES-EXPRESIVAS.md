# Voces locales expresivas: evaluación pendiente

El objetivo es una conversación natural de Max y Rex en español, con dos
identidades constantes y expresión por réplica. Piper sigue siendo el motor
instalado: ajustar su velocidad y sus pausas no añade actuación emocional.
Los candidatos de este documento no se han descargado ni integrado todavía.

## Primera candidata: Qwen3-TTS 1.7B CustomVoice

- [Proyecto oficial y tabla de capacidades](https://github.com/QwenLM/Qwen3-TTS).
- [Pesos oficiales CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice).
- Código y pesos Apache-2.0; admite español e instrucciones de estilo/emoción.
- Aproximadamente 4,5 GB de archivos del modelo y su tokenizer. Eso no indica
  la RAM o VRAM necesaria para ejecutarlo.
- Sus voces de catálogo no son voces españolas nativas; escuchar el acento y
  la pronunciación es parte obligatoria de la prueba.
- La variante 0.6B CustomVoice no admite instrucciones de expresión en el
  [código oficial](https://github.com/QwenLM/Qwen3-TTS/blob/main/qwen_tts/inference/qwen3_tts_model.py),
  aunque algunos textos de presentación compartidos puedan sugerirlo.

VoiceDesign permite describir identidades propias, pero conservarlas entre
muchas llamadas requiere muestras y un flujo Base adicional. Primero conviene
probar dos voces de CustomVoice con las mismas réplicas.

## Alternativa: Chatterbox multilingüe

- [Proyecto oficial](https://github.com/resemble-ai/chatterbox).
- [Modelo especializado en español latino](https://huggingface.co/ResembleAI/Chatterbox-Multilingual-es-mx-latam).
- Licencia MIT, admite español y control de exageración emocional.
- Su documentación recomienda moderar la exageración y probar `cfg_weight`
  para expresión y ritmo; no garantiza una conversación creíble.
- El proyecto oficial indica que se retiró en agosto de 2026 y ya no tiene
  mantenimiento. Debe evaluarse antes de elegirlo como motor principal.
- El runtime actual selecciona V2 por defecto; V3 requiere selección explícita.
  Descargar el repositorio entero añade varias versiones y pesos duplicados.

## Antes de integrar

El usuario indica aproximadamente 16 GB de RAM y una RTX 4060 en un portátil
ASUS TUF. Es una base razonable para probar la candidata 1.7B con CUDA;
falta confirmar los datos, la VRAM disponible y medirla en ese equipo.
La documentación no ofrece un mínimo universal fiable para prometer velocidad
en su PC. Los datos de la máquina de desarrollo no sustituyen esa información.
El nuevo motor debe usar un entorno privado separado de Piper/Whisper para
evitar conflictos de PyTorch y Transformers.

La primera prueba será una conversación corta con dos identidades constantes:
pregunta, sorpresa, ironía suave y respuesta tranquila. Deben evaluarse al oído
la pronunciación, el acento, la continuidad de cada voz, las pausas de réplica y
la emoción. Sólo después se trabajará el guion completo. No se considera
resuelta la naturalidad por pasar pruebas de formato o por cambiar un parámetro.

## Primera muestra realizada

Se generó una conversación ficticia de cuatro réplicas en la demostración
oficial gratuita de Qwen, con Ryan para Max y Aiden para Rex, en español y con
instrucciones diferentes de interpretación por réplica. Dura 16,536 segundos.
Está disponible en `entregas/voces/Max-Rex-prueba-Qwen.mp3` desde la raíz del
repositorio; el JSON contiguo conserva las instrucciones y fuentes.

La muestra no se generó en el portátil del usuario ni demuestra su rendimiento.
El usuario rechazó esta primera muestra: voces rápidas, poca claridad y humor
fuera del tono solicitado. No se considera una selección aprobada. Este audio
es una prueba; el motor Qwen todavía no está integrado en la app.

La dirección actual es un programa de reacción en vivo. Rex narra con lógica,
indignación y español latino neutro-mexicano; Max responde con voz grave,
pausas y sarcasmo seco. Todos los comentarios nacen de los hechos concretos de
la escena. Se usa el ejemplo ficticio de perdón y excusas del usuario para la
siguiente prueba de interpretación; no se trata como evidencia de una película.


## Segunda prueba local realizada

Se ejecutó realmente el modelo latino de Chatterbox en CPU, con dos hilos y un
entorno privado separado de la app. Se descargaron sólo los pesos seleccionados
(aproximadamente 3 GB), comprobando sus SHA256. Para esta máquina de prueba se
ajustó la asignación de tensores durante la carga para evitar duplicados; no se
cambió la lógica de generación. La memoria máxima observada fue de unos 4,5 GB.
Esto no es una medición del portátil RTX 4060 del usuario.

La primera generación de Max seguía siendo rápida. Se repitió con una referencia
más pausada y después se ajustó suavemente el tempo, conservando el tono. La
prueba final dura unos 21 segundos y usa la escena ficticia de perdón y mentiras
del usuario, sin chistes ajenos a esa premisa. Se conservan WAV, MP3 y metadatos
en `entregas/voces/Max-Rex-latino-v2.*` desde la raíz del repositorio.

Whisper tiny reconoce las frases en una comprobación local aproximada; el JSON
incluye el texto reconocido. Esa prueba no certifica naturalidad, sarcasmo,
acentos ni que las voces gusten al usuario. La elección de estas voces sigue
pendiente de su escucha y no reemplaza todavía el motor instalado en la app.
