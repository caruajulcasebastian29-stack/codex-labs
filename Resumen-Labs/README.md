# Resumen Labs · Etapa 3 (v0.3.0)

> Estado actual, procesamiento por bloques y límites de validación:
> [Continuación y evidencia](CONTINUACION.md). Las secciones siguientes conservan
> el historial de las entregas originales.

Aplicación web con motor local. Esta versión incluye las etapas 1, 2 y 3; no es un instalador de escritorio. No necesita APIs de pago. Los diálogos se transcriben con un modelo local.

## Funciones implementadas

- Comprobar FFmpeg, FFprobe, permisos de escritura, RAM y espacio disponible.
- Guardar las rutas de FFmpeg y FFprobe desde Configuración.
- Seleccionar una película y copiarla al almacenamiento del motor por flujo, sin cargarla entera en memoria.
- Progreso real de transferencia; cancelación durante la copia.
- Comprobar duración, resolución, FPS, códec y pistas de audio mediante FFprobe.
- Rechazar archivos corruptos, formatos no admitidos y transferencias incompletas.
- Guardar proyectos de forma atómica y reabrirlos después de reiniciar.
- Reproducir el archivo original cuando el navegador admita sus códecs; incluye navegación por rangos HTTP.

## Inicio

Requisitos: Node.js >=22.12, npm y FFmpeg con FFprobe instalados. Extrae primero el ZIP completo. Abre una terminal en la carpeta Resumen-Labs y ejecuta, uno por uno:

```sh
npm ci
npm run build
npm start
```

Abre http://127.0.0.1:3711 y mantén la terminal abierta mientras uses la aplicación. Para detenerla, Ctrl+C. Para volver a abrirla solo necesitas `npm start`.

Si las herramientas no se detectan, pulsa Configuración e indica la ruta completa de cada ejecutable. Ejemplo Windows: `C:\ffmpeg\bin\ffmpeg.exe` y `C:\ffmpeg\bin\ffprobe.exe`.

## Importar una película

1. Comprueba que el motor y sus herramientas estén disponibles.
2. En Mis proyectos, pulsa Seleccionar película.
3. Espera la copia y luego la comprobación. El segundo paso puede tardar hasta dos minutos.
4. Revisa la vista previa y los datos técnicos. Puedes cerrar la página y volver a abrir el proyecto desde la lista.

La carga copia el archivo: no mueve ni modifica el original. Se admite una importación simultánea, hasta 32 GiB (mostrados como GB en la interfaz), con el espacio del archivo más 1 GiB libre. Formatos: MP4, M4V, MOV, MKV, WebM, AVI, TS, OGG, WMV, MPG y MPEG. El contenido real también debe ser válido; la extensión por sí sola no basta.

## Datos y configuración

Por defecto los datos están en `%APPDATA%\ResumenLabs` en Windows, o `~/ResumenLabs` en Linux/macOS. Los proyectos están en `projects/<id>/`, con `project.json` y el video original copiado. No están dentro de la carpeta del código.

Para cambiar la carpeta, copia `.env.example` a `.env` y configura `RESUMEN_DATA_DIR` antes de iniciar. Cambiarla no mueve proyectos existentes. Otras variables: ENGINE_PORT, FFMPEG_PATH y FFPROBE_PATH. No incluyas secretos en el cliente.

El motor escucha únicamente en 127.0.0.1. La película se envía al equipo que ejecuta ese motor: cuando se inicia en tu PC, la copia queda en tu PC. El modelo de transcripción se ejecuta localmente; no se envía la película a servicios externos.

## Limitaciones de esta versión

- Todavía no hay comprensión narrativa, reconocimiento de personajes, guion de resumen, voces de narrador, montaje ni exportación de resúmenes. Detectar planos no equivale a comprender escenas.
- No hay instalador nativo; requiere los componentes indicados arriba.
- No se convierte automáticamente un formato incompatible para vista previa. Un proyecto puede ser válido aunque el navegador no reproduzca su imagen o audio.
- Cancelar solo está disponible durante la transferencia. Una vez recibida la copia, espera a la comprobación. No cierres el motor durante una importación.
- Un cierre forzado del proceso o del PC puede dejar una carpeta `.import-...` temporal; no aparecerá como proyecto. Con el motor detenido puede revisarse y eliminarse manualmente si se necesita recuperar espacio.
- La memoria, disco y sistema mostrados pertenecen al motor conectado. La GPU todavía no se diagnostica.
- Se probó en Linux con videos cortos generados para pruebas. No se ha validado en Windows ni con una película de 32 GB. El límite de tamaño es una configuración, no una prueba de rendimiento.
- Para uso personal local. No expongas el motor directamente a Internet.

## Desarrollo y pruebas

```sh
npm run dev
npm test
npm run build
```

En desarrollo la interfaz usa http://127.0.0.1:5173 y envía `/api` al motor local. El puerto de producción es 3711.

Estructura: `client` (React + TypeScript), `server` (motor Express y FFprobe), `shared` (contratos y validación), `tests` (pruebas), `server/python` (transcriptor local). Los contratos de escenas, guion y exportación son preparación para futuras etapas, no funciones implementadas.

## Etapa 3: planos y diálogos

### Preparación del transcriptor (una vez)

Instala Python 3.10 o superior y, desde la carpeta del proyecto, ejecuta:

