# Sincronización por contenido — 0.9.4

La edición 0.9.2 medía los tiempos de las frases, pero la selección de imágenes dependía de las referencias entregadas con el guion. Una referencia válida podía acompañar una acción distinta. Esta edición estudia las imágenes dentro de la app y busca una escena para cada acción narrada. No necesita reglas, nombres ni tiempos particulares de una película.

## Actualizar un proyecto existente

1. Instala la actualización completa. Se conservan película, guion, modelos, narración y trabajos anteriores.
2. Abre **Preparar equipo → Preparar sincronización de imágenes**. Descarga una vez el observador visual, el analizador gramatical español, el comprobador de correspondencia y su motor; los que ya estén preparados se reutilizan. No vuelvas a generar la narración si ya te gusta.
3. Abre el proyecto y ve al **paso 6 → Estudiar película y sincronizar con el guion**. No necesitas volver a copiar el guion a otra IA.
4. Escucha cada frase mientras revisas su imagen propuesta. Una frase pendiente no se rellena con otra escena. Puedes buscar en el estudio completo, comprobar otra escena con el modelo o elegir manualmente un instante que hayas revisado personalmente.
5. Aprueba cada relación entre frase e imagen, después la revisión global y pulsa **Preparar cortes sincronizados**. Revisa el montaje y genera el MP4. Continúa con los avatares como antes.

La revisión manual queda registrada. Selecciona el instante concreto dentro del plano; elegir una ventana larga no significa que su primera imagen muestre la acción. La app exige escuchar la vista previa antes de confirmar una selección manual.

## Recuperación del estudio incompleto (0.9.4)

La respuesta visual de 0.9.3 podía agotarse en 700 tokens, incluso antes de cerrar su JSON. Ahora cada lectura dispone de mayor salida y de contexto creciente en los reintentos y puede repetirse hasta tres veces con espacio creciente y una corrección de formato. Cada respuesta se valida entera, con el mismo identificador y las mismas imágenes. Una descripción que repite la misma oración larga tres veces necesita otra lectura; una respuesta cortada nunca se convierte en una coincidencia.

Se guarda cada fragmento válido inmediatamente. Un error de respuesta en otro fragmento deja este pendiente, permite estudiar los restantes y después vuelve a intentarlo. Una ventana larga que sigue fallando se estudia con más detalle en fragmentos de dos segundos: todos deben tener una observación válida antes de publicar el índice. No se fabrica una descripción del intervalo fallido.

La pantalla muestra cuántos fragmentos están completos y cuántos quedan pendientes. Si no se resuelven, el resultado completo queda sin publicar y se ofrece **Retomar estudio y sincronización**. Se reutilizan los fragmentos válidos de la edición anterior. Para retomar, deja desmarcada la opción de ignorar el estudio guardado. La cancelación conserva el avance y la narración.

El estudio de la película no tiene un plazo global que obligue a terminar deprisa. Cada consulta conserva un límite para detectar un motor bloqueado y puede cancelarse. Un motor desconectado o un error de lectura detienen el proceso con su causa; no se confunden con una escena que el modelo necesita volver a observar. La comprobación de una imagen elegida dispone de tiempo para sus reintentos.

## Qué cambia

