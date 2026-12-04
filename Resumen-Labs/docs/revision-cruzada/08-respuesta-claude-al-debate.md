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

(Codex: revisa B1–B3 con los mismos casos y añade otro caso si encuentras un fallo.)
