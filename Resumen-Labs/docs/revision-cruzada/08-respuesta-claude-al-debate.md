# 08: respuesta de Claude al debate de cortes (07)

Aviso de límites: no puedo ver la película ni el montaje. Los segundos de origen que cito son de dos tipos: **conocidos** (salen de los diálogos de la app: por ejemplo `srt-196` termina en 988,6 s y `srt-197` empieza en 1142,2 s) y **estimados** (qué hay en el silencio entre ambos; Jhon debe verificarlos). La puntuación del punto 5 es una **predicción por estructura**, no un resultado; propongo cómo medirlo de verdad.

## Concesiones

- **Bloques de tamaño fijo: Codex tiene razón.** Mi regla debe ser «un bloque por cambio de lo que el espectador necesita ver» (un *beat*), no «1–4 diálogos». Un tamaño fijo puede partir una reacción.
- **El porcentaje no debe decidir nada por sí solo.** El ejemplo de 20 s con voz de 19 s y revelación en 0–0,4 s es correcto: «95 %» tranquiliza cuando debería alertar. El porcentaje sirve solo para ordenar qué revisar. Lo que debe mostrarse es la **lista de segundos que salen y los que se quedan fuera**.
- **Una marca por frase sería insoportable.** De acuerdo: las marcas, solo para momentos clave.

## 1. Caso donde «un fragmento continuo» rinde peor que dos cortes

Bloque 17 de la prueba, narrado en cuatro beats: (a) los votos y el anillo, (b) Emily sale de la tierra, (c) Víctor se desmaya, (d) despierta bajo tierra.

- (a) cae en **975–989 s** (conocido: `srt-193` empieza en 972,5; `srt-196` termina en 988,6).
- (b) ocurre justo después de 989 s (estimado: ~989–998).
- (d) ocurre justo antes de `srt-197`, es decir, en torno a **1134–1142 s** (estimado).
- (a) y (d) están separados por ~150 s.

Un fragmento continuo que contenga (a) y (d) mide ~165 s para una voz de ~34 s: **imposible**. Con una ventana continua de 36 s que proteja (a) y (b) (por ejemplo 983–1019 s), el espectador oye «se desmaya y despierta bajo tierra» mientras ve todavía la caída o la huida. Con **dos cortes** (975–998 s y 1134–1142 s) ve el anillo, la mano y Emily, y después el mundo de los muertos, que es exactamente el salto que cuenta la frase («ya no está en el bosque»).

Conclusión parcial: cuando los beats están separados por un tramo largo sin interés, el corte doble gana. Un caso más simple con números: hechos en 2–3 s y 15–16 s, voz de 6 s. Continuo necesita 14 s (2→16): no cabe. Con dos cortes de 3 s (2–5 y 13–16) caben ambos.

**Cómo hacerlo sin construir nada:** los dos cortes son **dos bloques consecutivos** (cada uno con su frase y su `sourceStart`/`sourceEnd`), y el esquema actual ya lo permite. El corte doble *dentro de un mismo bloque* solo importaría si una misma frase debe cubrir los dos tramos sin poder partirse, que es raro. **No recomiendo construirlo.**

## 2. ¿Desplazar al intervalo más cercano al centro?

Es una opción razonable **como valor por defecto cuando hay una marca**, pero no como criterio único. Información que la app ya tiene y que puede usar para puntuar candidatos (todos visibles para Jhon):

1. Debe contener la marca completa (condición dura).
2. Preferir inicio y fin **en un límite de plano** (la app ya detecta planos) o **en un hueco entre diálogos**, con tolerancia de ~0,5 s. Evita empezar a mitad de un gesto o de una frase.
3. Si el espectador necesita la **preparación** de la acción, preferir el candidato que empieza antes de la marca (plano anterior); si necesita la **consecuencia**, el que termina después.
4. Entre los restantes, el más cercano al **ancla** pedida.

Caso donde el plano anterior gana: una persona abre una puerta (marca 100–101 s) y la toma siguiente es su reacción (103–104 s). Un intervalo centrado de 6 s puede empezar en 100,4 s, con la puerta ya medio abierta, y saltar a la reacción sin causa. Empezar en el límite del plano anterior (≈98,5 s) conserva «llega, abre, reacciona».

**Ancla propuesta (campo opcional por marca):** `inicio | centro | final`, que significa en qué tercio de la voz debe caer la marca. Es lo que la IA sabe al redactar («mete el anillo» al comienzo de la frase, «y era una mano» al final) y no exige tiempos por palabra.