```sh
npm run setup:ai
```

El comando crea `.venv`, instala faster-whisper y descarga el modelo multilingüe `small`. Necesita Internet durante la preparación y espacio adicional para Python, dependencias y modelo. La descarga puede tardar. No incluye el modelo dentro de este ZIP. Una vez preparado, reinicia el motor y pulsa **Comprobar transcriptor local**.

Si Python no está en PATH, configura `PYTHON_PATH` en `.env` antes de la preparación. Después, quita esa variable o apúntala al Python de `.venv`, donde se instalaron las dependencias. En Windows es `.venv\Scripts\python.exe`. `WHISPER_MODEL_DIR` permite señalar otro directorio de modelo CTranslate2 local; no una URL. Los scripts no descargan modelos durante un análisis.

La implementación de WhisperModel, CPU int8, timestamps y filtro de voz sigue la documentación de https://github.com/SYSTRAN/faster-whisper . El procesamiento actual usa CPU; no promete aceleración GPU.

### Uso

1. Abre una película guardada.
2. Selecciona la pista de audio y el idioma. Puedes dejar detección automática.
3. Pulsa **Analizar película**. Para detectar solo cortes visuales, desmarca **Incluir diálogos**; esa opción no requiere Python ni modelo.
4. Revisa **Planos** y **Diálogos**. Pulsa el tiempo de un resultado para situar el reproductor allí.
5. Puedes corregir el texto de un diálogo y descargar el SRT. La corrección conserva los tiempos del fragmento y elimina sus tiempos por palabra, que ya no representarían el texto editado.

El trabajo continúa aunque cierres la página, siempre que el motor siga abierto. Solo se permite un análisis a la vez. La cancelación conserva el último análisis completo. Volver a analizar reemplaza resultados y correcciones únicamente si el nuevo intento termina correctamente. Un cierre del motor marca el intento como interrumpido; no existe reanudación desde el minuto exacto.

El detector analiza diferencias visuales a resolución reducida y permite ajustar sensibilidad. Puede omitir fundidos o generar cortes por destellos/movimientos. La transcripción procesa bloques de 60 segundos con 1 segundo de contexto; puede equivocarse en palabras, nombres, solapamientos y límites de bloque. No identifica hablantes. Una pista musical o silencio puede dar cero diálogos.

Se extrae audio mono de 16 kHz a un WAV temporal (aprox. 115 MB por hora), eliminado al terminar o cancelar normalmente. Los resultados se guardan en `analysis.json` y el estado en `analysis-job.json` junto al proyecto. Si el equipo se apaga por fuerza puede quedar `.analysis-...`; revisa esas carpetas con el motor detenido antes de borrarlas.

### Verificación de esta entrega

- 22 pruebas automáticas de base, carga y análisis, más una prueba opcional de transcripción integrada.
- La prueba integrada se ejecutó con un modelo `tiny` local y un audio sintético en inglés: importación, extracción, transcripción, tiempos por palabra y SRT. No es una evaluación de precisión en películas completas.
- Se comprobó en navegador la carga, el aviso de modelo ausente y el análisis de planos. El entorno del navegador no tiene el modelo instalado; el reconocimiento completo se verificó en el motor mediante la prueba de integración.
- No se ha validado el instalador de dependencias en Windows, la GPU ni el rendimiento de una película completa. Sigue siendo un proyecto local, no un instalador nativo.

Para activar la prueba opcional, define `RUN_ASR_TEST=1`, `PYTHON_PATH` y `WHISPER_MODEL_DIR` antes de `npm test`. Requiere además FFmpeg con el filtro `flite` para generar la voz de prueba. Las 22 pruebas restantes no descargan modelos.

## Etapa 4 — Mapa de la historia (0.4.0)

Implementación inicial de comprensión **basada en diálogos**. No analiza imágenes ni reconoce caras o hablantes. No constituye aún un resumen audiovisual terminado.

Después de transcribir, abre «Mapa de acontecimientos». El servidor consulta Ollama en `127.0.0.1:11434`, muestra sus modelos locales instalados y solicita respuestas JSON estructuradas. No descarga modelos ni llama a servicios de pago. La preparación guiada de Ollama y del modelo queda pendiente para el instalador final. No es necesario instalar esta versión intermedia.

- Divide toda la duración en tramos de 90 segundos, subdividiendo transcripciones densas sin descartar diálogos.
- Envía contexto limitado de los dos tramos anteriores; no es todavía una memoria global de toda la película.
- Cada acontecimiento cita diálogos del tramo. Las marcas temporales se calculan desde esas referencias, nunca desde tiempos inventados por el modelo.
- Vincula los planos que se solapan con cada tramo; esto no demuestra que cada plano ilustre cada afirmación.
- Señala dudas y tramos sin diálogo. Un botón lleva a la evidencia en el reproductor.
- Guarda el mapa completo de forma atómica. Cancelaciones y fallos conservan el resultado anterior; un cambio en la transcripción marca el mapa como desactualizado.
- Solo acepta modelos instalados localmente; rechaza modelos identificados como remotos. No hay descarga automática ni credenciales de proveedores.

API: `GET /api/story/capabilities`, `GET|POST /api/projects/:id/story`, `POST /api/projects/:id/story/cancel`.