- Un analizador gramatical español local identifica oraciones, acciones coordinadas y cláusulas temporales. Conserva juntos sujetos compuestos, atributos y complementos que necesitan su contexto. Devuelve posiciones entre palabras originales: el programa reconstruye los fragmentos sin generar ni cambiar palabras o signos; solo se normalizan espacios. La voz completa de cada intervención se mantiene y se mide con Whisper local cuando hace falta ubicar sus frases.
- Se estudian todos los planos del análisis de la película, incluidos los silenciosos. Los planos largos se dividen en ventanas de hasta ocho segundos, con muestras del principio, mitad y final. Los intervalos dudosos se revisan con ventanas más cortas. Los fotogramas de cada plano se agrupan en una tira visual con paneles ordenados y tiempos conservados. Cada consulta analiza una sola ventana para evitar mezclar escenas. El procesamiento por imagen utiliza un contexto acotado; las consultas de texto conservan espacio para sus fuentes.
- Cada ventana se clasifica como historia, créditos, logo, negro o incierta. Los créditos de autores y presentación no se ofrecen como escenas narrativas. Las cartelas de tiempo o lugar que aportan historia pueden conservarse.
- El comienzo narrativo se comprueba de nuevo con el primer fotograma en intervalos finos; no se acepta automáticamente el inicio de una ventana amplia que podría contener una presentación. Se puede indicar manualmente el comienzo y final de la historia desde el reproductor.
- La búsqueda combina las descripciones visuales y los diálogos. Las referencias temporales orientan el orden de búsqueda, pero no limitan los candidatos a ese instante: en cine, el diálogo puede continuar mientras se muestra otra escena.
- La selección se vuelve a comprobar con una observación nueva de los fotogramas del fragmento que realmente se mostrará. El observador recibe las imágenes sin la narración ni sus diálogos de referencia; después se compara esa observación independiente con la frase. No se reutiliza la descripción amplia que sirvió para buscar el candidato. Un clasificador de inferencia textual independiente compara la descripción y sus límites con la frase completa. La coincidencia necesita respaldo suficiente; no depende de una bandera generada por el observador. No se aprueba una imagen solo porque coincide el diálogo. Las identidades, planes o comentarios figurados que no se puedan comprobar quedan pendientes para una selección personal revisada.
- Si el fragmento pertinente termina antes que la frase, se mantiene su último fotograma. No se avanza a otra escena para rellenar la duración ni se repite una acción automáticamente.
- Los cortes convierten el rango de color completo a video de rango limitado antes de codificar. Esto evita rechazar fuentes procedentes de imágenes JPEG aunque tengan los fotogramas y la resolución correctos. Los cortes usan el mismo orden de decodificación, incluso si se retiene un solo fotograma; así la unión directa conserva 30 fps sin huecos de marcas DTS. La caché distingue la receta nueva; no cambia la voz.
- Los subtítulos del montaje sincronizado utilizan las nuevas frases medidas. El reparto de líneas dentro de una frase sigue siendo aproximado.
- Las vistas previas comparten un control de reproducción: comenzar otra pausa la anterior. Cambiar de paso también detiene los medios ocultos.

## Conservación y límites

El estudio utiliza muestras, no inspecciona individualmente todos los fotogramas ni certifica el significado completo de la película. Puede omitir un gesto entre muestras o no reconocer una identidad. Una coincidencia dudosa queda pendiente; se puede revisar el original y seleccionar manualmente una imagen pertinente, o corregir un hecho del guion que la película no respalde.

El estudio completo puede tardar considerablemente según la duración de la película, la cantidad de planos y el equipo. Se realiza localmente, sin API de pago ni subir película o guion. Se conserva el índice de imágenes terminado y el avance de descripción para retomar. **Volver a estudiar las imágenes ignorando el estudio guardado** fuerza una evaluación nueva, incluidas sus coincidencias; la voz permanece igual.

Las intervenciones con varias acciones necesitan hasta 30 segundos de audio para la alineación interna conocida. Si se supera la ventana del alineador, se solicita dividir el turno; no se inventan tiempos ni se publica una narración parcial.

Un error o una cancelación conserva el mapa aprobado anterior y el video guardado. Las propuestas parciales se escriben separadas del resultado final. Cambiar película, análisis o narración invalida el estudio correspondiente. Los montajes anteriores permanecen en las opciones avanzadas y el recorrido vuelve al paso 6: no se presentan como corregidos por instalar la actualización.

## Verificación

