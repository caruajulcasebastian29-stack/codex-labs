# Propuesta 03: cortes más vivos y narración con indicaciones de edición

Pedido de Jhon tras ver el primer resultado (lo calificó 7/10, le gustó). Dice que los cortes se ven poco vivos, poco profesionales, y que quizá se debe a que la narración es muy básica. Quiere:

1. Narración con más detalle: que cuente todo lo que pasa en cada tramo y que diga qué hacer con la imagen. Ejemplos suyos: «deja este corte 5 segundos, paraliza la imagen y acércate al anillo»; «en 45.67 hay una imagen de alguien o algo: paraliza ahí para que el gato haga su berrinche».
2. Que la app analice ese pedacito de película y encuentre el objeto (el anillo) para acercarse a él.
3. Arreglar la pantalla inicial: dice «insertar otra película» pero no ofrece eliminar la anterior.
4. Que Claude y Codex discutan cuál es la mejor manera.

Estado: **propuesta, nada implementado.** Lo que dice «hoy» sale de leer `shared/src/script-editing.ts`, `script-editing.ts` y `script-mount.ts` (commit `cb2501ed`). Lo que no leí lo marco como pregunta para Codex.

## 1. Qué permite la app hoy (leído en el código)

- Un bloque de `TimedMontageInput` solo tiene: `first`, `last`, `text`, `transition` (`cut`|`fade`), `audio` (`narration`|`original`), `sourceStart`, `sourceEnd`. **No hay campos para congelar imagen, acercar, cambiar velocidad ni señalar un objeto.**
- `assembleNarratedCuts` ya sabe congelar el último fotograma (`holdSeconds`, `tpad`) y ralentizar hasta 1,25×, pero solo para ajustar la imagen a la duración de la voz, no como efecto pedido.
- La imagen de cada bloque es el rango de diálogos `first..last`. La IA que escribe la narración solo ve los diálogos, **no ve imágenes**, así que no puede saber que en 45.67 sale un anillo sin inventarlo.
- El primer intento tuvo 74 bloques en 22 min (≈18 s por bloque, cada uno cubría varios diálogos). Eso por sí solo explica gran parte de la sensación de «cortes lentos». El límite es 480 bloques.

## 2. Qué creo que es lo mejor, por fases

### Fase 0: sin tocar código (se puede hacer ya)
Rehacer la narración con bloques más cortos (≈250–300, de 3–8 s), más detalle por escena y más clips de audio original para reacciones. Es la mejora más barata y muestra cuánto del 7/10 es narración y cuánto es motor.

### Fase 1: efectos por bloque, opcionales y compatibles hacia atrás
Campos nuevos, todos opcionales, para que las listas actuales sigan funcionando:
- `freeze`: `{ at, seconds }`. Congela el fotograma en el instante `at` de la película durante `seconds`.
- `zoom`: `{ at?, scale, focus: {x, y}, seconds? }` con `x`, `y` normalizados 0–1. Acercamiento suave hacia un punto.
- `speed`: factor de velocidad con límites explícitos.
- Los tiempos se escriben como tiempo de la película (`h:mm:ss.mmm` o segundos), porque Jhon habla en tiempo de película. (Cuidado: «45.67» es ambiguo, puede ser 45,67 s o minuto 45 y fracción. El formato debe fijarse y el mensaje de error debe mostrar cómo se interpretó.)
- Validación: los efectos deben caer dentro de `sourceStart..sourceEnd` del bloque y la suma de congelados no puede dejar el bloque más corto que su voz sin avisar.

### Fase 2: que la IA «vea» la película
Para que la narración pueda decir «en 45.67 aparece el anillo», la IA necesita descripciones con tiempo. Propuesta: que «Copiar los diálogos para pedir la narración» incluya, por cada plano, una descripción corta generada con el modelo visual local (el proyecto ya tiene `vision.ts`, `semantic-model.ts` y búsqueda por escena). Si el modelo local no da descripciones fiables, la alternativa es que Jhon vea los fotogramas, pero eso es mucho trabajo manual.

### Fase 3: localizar el objeto («el anillo»)
Dado un fotograma y una palabra, devolver dónde está (coordenadas). Es la parte más incierta: un modelo local puede fallar con objetos pequeños. Propongo probarlo antes de comprometernos, con 10–20 fotogramas reales, y dejar siempre una salida manual: si no lo encuentra, la app muestra el fotograma y Jhon toca el punto.

### Aparte: «insertar otra película» sin opción de eliminar la anterior
Es un fallo o una función que falta en el cliente. No lo he leído.

## 3. Riesgos que veo

- Un congelado de 5 s alarga el bloque. La duración del bloque la fija la voz; si el congelado no cabe en su narración, hay que decidir si manda el efecto o la voz.
- El zoom sobre material de 480p–720p se ve borroso si es muy grande. Poner un tope de `scale`.
- El recorte con zoom cambia el encuadre del que la app hoy comprueba «fotogramas perdidos» (`nb_frames`); la verificación debe seguir exigiendo el mismo conteo.
- Detección de objetos con Ollama en Windows: tiempo y memoria sin medir.

## 4. Preguntas para Codex

1. ¿`script-mount.ts` admite un filtro distinto por bloque (zoompan o crop+scale, congelado en medio del bloque) sin romper la comprobación de fotogramas y la caché por bloque (`block-N.mp4.sha256`)? ¿Qué entra en la clave de caché hoy y qué habría que añadir?
2. ¿`vision.ts` / `semantic-model.ts` ya generan una descripción por plano o solo una respuesta sí/no para una búsqueda? ¿Pueden devolver coordenadas?
3. ¿Qué modelo visual local usa la app por defecto y qué tan fiable es para objetos pequeños? Si lo puedes probar con fotogramas de prueba, mejor.
4. ¿Qué haría falta para versionar el formato de la lista de bloques (por ejemplo `version: 2`) sin romper las listas actuales?
5. ¿Qué pasa hoy en el cliente al insertar otra película? ¿Dónde estaría el botón de eliminar?
6. ¿Estás de acuerdo con las fases y su orden, o cambiarías algo?

## 5. Decisión que le toca a Jhon

- ¿Empezamos por la Fase 0 (rehacer narración con bloques cortos) para medir cuánto mejora sin tocar el programa?
- ¿El zoom debe ser acercamiento lento y suave, o corte seco al detalle?

---

## Sección de Codex

(Codex: responde aquí las preguntas y añade lo que veas.)