Validación de esta entrega: compilación y 30 pruebas automáticas satisfactorias; una prueba opcional de ASR no ejecutada porque no está preparado su modelo en este entorno. Las pruebas de comprensión usan un modelo simulado para verificar el protocolo, persistencia, cancelación, referencias y cambios de transcripción. **No se ha validado calidad semántica con un LLM real, películas completas ni Windows.** Validar IDs evita citas inexistentes, pero no garantiza que una interpretación sea correcta.

Pendientes antes del instalador definitivo: comprensión visual, memoria global y personajes consistentes, revisión editable del mapa, generación de guion, voces, alineación de narración con fragmentos, montaje, exportación horizontal/vertical y validación de extremo a extremo en Windows.

## Etapa 5 — Borrador de narración (0.5.0)

La sección «De acontecimientos a narración» usa un mapa actualizado y un modelo local de Ollama. Permite seleccionar hasta 80 acontecimientos sin dudas marcadas, elegir YouTube 16:9 o TikTok 9:16, duración objetivo de 30 a 900 segundos y ritmo de 110 a 220 palabras por minuto. La selección es editorial: no hay todavía una selección automática de las mejores escenas. El formato elegido es un dato para el montaje posterior; no transforma aún la imagen.

La redacción se hace en lotes de hasta ocho acontecimientos, con los diálogos originales de respaldo y las dos frases anteriores como contexto. Cada respuesta debe conservar todos los IDs del lote y su orden; respuestas incompletas, duplicadas o con referencias inventadas se rechazan. Esto verifica referencias, **no la fidelidad semántica**. Sigue siendo necesario revisar las interpretaciones. La duración se estima contando palabras y se avisa cuando difiere más del 20 % del objetivo; no se presenta como audio medido.

Se puede editar un párrafo, saltar a su evidencia en el video, descargar el guion en TXT y marcarlo como revisado por el usuario. Una edición quita la marca de revisión. El control de versión evita sobrescribir cambios desde una pestaña antigua. Cancelaciones y errores conservan el borrador completo anterior. Cambiar el mapa o la transcripción deja el guion desactualizado y bloquea su revisión. Solo se conserva un borrador activo por proyecto: una regeneración correcta reemplaza ese borrador, incluidas sus ediciones; la interfaz lo indica.

Rutas nuevas: `GET|POST /api/projects/:id/script`, `POST .../script/cancel`, `PATCH .../script/segments/:segmentId`, `POST .../script/review`, `GET .../script/text`.

Verificación: compilación de producción y 42 pruebas automatizadas correctas. Una prueba opcional de ASR sigue omitida. Las pruebas de redacción usan respuestas simuladas para comprobar validación, cancelación, persistencia, cambios concurrentes y referencias. No se ha probado la calidad literaria con un LLM real, ni la comprensión audiovisual de una película entera, ni el funcionamiento en Windows. La conexión de la interfaz y el estado sin modelo se revisaron en navegador.

El instalador definitivo continúa aplazado. Próximos trabajos: validar un modelo real, completar comprensión visual y memoria global, preparar voces locales, medir su audio, seleccionar cortes coherentes y ensamblar/exportar. No se incluyen modelos pesados en este archivo.

## Etapa 6A — Voces locales y tiempos medidos (0.6.0)

Narración con Piper por párrafos, voz general, cambios de voz por fragmento, velocidad, reproducción y descarga WAV/SRT. Solo acepta guiones revisados y vigentes. Cambiar el texto invalida el audio anterior; cancelaciones y errores conservan la última narración completa.

El motor normaliza a PCM mono 48 kHz, con objetivo -18 LUFS y 250 ms de pausa final por párrafo. Mide muestras con FFprobe y comprueba que el WAV unido dura exactamente la suma de sus partes. El audio no puede superar 15 minutos. El SRT marca párrafos completos, no palabras. Cambiar una voz regenera únicamente los fragmentos afectados: la caché incluye texto, voz, modelo, configuración, versión de Piper y velocidad. Los fragmentos de caché se conservan; su limpieza desde la interfaz queda pendiente.

Preparación de desarrollo (el usuario no debe instalar aún): `npm run setup:voices` descarga Piper 1.3.0 en `.venv-voices` y los modelos davefx, sharvard (dos hablantes), claude y daniela: cinco perfiles. Puede prepararse solo davefx con `npm run setup:voices -- es_ES-davefx-medium`. Solamente davefx se descargó y probó en esta entrega; no se ha evaluado la naturalidad de los otros perfiles. El instalador final aún debe integrar esta preparación con botones.

Variables opcionales: `PIPER_PYTHON_PATH` apunta al Python con Piper; `PIPER_VOICES_DIR` a la carpeta de archivos `.onnx` y `.onnx.json`. Por defecto se usan `.venv-voices` y `models/voices` dentro de la carpeta de datos. La generación usa archivos locales y no envía textos a servicios de pago. Cada modelo conserva su ficha de origen durante la preparación.

Motor y fuente: https://github.com/OHF-Voice/piper1-gpl (Piper 1.3.0, GPL-3.0). Voces y fichas individuales: https://huggingface.co/rhasspy/piper-voices. No se distribuyen entornos Python ni modelos en este ZIP.