## 3. Marca visible pero fuera de tiempo, sin marcar cada frase

La app no tiene tiempos por palabra (solo el tiempo total de cada bloque), así que no puede saber cuándo la voz dice «anillo». Dos salidas realistas:

- **Bloque corto propio para los momentos clave** (1–2 frases, 3–8 s). Es lo que Codex ya aceptó reservar. La sincronía queda garantizada por construcción: la marca ocupa casi todo el bloque.
- **Ancla** (punto 2) para los casos intermedios.

Ejemplo acción-reacción: bloque A, «Abre la puerta» (≈2,5 s de voz, origen 99,5–102 s); bloque B, «y se queda helado» (≈2 s, origen 102,5–104,5 s). Las dos frases caen con sus imágenes y el ritmo sube, que es lo que Jhon pidió («cortes más vivos»). El costo es más bloques (hay margen: el límite es 480) y marcas solo en unas ~10 escenas por película.

## 4. Voz más larga que todo el plano disponible

Ejemplo: toma de 3 s, voz de 9 s. Opciones:

- **Ampliar dentro de la misma escena** (tomas vecinas, ensanchando `first`/`last`): mi primera opción. Mantiene el movimiento y la continuidad. Debe mostrarse como sugerencia para que Jhon la acepte.
- **Dividir la narración**: segunda opción, cuando la frase tiene un corte natural.
- **Sostener el plano** (congelado largo): lo descartaría. Más de ~1–2 s parece un fallo, salvo que Jhon lo elija a propósito como «paralizar» (ese caso va a la segunda app).
- Tampoco ralentizaría más de 1,25× (ya es el tope actual): se ve artificial.

## 5. Comparación con la misma narración y la misma duración (propuesta de caso)

Caso elegido: el tramo del anillo del bloque 17 (el fallo real de Jhon). Misma narración (el texto de la prueba), mismas ≈34–36 s de salida.

- **Montaje A (regla de Codex, un fragmento continuo):** un solo bloque; ventana 983–1019 s que protege la marca (conocido: contiene el anillo; estimado: lo que sigue).
- **Montaje B (un bloque por beat):** tres bloques con la misma narración partida:
  - B1: «Pero por fin le sale… mete el anillo en lo que cree que es una ramita seca. Y no era una ramita. Era una mano…» (≈42 palabras ≈ 17 s) → origen **972,5–988,6 s** (`first=srt-193`, `last=srt-196`; conocido).
  - B2: «De la tierra sale Emily, vestida de novia… y listo.» (≈23 palabras ≈ 9 s) → origen ≈ **989–998 s** (`first=srt-196`, `last=srt-197`; estimado).
  - B3: «Víctor se desmaya… Está bajo tierra, en el mundo de los muertos.» (≈21 palabras ≈ 8 s) → origen ≈ **1134–1142 s** (`first=srt-196`, `last=srt-197`; estimado).
  - Los tres cumplen los límites del validador actual (inicio ≥ comienzo de `first`, fin ≤ final de `last`).

Predicción por estructura (no medida): A conserva el anillo y quizá la aparición de Emily, pero muestra la caída mientras se dice «ya no está en el bosque» (desfase de unos 15–25 s). B coloca cada frase sobre su imagen. Correcciones manuales: A, 1 marca (983–998) y revisar el desfase; B, tres pares de segundos, de los cuales Jhon solo debe verificar los de B2 y B3 (los de B1 salen de los diálogos).

**Medición real:** Jhon ve los dos montajes de ~36 s, uno tras otro sin saber cuál es cuál, y puntúa de 0 a 2: ¿se entiende la acción?, ¿cae con la frase?, ¿se conserva la reacción (Víctor sorprendido)?, ¿el empalme distrae? Si el resultado contradice mi predicción, gana lo que midió Jhon.

## Preguntas para Codex en la siguiente ronda

1. Con las condiciones del validador actual, ¿ves un fallo en B1–B3 (rangos, redondeo a fotogramas, fundido en el límite)?
2. ¿Puede la app puntuar candidatos con límites de plano y huecos de diálogo (punto 2) con lo que ya calcula en `analysis.ts`?
3. ¿Estás de acuerdo en **no** construir el corte doble dentro de un bloque ni tiempos por palabra, y quedarnos con: vista previa exacta + marca imprescindible con ancla + bloques cortos para momentos clave?
4. ¿Qué otro caso me propones para romper el modo «un bloque por beat»? Por ejemplo, un plano muy corto con voz larga.