- Pruebas de servicio y HTTP: búsqueda fuera del tiempo engañoso del diálogo, descarte de presentaciones, selección visual equivocada rechazada, división de acciones, tiempos medidos, edición manual, conservación del WAV y del resultado aprobado ante fallo, cancelación, revisión y caché.
- Exportación FFmpeg real con comprobación de píxeles y duración. Un guion cuyo diálogo apunta a la escena inicial debe exportar la imagen correspondiente encontrada posteriormente.
- Chromium: recorrido completo de la app, disponibilidad de controles, búsqueda, revisión, recuperación del estudio, reproducción de una sola narración y diseño móvil. Estas pruebas usan un modelo controlado para verificar la integración; no acreditan por sí mismas precisión semántica.
- Windows incluye dos comprobaciones con el modelo visual real preparado por la app: comparación de imágenes de una obra con licencia abierta y flujo de la aplicación instalada con Piper, estudio, revisión y MP4. Los fotogramas de prueba no son condiciones particulares de producción. El segundo comprobador verifica los píxeles del MP4 y rechaza una imagen exportada incorrecta o un WAV alterado aunque su UUID siga igual.

Las voces, sus ajustes y su interpretación no se modifican en esta edición.

## Decisiones de implementación y comprobación

Las consultas visuales reciben una sola ventana, con sus fotogramas en una tira ordenada. El modelo real mezclaba descripciones cuando recibía ventanas ajenas juntas. Agrupar las muestras de un mismo plano reduce las ejecuciones del codificador sin mezclar fuentes; la caché del estudio anterior se invalida cuando cambia su receta.

La observación del corte es independiente de la narración. La comparación visual directa llegó a describir el objeto narrado en una imagen ajena. Separar observación y comparación corrigió esa contaminación, pero una ejecución posterior del verificador generativo describió correctamente el objeto ajeno y aun así devolvió `matches:true`. Esa decisión generativa se sustituye por un clasificador NLI fijo: MiniLM multilingüe, en ONNX FP32 y CPU. El programa calcula la aprobación con sus probabilidades, no con una bandera escrita por un modelo generativo. El contexto completo debe favorecer el respaldo con margen ≥0,20. El pasaje completo o una oración factual debe respaldar la frase completa con puntuación ≥0,75 y margen ≥0,20; los hechos sin notas también deben favorecer esa misma afirmación. Un contexto original contrario o una contradicción fuerte en cualquiera de las comprobaciones impiden aprobar. Estas puntuaciones no certifican una precisión universal ni sustituyen la revisión.

El comprobador recibe solo la descripción independiente y sus límites, más la frase completa. No recibe los diálogos para justificar una imagen distinta. Comprueba tanto los hechos originales como esos hechos acompañados por todas las incertidumbres del observador; las notas no pueden fabricar una coincidencia. No añade encabezados vacíos cuando no hay incertidumbres. No genera palabras ni usa conocimiento externo de una película. Si la pareja excede 512 tokens o la observación requiere más de 32 oraciones se abstiene, sin truncar una parte de la observación ni de la narración. Todas las oraciones se comprueban con la narración entera y todas las incertidumbres; no se eligen solo fragmentos favorables. Sus posiciones se cotejan con el texto original, sin omisiones ni reordenamientos. Algunas equivalencias entre idiomas, planes, identidades y bromas figuradas requieren elección manual aunque la escena pueda ser pertinente. Las propuestas se revisan siempre antes de exportar.

El modelo fijo y su tokenizador ocupan unos 445 MB y se descargan una vez con revisión y SHA256 fijados. Se verifican antes de cargarse. Las variantes INT8 ensayadas perdieron demasiada precisión básica y se descartaron. La comprobación conserva el contexto, pero también busca una afirmación precisa cuando un párrafo añade detalles ajenos al hecho narrado. FP32 aprobó las observaciones pertinentes y rechazó las ajenas al reproducir los datos de dos ejecuciones Windows. El corpus adicional rechazó los cambios probados de objeto, acción, color, identidad y negación, con y sin notas de incertidumbre; dos equivalencias reales entre idiomas quedaron pendientes, registradas como abstenciones. Esa prueba de componente no sustituye la prueba de la aplicación instalada con imágenes nuevas y MP4.