Verificación de la copia reconstruida: 53 pruebas correctas, incluida síntesis real en español con Piper; una prueba opcional de ASR omitida. Se comprobaron unión, señal no silenciosa, duración, caché, cambio de una sola voz, cancelación y resultados desactualizados. Las pruebas de comprensión y escritura aún emplean modelos simulados. No hay validación de Windows, GPU ni películas completas.

`examples/voz-real/` contiene una muestra real de dos párrafos de ficción, su SRT y tiempos medidos. No es un resumen de una película y no prueba la calidad de la selección de escenas. La naturalidad requiere evaluación auditiva con distintos textos.

Para repetir la prueba real: configurar `RUN_VOICE_TEST=1` y las dos rutas `PIPER_*`, y ejecutar `npm test`. Sin esa variable se omite la integración con el modelo.

Pendientes: validar la comprensión/escritura con IA real, completar comprensión visual y memoria global, seleccionar clips coherentes, montar y exportar el video, y terminar/probar el instalador. Esta etapa produce narración real; el montaje audiovisual sigue pendiente. No es necesario instalar esta versión intermedia.

## Etapa 6B — Montaje y exportación inicial (0.7.0)

Nueva sección «Revisa los cortes y crea el video». Una narración vigente permite preparar una propuesta temporal: cada párrafo se divide en cortes de hasta 4 segundos, con duraciones fijadas por su audio. Se utiliza el inicio de la evidencia original como referencia y se limita cada corte a la duración del archivo. Esto **no es selección semántica de imágenes**: puede incluir material fuera de la evidencia, repetir zonas cercanas al final o no representar la acción narrada. La interfaz lo advierte y exige revisión explícita antes del MP4.

Se puede cambiar el inicio de cada fragmento original conservando su duración; revisar original silenciado y narración; aprobar la propuesta; generar, reproducir y descargar MP4. La revisión en navegador es aproximada y no sustituye la inspección del archivo final. Cambiar un corte invalida la aprobación. Cambiar la narración invalida el plan. Un fallo o cancelación conserva el último video completo.

Exportación local: H.264/AAC, 30 fps, horizontal 16:9 o vertical 9:16; 720p, 1080p y 2160p (4K). El encuadre puede conservar la imagen con bandas o recortar al centro. No hay seguimiento automático de caras. Cada límite de párrafo se ajusta a fotogramas; el desfase de ese límite es como máximo medio fotograma. El último fotograma se redondea hacia arriba para cubrir el audio. FFprobe comprueba número de fotogramas de cada corte, dimensiones, audio y duración final con tolerancia de 80 ms por la codificación/contenedor.

El original queda silenciado: esta versión usa solo la narración. No hay música, mezcla del audio original, transiciones, subtítulos incrustados, reordenamiento libre ni editor de múltiples pistas todavía. El formato se elige de nuevo en montaje; no se hereda automáticamente del borrador del guion. El SRT de la etapa de voces sigue disponible para descarga separada.

Se comprueba espacio antes de generar (mínimo 2 GB para 720p, 3 GB para 1080p, 8 GB para 4K); esto no garantiza espacio suficiente para cualquier archivo y duración. Se procesan los cortes secuencialmente, sin GPU. Los temporales se eliminan al terminar/cancelar; el último MP4 se reemplaza solo después de guardar correctamente el nuevo. No se han probado exportaciones largas ni rendimiento 4K.

API: `GET /api/projects/:id/montage`; `POST .../montage/prepare`, `POST .../montage/review`, `POST .../montage/render`, `POST .../montage/cancel`; `PATCH .../montage/clips/:clipId`; `GET .../montage/video/:runId`.

Validación: 64 pruebas correctas con la integración de voz real y la demostración de montaje activadas; una prueba opcional de ASR omitida. Incluyen MP4 real horizontal y vertical a 720p, verificación de colores/orden visual, audio, duración, persistencia, cortes fuera del original, revisión/versiones, cancelación y conservación del video previo ante errores. 1080p y 4K comparten el renderizador, pero solo se comprobó el cálculo de sus dimensiones; no se renderizaron como prueba en esta entrega.

`examples/montaje/Montaje-de-prueba.mp4` utiliza un patrón de prueba generado por FFmpeg y la narración ficticia de la etapa anterior. Es una demostración técnica de unión y tiempos; no es una película ni un resumen editorial. `plan-de-prueba.json` documenta los cortes. Para repetirla: definir `MONTAGE_DEMO_DIR` como carpeta de salida y ejecutar la prueba de montaje.

Pendientes antes de considerar terminada la aplicación: validación de IA con películas reales, comprensión visual/memoria global, selección de escenas por contenido, revisión final más completa, recuperación después de cierres inesperados, instalador guiado y pruebas en Windows. No es necesario instalar este avance.

### Actualización: alternativas de planos

El montaje consulta `analysis.json` y propone hasta seis planos próximos al intervalo citado. Solo ofrece planos donde cabe el corte completo; prioriza los que permanecen dentro de la evidencia y muestra el diálogo solapado. Al preparar el montaje, ajusta los inicios a una alternativa interior cuando existe. Si no existe, conserva la propuesta temporal anterior y sus avisos de revisión. Puede haber repeticiones entre cortes; no se garantiza diversidad visual.