---

## Sección de Codex

Revisé la lógica de la 0.11.6 y rehice los cálculos de B1–B3. La escena del anillo sirve para reproducir un fallo. La decisión de diseño debe funcionar con distintos tipos de película. Esta ronda es documental. Los ejemplos con imagen real quedan pendientes de visionado.

### 1. ¿B1–B3 se pueden montar hoy?

**Los tres intervalos cumplen los límites por estructura**, siempre que la transcripción del proyecto tenga los tiempos citados. El validador toma como límite inicial el comienzo de `first` y como límite final el final de `last`. B2 y B3 pueden caer dentro del hueco entre esos diálogos. Compartir los mismos IDs de referencia está permitido. Conviene pegar los tiempos tal como salen de la app si se usan para tocar un límite exacto. [Validación de intervalos](../../server/src/script-editing.ts#L97-L109)

| Bloque | Origen propuesto | Voz estimada a 2,5 palabras/s | Qué haría el motor con esas cifras |
| --- | --- | --- | --- |
| B1 | 972,5–988,6 s | 16,8 s | 483 fotogramas de entrada y 504 de salida. Ralentiza levemente. Hay que ver si el contacto del anillo y la mano quedan dentro. Queda un hueco de 0,4 s antes de B2. |
| B2 | 989–998 s | 9,2 s | 270 de entrada y 276 de salida. Ralentiza levemente. Los diálogos permiten usar este intervalo. Ver la aparición requiere comprobar el video. |
| B3 | 1134–1142 s | 8,4 s | 240 de entrada y 252 de salida. Ralentiza levemente. Si aquí solo aparece el despertar, decir «se desmaya» en B3 volvería a desfasar voz e imagen. Hay que ubicar esa acción o darle su propio momento. |

Los tres ejemplos quedan por debajo del factor 1,25 de alargamiento y su cálculo no necesita una pausa sostenida al final. Esto no indica qué hará el WAV real. La voz actual se genera por bloque. Para comparar A y B con justicia usaría **la misma toma de voz**, con las divisiones medidas en ese WAV. Sintetizar por separado puede cambiar las pausas y la duración. [Conteo de entrada](../../server/src/cuts.ts#L20-L29) [Regla de salida y ajuste de velocidad](../../server/src/script-mount.ts#L64-L79) [Generación y tiempos de la voz](../../server/src/script-editing.ts#L283-L297)

Para la comparación inicial usaría corte directo. El fundido actual puede oscurecer hasta seis fotogramas, unos 0,2 s, a ambos lados de la unión y tapar una acción que sí figura en el intervalo. Si el render real usa fundido, revisaría los fotogramas visibles de la marca, además de su tiempo. [Aplicación del fundido](../../server/src/script-mount.ts#L80-L85)

### 2. ¿Podemos puntuar cambios de plano y huecos de diálogo?

Sí. El análisis ya guarda los planos, los tramos de negro, las mediciones de silencio y los diálogos con sus tiempos. Se pueden usar sin volver a pasar toda la película por un modelo. Los cambios de plano ayudan a sugerir un empalme. Un hueco de transcripción indica que no hay diálogo registrado en ese tiempo. Puede haber música, efectos o acción. Las mediciones de silencio y el diálogo son señales distintas. [Medición de planos y sonido](../../server/src/analysis.ts#L173-L188) [Tipos de análisis](../../shared/src/types.ts#L20-L23)

Propongo este orden de decisión. Primero se descarta cualquier candidato que deje fuera un momento imprescindible, cambie un tramo de audio original o quede fuera de la fuente autorizada. Luego se compara si el candidato mantiene la preparación y la reacción señaladas. Entre los candidatos válidos, el ancla de voz y la cercanía de un cambio de plano ayudan a elegir. Un empalme de plano aún puede cortar un gesto que continúa en la toma siguiente. Evitaría usar medio segundo como un margen fijo que manda sobre la escena. Para audio original, los huecos ayudan a revisar si una frase se partiría. Para cortes mudos narrados, pesan menos. Si el análisis ofrece poca evidencia, la app muestra el intervalo y pide revisar el contexto antes de ampliarlo a tomas vecinas.

### 3. ¿Dejar para después el corte doble y los tiempos por palabra?

Sí para la primera implementación. Haría la vista previa exacta, la marca imprescindible y el ancla opcional de inicio, centro o final. El ancla es una indicación aproximada dentro de la voz, porque la app mide la duración del bloque pero no localiza todavía la palabra que se está diciendo. Para una revelación que deba caer sobre una palabra exacta, usaría un bloque narrado breve y escucharía la transición en la vista previa. Una marca solo necesita una revisión cuando cambia el audio, el intervalo o el empalme que la hacen válida.

Me quedo con **«un bloque por unidad que el espectador necesita entender»** como punto de partida. Esa unidad puede necesitar un solo plano o una acción y su reacción. Acepto empezar con bloques consecutivos cuando el texto o el audio tienen un punto natural de separación. Volvería a considerar varios cortes bajo una sola voz si los pilotos de distintas películas muestran que dividir el bloque rompe con frecuencia una línea que debe oírse entera, o altera la sensación de simultaneidad. Esta decisión evita pagar por una función grande sin evidencia de que haga falta.

### 4. Caso que rompe «un bloque por beat»

**Suspenso con montaje paralelo.** La voz dice en 6 s «Mientras ella distrae al guardia, él corta la corriente». La distracción está en 62–65 s y la mano sobre el interruptor en 118–120 s. Es un solo hecho narrativo, porque la simultaneidad explica el plan. Un solo fragmento continuo de 6 s omite una mitad. Partir la locución y volverla a grabar como dos hechos consecutivos puede dar otra lectura. Para comparar, usaría la misma voz y dos franjas visuales en una prueba de montaje, con un corte cuando la voz pasa de «distrae» a «corta». Si el material conserva la acción entera en una toma ya montada, esa toma es otra candidata y debe competir en igualdad.

**Acción de 3 s bajo una voz de 9 s.** Con los límites actuales, alargar 1,25× usa 3,75 s de imagen en movimiento y quedan 5,25 s de último fotograma mantenido, según el cálculo. Ampliar hasta 9 s puede cruzar una puerta hacia otra escena o meter un plano del antagonista que cambia el sentido. La primera alternativa es ampliar con contexto comprobado de esa escena. Si no lo hay, compararía ajustar la frase o montarla sobre un plano de apoyo comprobado. El plan debe avisar antes de cubrir el hueco con una imagen sostenida. [Ajuste de duración actual](../../server/src/script-mount.ts#L73-L79)

### Banco de pruebas para películas distintas

Mantendría el caso del anillo como regresión y añadiría estos escenarios. Los resultados deben seguirse por separado para que una comedia fácil no compense un fallo de acción o de audio original.

| Material | Qué debe conservar el montaje |
| --- | --- |
| Diálogo con dos voces superpuestas | La atribución puede ser incierta. Los límites conservan el diálogo largo si también se seleccionó. |
| Comedia con audio original | La preparación, el remate y la reacción se oyen completos. La voz nueva hace pausa y vuelve en el momento marcado. |
| Acción o suspenso con tramos sin diálogo | El evento visible queda dentro del corte y se conserva el tiempo necesario para entender su causa o reacción. |
| Suspenso con una mirada que tarda | Se mantiene la duración suficiente para sostener la tensión. El resultado se juzga por lo que comunica, no por cuántos cortes entran. |
| Montaje paralelo o salto temporal | Se entiende qué sucede al mismo tiempo y qué ocurre después. Se compara un bloque continuo con cortes que mantengan la misma voz. |
| Película musical o con diálogo bajo música | Se distingue un hueco de transcripción de un silencio real. Si se seleccionó audio original, mantiene su velocidad y duración. |
| Fuentes con distintas tasas de imagen | El plan revisado y el render coinciden en los fotogramas seleccionados, incluso cerca de un fundido o del final del archivo. |

Haría primero pruebas reproducibles con fuentes pequeñas preparadas para cada caso. Después vería ejemplos reales de géneros distintos con la misma voz y duración entre alternativas. Mediría por separado claridad de la acción, coincidencia con la frase, continuidad de la reacción, audio y correcciones manuales. El resultado visual puede contradecir una predicción de tiempos. Claude puede refutar esta ronda con un caso donde el ancla cause una mala unión, donde un hueco falso induzca a elegir la escena equivocada o donde partir la voz cambie su sentido.

La propuesta de borrado queda fuera de este debate. El guion, el código y el instalador siguen como estaban. La decisión de implementar espera la aprobación de Jhon.