La gramática utiliza spaCy 3.8.7 y `es_core_news_sm` 3.8.0 en CPU. El modelo generativo había alterado palabras, separado sujetos de su verbo y producido etiquetas de acción sin respaldo gramatical. El parser calcula dependencias y posiciones; no recibe permiso para escribir texto. Se revisan verbos de cláusulas coordinadas, temporales y yuxtapuestas, manteniendo sus conectores; los complementos verbales y relativos conservan su contexto. La ausencia de una acción a cada lado impide un corte opcional. Esto tampoco certifica una interpretación perfecta: el parser puede omitir o interpretar mal una relación, y la comprobación visual y la revisión siguen siendo necesarias.

El botón de sincronización prepara el observador visual y un entorno Python `runtimes/syntax` independiente de `runtimes/ai`, que sigue atendiendo voces y transcripción. Las dependencias Windows, el modelo gramatical y el comprobador NLI se descargan con versiones y SHA256 fijados; no se cambian los paquetes de la voz. No se necesita descargar el redactor generativo de 4B para separar acciones. El modelo gramatical ocupa unos 12 MB; sus dependencias requieren espacio adicional. Se comprueba que el parser realmente cargue antes de estudiar la película.

Los fragmentos se construyen del texto original y se comprueban su huella, número de palabras y orden de fronteras. Las pruebas nativas conservan las dos separaciones de acciones y los dos rechazos de cortes entre sujetos y colores; añaden cláusulas temporales, relativos, abreviaturas y coordinaciones encadenadas. Se invalida la caché de división anterior sin regenerar el WAV. Un turno admite hasta 512 palabras, 4000 caracteres y 40 unidades; el límite de alineación interna sigue siendo 30 segundos. Los trabajadores locales de gramática y comprobación tienen plazos de 30 segundos, salida acotada y cancelación.