En «Comparar planos cercanos» se puede reproducir cada alternativa con su audio original y elegirla. La duración del corte y la narración no se modifican. El cambio invalida la aprobación del montaje; las versiones antiguas no pueden sobrescribir ajustes nuevos. Las vistas previas usan fragmentos de video del navegador, cuyos límites son aproximados. La exportación sigue usando los tiempos precisos de FFmpeg.

Esta es selección por tiempos y límites de plano, NO comprensión visual ni clasificación semántica. La relevancia debe revisarse. Quedan pendientes pruebas con películas completas, evaluación del modelo local de comprensión e instalador final.

### Actualización: observación visual local

Nuevo panel «Lo que muestran las imágenes». Permite seleccionar hasta 20 planos por tanda y solicitar tres muestras JPEG reales por plano (15 %, 50 %, 85 %). FFmpeg extrae imágenes de hasta 640 × 640; el adaptador las envía exclusivamente al motor Ollama de 127.0.0.1:11434 mediante `/api/chat` con esquema JSON. Consulta `/api/show` y rechaza modelos remotos o sin capacidad `vision`. No descarga modelos automáticamente ni utiliza API de pago. Referencia de integración: https://docs.ollama.com/api/chat y documentación de visión de Ollama.

Cada descripción completada se guarda con modelo, tiempos de muestra y huella del análisis original. Al repetir una tanda con el mismo modelo y fuente se reutilizan los planos terminados. Cancelar conserva los resultados completos anteriores; cambios en el análisis invalidan las descripciones y ocultan las antiguas. El panel muestra dudas y permite saltar al plano original. No hay identificación persistente de personajes, seguimiento de acciones ni comprensión de la película completa. Las descripciones NO alimentan aún el generador de guion ni ordenan las alternativas de montaje. Esa integración necesita revisión y validación semántica.

Verificación: 75 pruebas aprobadas, 3 omitidas (integraciones opcionales de transcripción, voz y demostración). Las nuevas pruebas extraen JPEG reales con FFmpeg; la respuesta del modelo está simulada. También verifican el contrato HTTP del adaptador con respuestas simuladas, la cancelación, concurrencia, reuso, cambios de fuente y bloqueo de modelos remotos. No hay Ollama instalado en este entorno de desarrollo, por lo que NO se ha evaluado inferencia visual real, velocidad en la PC del usuario ni calidad narrativa sobre una película. El instalador definitivo sigue pendiente.

### Actualización: descripciones visuales revisadas → guion

El panel visual ahora permite corregir una descripción, confirmarla para el guion o excluirla. La revisión exige que coincida la versión mostrada y se bloquea durante el análisis visual. Conserva la descripción original y sus dudas; el texto revisado queda separado. La aprobación humana no garantiza por sí misma la exactitud y requiere ver el plano original.

El generador de guion combina acontecimientos de diálogos con descripciones visuales aprobadas, ordenados por tiempo. Puede redactar a partir de imágenes revisadas aunque no exista diálogo. Las fuentes visuales se etiquetan como tales en la petición al modelo, llevan referencias `visual:<shotId>` y mantienen los tiempos del plano original; nunca se buscan como diálogos. Los cambios o la exclusión de fuentes visuales desactualizan el guion y, a través de las comprobaciones existentes, sus voces y montaje.

Esto sustituye la limitación anterior de que las descripciones visuales no alimentaban el guion. Sigue pendiente la clasificación semántica automática de alternativas de montaje, la evaluación con modelos reales y películas completas, y el instalador final. No se ha descargado ningún modelo ni instalado nada en la PC del usuario.

Validación de esta actualización: 77 pruebas aprobadas y 3 omitidas; compilación completa correcta. La prueba nueva verifica el flujo de extracción real de JPEG → descripción simulada → revisión → guion simulado con tiempos y referencias visuales → exclusión que invalida el guion. También rechaza revisiones con versiones antiguas o fuentes modificadas. No constituye una evaluación de la calidad de inferencia de un modelo real.

### Actualización: subtítulos integrados en el MP4

Opciones: sin subtítulos, blancos con borde oscuro y tamaño grande. «Aplicar subtítulos conservando mis cortes» cambia solo esa opción e invalida la revisión previa; no vuelve a seleccionar escenas. Las configuraciones antiguas que no contienen `captions` siguen exportando sin texto.

El exportador crea un ASS local a partir del texto y tiempos medidos de los párrafos de voz. Divide el texto en hasta dos líneas por aparición y reparte su tiempo según la longitud del texto. **La sincronización dentro de cada párrafo es estimada, no alineación por palabra.** Las palabras excepcionalmente largas se dividen para no desbordar. Se neutralizan comandos ASS dentro del texto. El texto permanece durante el intervalo del párrafo, incluidas sus pausas; la lectura de narraciones rápidas requiere revisión. Margen inferior vertical amplio para reducir interferencia con controles de redes sociales; no garantiza compatibilidad con todas las interfaces.

FFmpeg necesita libass y fuentes disponibles. El motor comprueba el filtro antes de procesar cortes y falla sin reemplazar el video anterior si falta. Al integrar subtítulos recodifica el video en la unión final, lo que aumenta el tiempo de exportación. Arial puede sustituirse por una fuente instalada; no se ha validado la apariencia en Windows ni todos los idiomas. Los subtítulos integrados no se pueden desactivar en el MP4; para quitarlos hay que exportar con la opción desactivada. La vista previa del original no los muestra; se ven en el MP4 terminado.

Validación: 82 pruebas aprobadas, 3 omitidas y compilación correcta. Se exportó realmente un MP4 vertical 720 × 1280 con letras anchas, se midieron los píxeles del texto dentro de márgenes y se inspeccionó una captura. Se comprobaron límites temporales, huecos entre párrafos, escape de controles y conservación de cortes al cambiar opciones. El video técnico de `examples/subtitulos` usa colores y un tono de prueba; no es un resumen narrado. Subtítulos horizontales/1080p/4K, fuentes Windows y películas largas aún necesitan evaluación visual. Referencia: https://ffmpeg.org/ffmpeg-filters.html (filtro ass).

### Actualización: división manual e historial de ajustes

Cada corte incorpora «Dividir por la mitad». La división ocurre en un fotograma entero a 30 fps; en cortes con cantidad impar de fotogramas, la segunda mitad tiene uno más. Cada parte conserva el párrafo de narración y puede cambiarse por separado. No altera el audio, los subtítulos, la duración total ni los cortes posteriores. La API admite el punto de división en fotogramas; la interfaz de esta versión ofrece división por la mitad. Límite de 2000 cortes por montaje.

«Deshacer último ajuste» restaura hasta diez cambios de inicio, divisiones y ajustes de subtítulos. El historial se guarda dentro del plan de montaje mediante la misma escritura atómica, por lo que sobrevive a reinicios. Deshacer conserva voz y duración, pero exige revisar nuevamente antes de exportar. No puede restaurar una narración antigua ni aceptar una petición de una pestaña desactualizada. Preparar una nueva propuesta inicia un historial nuevo. No incluye rehacer, eliminación libre de segmentos, arrastrar clips o edición multipista.

Verificación: 86 pruebas aprobadas, 3 omitidas, compilación correcta. Se comprobó la exportación real de un montaje dividido sin variación de duración, reapertura del plan, orden de deshacer, límite de historial, rechazo de versiones viejas y divisiones inválidas. La calidad del resumen con modelos locales reales y la validación integral con películas completas siguen pendientes, al igual que el instalador definitivo.

### Actualización: reutilización de fragmentos procesados

El motor guarda cortes de video terminados por proyecto y los reutiliza cuando coinciden fuente, inicio, fotogramas, formato, resolución, encuadre y versión/configuración de FFmpeg. La firma del original incluye ruta, tamaño y fechas de modificación/cambio; no calcula el hash completo de una película. Los originales importados deben mantenerse sin modificación externa. Antes de publicar comprueba que esa firma siga igual.

Texto, voz, posición en el resumen y opción de subtítulos no cambian la identidad de la imagen procesada. La unión final y mezcla de narración se hacen siempre de nuevo; con subtítulos integrados también se recodifica la unión. Por tanto, esto evita preparar de nuevo cortes sin cambios, pero no elimina toda la exportación ni garantiza una duración concreta.

FFprobe comprueba fotogramas, dimensiones, códec, formato de píxel, tasa y base de tiempos antes de reutilizar. Una caché inexistente, truncada o incompatible se vuelve a generar. Esto no es una comprobación de integridad de cada píxel. La caché se instala atómicamente, sobrevive a reinicios y conserva fragmentos terminados tras cancelaciones. Se limita a 2 GiB y 1000 archivos por proyecto mediante eliminación de los menos recientemente usados; puede superar transitoriamente el límite mientras guarda un fragmento. La copia al archivo temporal de trabajo ocupa espacio adicional. Un fallo al guardar caché no impide exportar el corte ya terminado.

La interfaz informa cuántos cortes reutilizó y cuántos preparó. Verificación: 91 pruebas aprobadas, 3 omitidas y compilación correcta. Pruebas reales de FFmpeg comprobaron reutilización completa al reabrir, regeneración de solo un corte al cambiar su inicio, reutilización al añadir subtítulos y recuperación de una caché truncada. También se validó el límite de almacenamiento. Pendiente medir rendimiento con películas largas/4K en Windows y validar el flujo completo con los modelos locales reales.

### Actualización: diagnóstico integral y validación de transcripción

Nuevo botón «Comprobar estudio completo»: exporta y verifica un MP4 técnico de un segundo con imagen y audio, detecta transcriptor, motores de comprensión/visión/voz y filtro ASS. Distingue prueba corta correcta, componente detectado, faltante y error. Cada comprobación tiene un límite de espera y un fallo no oculta los demás resultados. Detectar archivos o modelos no certifica calidad de inferencia ni valida una película completa. No descarga componentes ni modifica proyectos. Las comprobaciones de capacidades que excedan la espera pueden finalizar después bajo sus propios límites.

Se actualizó la guía de inicio para reflejar las funciones presentes y que el instalador sigue pendiente. Se corrigió una condición de carrera del análisis visual: ahora el estado terminal se publica después de guardar el resultado y liberar la ejecución, evitando mostrar «terminado» con los controles aún ocupados.

Validación: 97 pruebas aprobadas y 2 omitidas; compilación correcta. Se reparó únicamente el entorno Python de desarrollo y se ejecutó una transcripción real con Whisper sobre un clip hablado de prueba, comprobando texto, tiempos por palabra y SRT. La prueba no evalúa películas largas, múltiples hablantes ni precisión en español. Se verificó el botón en la vista previa: exportación real correcta y detección explícita de componentes ausentes en ese entorno separado. No se instalaron programas en la PC del usuario.