Fuentes y licencias del analizador descargado: [spaCy](https://github.com/explosion/spaCy) (MIT) y [es_core_news_sm 3.8.0](https://github.com/explosion/spacy-models/releases/tag/es_core_news_sm-3.8.0) (GNU GPL 3.0, según sus metadatos). Se descargan sin modificar y conservan sus avisos dentro del entorno privado. El clasificador usa [multilingual-MiniLMv2-L6-mnli-xnli](https://huggingface.co/MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli), convertido a ONNX por [onnx-community](https://huggingface.co/onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX); la revisión y las huellas exactas están en `server/src/visual-entailment.ts`.

En CI se publican dos estados intermedios de progreso cuando pasan la comparación de imágenes y la exportación semántica instalada. Conservan `status:running`; no publican un instalador ni sustituyen las comprobaciones restantes. Fuera de la ejecución optativa de GitHub no escriben al repositorio.

Las comprobaciones nuevas del guion y la sincronización se ejecutan antes que las comprobaciones históricas de referencias para detectar antes sus fallos. Todas siguen siendo obligatorias antes de publicar. Los plazos del servidor de pruebas permiten inferencia en CPU; no se relajan las exigencias de selección correcta, rechazo de imágenes ajenas ni conservación del audio.

El estado de exportación se vuelve a leer si el trabajo activo cambia durante la consulta del mapa semántico. Una prueba detiene esa lectura, completa el trabajo y comprueba que se recuperen el estado terminado y su resultado, evitando anunciar una interrupción falsa.


## Apertura TRAILER y conversación (0.9.5)

El guion importado admite `section: "trailer"` en uno o varios segmentos iniciales, seguidos por `section: "dialogue"`. Los guiones guardados sin sección conservan su comportamiento de conversación. El título es una indicación de producción; no se añade al texto locutado.

La apertura puede anticipar imágenes de distintas partes de la película. No obliga a encontrar un plano que represente toda la sinopsis. Si no incluye un mapa visual explícito, el analizador gramatical divide el texto original en ideas sucesivas y obtiene citas literales de cada idea. El modelo local elige únicamente el identificador de una de esas citas; no calcula los límites de palabras ni genera otro texto. No puede reescribir el texto, añadir objetos ni inventar tiempos. La app mide los límites de esas ideas sobre el audio real mediante Whisper. Si falta alguna palabra, una búsqueda queda fuera de su propia idea o no se pueden medir los límites, se conserva la narración y se detiene ese intento.

Cada búsqueda del TRAILER se contrasta con imágenes reales para ilustrar esa idea concreta. La revisión muestra tanto la narración completa como la cita visual comprobada: esto no verifica literalmente todas las afirmaciones abstractas de una sinopsis. Los diálogos posteriores siguen comprobando la acción narrada completa, sin sustituirla por una palabra temática. Ambos modos excluyen créditos, exigen una imagen pertinente y requieren revisión de imagen y audio antes de exportar.

También se puede suministrar `visualBeats` con los textos íntegros, sus referencias reales y `visualQuery` opcional únicamente en TRAILER. La búsqueda debe ser una cita continua de palabras completas de su propio `text`. Si esos fragmentos ya tienen tiempos medidos en la voz, se reutilizan. No se reparten segundos según la longitud del párrafo. El mapa de tiempos anterior se recalcula cuando cambia el modo, el texto o sus indicaciones visuales; el estudio de imágenes compatible se conserva.

El montaje empieza con las imágenes del avance y continúa con las escenas de cada intervención. Los avatares se ocultan durante los intervalos de TRAILER y aparecen en la conversación. Las referencias de la apertura no obligan a comenzar la conversación en el final de la película. Añadir texto hablado requiere preparar su voz; las grabaciones de turnos sin cambios siguen disponibles en la caché. Estudiar o retomar la sincronización no regenera el WAV guardado.


## Grupos de diez y recuperación de conexión (0.9.6)

El estudio se organiza en grupos de hasta diez lecturas de escenas. Cada lectura analiza por separado una tira de muestras temporales del mismo intervalo; los grupos no mezclan diez escenas en una sola consulta. Los fragmentos ambiguos conservan la revisión más detallada. Cada observación válida se guarda inmediatamente en un archivo atómico y, al terminar el grupo, se confirma el punto de reanudación y se descarga el modelo de memoria antes de continuar. El último grupo puede contener menos de diez lecturas.

El progreso muestra el grupo actual, las lecturas completadas y las observaciones guardadas. La consulta de progreso no reescribe ni vuelve a cargar todas las descripciones de la película. Los estudios parciales de versiones anteriores se incorporan al nuevo diario conservando las lecturas compatibles. Una entrada corrupta se vuelve a estudiar; las demás permanecen disponibles.

Si se pierde la conexión del navegador con la aplicación, la interfaz conserva el estado mostrado y permite reintentar la lectura del progreso. No vuelve a enviar automáticamente órdenes de iniciar, revisar o exportar. Tras recuperar el motor, el estudio interrumpido se puede retomar desde los archivos guardados, manteniendo el guion, la voz y los resultados aprobados.

### Comprobación de hechos de fondo y relaciones

El comprobador conserva el pasaje completo, cada afirmación, sus limitaciones y los mismos umbrales de apoyo y contradicción. Una afirmación sobre otro objeto del fondo puede recibir una contradicción NLI espuria al compararse aisladamente con la narración. Antes de usarla como veto se comprueba si se refiere al sujeto o núcleo nominal de la frase: solo se considera ajena cuando todas las comprobaciones de tema, tanto crudas como con limitaciones, lo descartan con el umbral original. Si la relevancia es incierta o no hay entidades identificables, se conserva el veto anterior. No se omiten hechos para rescatar una coincidencia.

Además, el analizador rechaza relaciones espaciales opuestas expresadas sobre los mismos dos argumentos nominales, aunque la red dé apoyo. Esta comprobación solo añade rechazos; no puede aprobar una imagen. Las coincidencias guardadas registran la política y se vuelven a verificar en un nuevo estudio cuando esa política cambia, conservando la narración.

### Recortes pendientes del tráiler

La verificación prueba primero los recortes habituales. Si no bastan y duran más de 2,1 segundos, examina también un recorte central de 2 segundos con la misma consulta completa. Solo se usa el intervalo que se verificó; el montaje conserva su último fotograma cuando la voz dura más.

Al finalizar todas las frases, vuelve a contrastar las pendientes con hasta ocho recortes ya encontrados, ordenados por pertinencia visual. No copia la aprobación de otra frase: evalúa su propia consulta literal contra la observación independiente de esas imágenes. Las observaciones de verificación se conservan en memoria por modelo, tiempos y hash de los fotogramas; nunca se reutilizan como verificación las descripciones iniciales del índice. La caché se limita a 64 recortes y se limpia al liberar el modelo. Los intentos quedan registrados por frase (primeros y últimos, hasta 24) para conservar la razón de rechazo de cada candidato. Ninguna coincidencia se marca revisada automáticamente y el WAV se conserva.

### Avance y errores de fotogramas (0.9.7)

La barra de estudio muestra fragmentos completos guardados / total de la película, con un decimal. Por ejemplo, 577/605 es 95,4 %, aunque la ponderación del proceso completo sea 47 %. Al terminar el estudio se muestra aparte el avance de sincronización del guion. Los reintentos o las observaciones parciales no incrementan artificialmente el número de fragmentos completos.

Cada intento indica el intervalo de la película, si se están preparando fotogramas o analizando imágenes, el intento visual, la pasada y el tiempo transcurrido en esa operación. El reloj no representa avance de la inferencia. Se conserva la fecha de la última observación guardada. Los lotes cuentan intentos, incluidos los fallidos y las reanudaciones. Un estudio detenido se etiqueta como tal y conserva el detalle técnico del error.

La extracción y las tiras JPEG especifican rango completo YUV (`yuvj420p`) y un solo hilo del codificador de salida. No basta colocar `-threads 1` antes de las entradas, porque eso no limita el codificador de salida. No se cambia la receta del estudio ni se borran las lecturas anteriores: retomar sigue leyendo únicamente las observaciones que faltan.

### Recuperación real de lecturas pendientes (0.9.8)

Al retomar un estudio con observaciones guardadas, las ventanas que faltan se leen directamente fotograma por fotograma, sin repetir primero el mismo análisis conjunto. En un estudio nuevo, una respuesta conjunta inválida agotada también activa este método. Los errores de conexión, memoria, cancelación o archivos no activan este reemplazo.

Cada imagen original conserva su instante y se observa sin narración. Solo cuando todas las imágenes de la ventana tienen una respuesta válida se guarda la observación conjunta, con todas las descripciones, texto legible e incertidumbres. No se publica una ventana a partir de una lectura parcial. Si las categorías de las imágenes difieren se mantiene `unclear` y se aplica el estudio de detalle existente. La comprobación independiente de coincidencias, sus umbrales y la revisión manual siguen siendo obligatorias.

La sesión distingue lecturas iniciadas, observaciones nuevas guardadas y lecturas rechazadas; muestra el fotograma que se está leyendo. Cinco lecturas de ventana consecutivas sin guardar ninguna observación detienen el trabajo conservando el diario, en lugar de repetir indefinidamente. Las ventanas ya guardadas y el WAV se reutilizan.

La extracción de imágenes comprueba ahora que FFmpeg haya creado un JPEG completo antes de renombrarlo. Si la búsqueda directa termina con éxito pero sin archivo, decodifica únicamente el intervalo original (máximo ocho segundos) y toma su último fotograma válido anterior al instante pedido. Esto cubre muestras cercanas al final de videos o intervalos de baja frecuencia de imagen sin tomar la escena siguiente ni un fotograma ajeno al intervalo. Si ambas extracciones fallan, no se publica un archivo inexistente. La nueva versión de caché de imágenes se aplica al extraer los pendientes y las verificaciones; no invalida las observaciones ya guardadas.

La comprobación del observador, el analizador y el verificador se ejecuta como primera fase visible y cancelable del trabajo. Todas las comprobaciones siguen siendo obligatorias antes de extraer imágenes. Su plazo conjunto es de 75 segundos, manteniendo los plazos propios de cada ayudante; ya no se agrupan dentro de una petición HTTP de 15 segundos. Un fallo se conserva con su motivo original en el estado del trabajo.