Los modelos reales de comprensión/visión y el motor de voz no están disponibles en el entorno actual para validar el proceso completo. Las pruebas de sus adaptadores siguen usando respuestas simuladas; el ejemplo Piper de etapas anteriores se conserva. Pendientes: evaluación semántica de escenas, resumen completo con modelos reales, rendimiento en Windows y el instalador definitivo.

### Actualización: cortes dentro del intervalo citado

La propuesta automática ya no avanza fuera del intervalo citado cuando la narración dura más que las imágenes disponibles. Divide en cortes de hasta cuatro segundos o la duración disponible, mantiene la línea de tiempo de voz por fotogramas y vuelve al inicio del intervalo cuando necesita reutilizar imágenes. Si hay suficientes imágenes, conserva la secuencia continua. Un intervalo menor a un fotograma se rechaza con instrucciones de corregir el guion; se limita la propuesta a 2000 cortes.

Las alternativas de planos admiten un inicio preferido y calculan la intersección con la referencia. El ajuste automático evita añadir solapamientos con cortes previos del mismo párrafo. Si no encuentra un plano compatible, conserva el corte original dentro del intervalo, aunque atraviese un cambio de plano. La interfaz señala solapamientos de imágenes dentro de cada párrafo. Los ajustes manuales aún pueden salir de la referencia y mantienen el aviso existente; nunca se cambian automáticamente al abrir un proyecto guardado. Para aplicar la mejora a un montaje anterior hay que preparar una nueva propuesta, reemplazando sus ajustes.

Esto es una protección temporal, no clasificación semántica: un intervalo citado puede contener acciones diferentes o espacios entre fuentes. Repetir imágenes tampoco equivale a una edición natural; requiere revisión o acortar la narración/ampliar las referencias. Se mantiene pendiente evaluar el resumen completo con modelos reales y preparar el instalador definitivo.

Verificación: 103 pruebas aprobadas, 2 omitidas y compilación correcta. Se comprobó un MP4 real con voz más larga que su escena: ambos cortes conservaron la imagen roja de la referencia sin tomar la escena azul siguiente, manteniendo duración y audio. Otras pruebas cubren secuencia sin repetición, límites, referencias inválidas, intersección de planos y límite de cortes. La prueba de transcripción real también pasó.

### Actualización: referencias separadas de guion a montaje

Los nuevos guiones guardan `sourceRanges` calculados desde los tiempos reales de los diálogos citados, o el intervalo del plano visual revisado. El modelo no inventa estos tiempos. Se ordenan y fusionan únicamente intervalos solapados o contiguos; nunca se rellenan huecos entre referencias. Referencias vacías o inválidas fallan sin sustituirse por un intervalo amplio. El audio conserva estos rangos, incluso cuando reutiliza el WAV guardado de un párrafo sin cambios.

La propuesta distribuye los fotogramas del párrafo entre todos sus intervalos en orden temporal, aproximadamente en proporción a su longitud y con un mínimo de un fotograma por intervalo. Ningún corte automático atraviesa un hueco. Si el audio supera la imagen asignada, reutiliza el intervalo correspondiente. No se modifica la duración del audio; se mantienen el límite de cuatro segundos por corte, el límite total de 2000 cortes y la revisión antes de exportar. La distribución no identifica qué palabra corresponde a cada imagen; no es alineación semántica.

Los archivos antiguos sin rangos separados siguen funcionando con su intervalo general. Para aplicar la mejora hay que regenerar el guion, revisarlo, generar narración y preparar otra propuesta. No se reescriben silenciosamente proyectos o cortes manuales anteriores. La interfaz explica esta compatibilidad y la necesidad de revisar cambios de imagen junto a la voz.

Validación: 109 pruebas aprobadas, 2 omitidas; compilación correcta. Pruebas nuevas cubren referencias de dos diálogos separados en guion persistido, propagación al audio y actualización de referencias sin sintetizar nuevamente texto idéntico, cortes en todos los intervalos sin imágenes del hueco para narraciones cortas y largas, fusión de solapamientos y rechazo de rangos inválidos. Se mantuvieron las exportaciones reales y transcripción real de prueba. La síntesis en las pruebas nuevas usa tonos de ensayo y la escritura usa respuestas simuladas; no prueba calidad narrativa de modelos reales. Sigue pendiente validación con una película completa e instalador definitivo.

### Actualización: momentos destacados para TikTok

Nuevo modo independiente del resumen, disponible dentro de cada proyecto. Permite solicitar 4 o 5 momentos, con rango de duración configurable (mínimo entre 5 y 60 segundos, máximo entre 15 y 90). Recorre la duración de la película en ventanas de 180 segundos, desplazadas 90 segundos para conservar contexto entre tramos. Envía al modelo local los diálogos y las descripciones visuales vigentes revisadas por el usuario. No descarga modelos, no usa servicios de pago ni simula resultados cuando falta el motor.

El modelo propone hasta tres candidatos por ventana, cita los IDs de inicio, final, gancho y remate, explica su elección y evalúa gancho, claridad, cierre e intensidad. Los límites se obtienen de las evidencias; se añade un margen breve ampliado cuando cortaría una frase vecina. Se rechazan referencias inventadas, orden incorrecto y duraciones fuera del rango. La selección final descarta solapamientos, exige mínimos de claridad/cierre y favorece variedad de categorías. Puede entregar menos de lo solicitado si faltan candidatos adecuados. Las puntuaciones son juicios del modelo, no probabilidades de viralidad ni métricas de audiencia.

La interfaz muestra motivos, gancho, cierre, vista previa y controles para ajustar inicio/final. Las ediciones invalidan la revisión anterior y las versiones antiguas no sobreescriben ajustes. La exportación requiere revisión y genera archivos MP4 independientes 9:16, 720p o 1080p, con imagen completa y bandas o recorte central. Conserva la pista de audio analizada; si no existe selección usa la primera pista, y si el original no tiene audio exporta sin sonido. No añade narrador, subtítulos ni seguimiento facial en este modo. Cada MP4 se comprueba mediante FFprobe; cancelaciones o fallos conservan la exportación anterior. Cambios en análisis/descripciones marcan obsoleta la selección; cambios en el original durante exportación impiden publicar el lote.

Límites: recorre toda la duración pero solo interpreta evidencias disponibles, no cada fotograma. Los tramos sin diálogo ni descripciones aprobadas pueden perder momentos visuales importantes. Las evidencias demasiado largas para las ventanas o un contexto excesivo requieren ajustar el análisis; un tramo que supera 24000 caracteres falla explícitamente. Se revisan tiempos y referencias, pero no se demuestra automáticamente que el chiste o la escena tenga un cierre natural. La calidad editorial, rendimiento en películas largas y 1080p en Windows siguen pendientes de evaluación. No hay garantía de viralidad.

Validación actual: 120 pruebas aprobadas y 3 omitidas; compilación correcta. Doce pruebas nuevas cubren validación de límites y referencias, frases vecinas, variedad y solapamientos, ausencia de cierre, persistencia, recorrido hasta el final, ediciones y versiones, cancelación, modelos ausentes, cambios de fuente y selección de imágenes revisadas. La exportación real de prueba produjo un MP4 720 × 1280 con audio y duración esperados. El modelo en estas pruebas es simulado y el video es técnico, no una película resumida. Se comprobó en navegador el panel dentro de un proyecto importado y el bloqueo explícito al faltar un modelo. No se ha validado inferencia editorial real ni preparado el instalador definitivo.

### Actualización: reanudar la búsqueda de momentos destacados

Se guarda la respuesta validada de cada tramo terminado en un archivo de caché por proyecto, con escritura atómica. Al volver a iniciar una búsqueda compatible se reutilizan esas respuestas y se validan otra vez sus referencias y límites. Cambiar solo de cuatro a cinco momentos no obliga a repetir la lectura: se vuelve a elegir entre los candidatos guardados. La interfaz muestra cuántos tramos se reutilizaron. Reanudar sigue siendo una acción explícita; no arranca solo al abrir la aplicación.

La identidad incluye huella de la transcripción y descripciones revisadas, duración de la película, nombre y digest del modelo local, rango de duración y versión de este proceso. Si cambia cualquiera de ellos, se descartan los resultados incompatibles. Si no puede obtenerse una identidad del modelo, no se reutiliza caché. Se comprueba también que el modelo no cambie durante una generación ni antes de publicar la selección. Una entrada inválida o un archivo truncado se regeneran. Se conserva solo la combinación más reciente de análisis/opciones; no es un historial ilimitado. Un fallo de almacenamiento se comunica y no se anuncia como progreso guardado.

Validación: 124 pruebas aprobadas, 3 omitidas y compilación correcta. Las cuatro pruebas nuevas verifican reanudación tras fallo y reapertura, cambio de cantidad sin nuevas inferencias, invalidación por duración/modelo/evidencia, recuperación de datos corruptos y rechazo de respuestas si cambia el modelo en ejecución. Los modelos de estas pruebas son controlados; sigue pendiente validar la calidad de selección con inferencia real y películas completas, así como terminar el instalador.


## 0.8.9 · Taller de Max y Rex

El taller permite **copiar todos los diálogos y su guía**, trabajar el guion con el asistente y pegar la respuesta en **Insertar guion aquí**. También admite TXT completo. No exige el mapa ni el redactor de Ollama para este recorrido. Conserva el guion previo en Historial y comprueba que las referencias corresponden al análisis y la revisión actuales.

Max y Rex tienen personalidades persistentes y una guía de humor por género basada en la referencia del usuario, sin imponer modismos mexicanos. Se incluyen dos avatares originales con ocho poses, reacciones según el turno y acercamientos durante los pequeños teatros. La exportación no añade rótulos de aplicación o de presentador. Las imágenes propias importadas tienen prioridad.

El ritmo opcional distingue a Rex, más activo, de Max, más medido. La biblioteca existente permite instalar y comparar voces: el timbre y la interpretación dependen del modelo de voz, y el humor necesita revisión editorial. El texto completo admite hasta 32 MB sin recortes; cada réplica hasta 4000 caracteres. Se mantienen los límites de 15 minutos de narración y 30 segundos de teatro por escena. [Guía del taller](docs/taller-guion-duo.md).
