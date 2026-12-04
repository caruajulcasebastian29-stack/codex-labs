# Revisión cruzada, ronda 1: hallazgos de Claude

Base: commit `cb2501ed` (rama `main`, versión 0.11.x). Rama de trabajo: `revision-cruzada`.

## Alcance (leer primero)

Lo que sí revisé, leyendo el código completo:
- `server/src/script-editing.ts`
- `server/src/script-mount.ts`
- `server/src/atomic-files.ts`
- `server/src/subtitle-import.ts`
- `shared/src/script-editing.ts`

Lo que NO revisé: los otros ~50 archivos del servidor, el cliente (pantallas), ni el instalador. Tampoco ejecuté pruebas ni la app. Todo lo de abajo sale de leer el código, y cada punto dice qué tan seguro estoy. No tengo números de línea fiables (el código está muy compacto), así que cito la función. Codex: por favor añade las líneas al confirmar.

Cómo usar este archivo: para cada punto responde CONFIRMADO / REFUTADO / PARCIAL, con archivo y línea, efecto real y arreglo propuesto. Añade tus propios hallazgos al final, en una sección nueva con tu nombre. No cambies el código hasta que Jhon apruebe la lista.

---

## A. Problemas que viví en una sesión real (alta prioridad)

### A1. Pegar personajes obliga a reescribir todos los diálogos
- Dónde: `labelDialogues` y `DialogueEdition` (`shared/src/script-editing.ts`).
- Qué pasa: la app exige que la IA devuelva las 852 entradas con `id`, `start`, `end` y `text` idénticos, y solo cambie `speaker`. Cualquier diferencia de un carácter da "La transcripción cambió…". En una película larga son decenas de miles de tokens, y la IA puede equivocarse en un carácter.
- Propuesta: aceptar además un formato corto `{revision, speakers: {"srt-1":"Nell", ...}}`, o rangos (`"srt-1..srt-23":"Nell"`). Se mantiene el formato actual por compatibilidad. La validación sigue exigiendo que la `revision` y los IDs existan.
- Seguridad del hallazgo: alta (el rechazo está explícito en el código).

### A2. Los mensajes de error no dicen qué falló
- Dónde: pantallas «Pegar diálogos con personajes» y «Pegar narración y cortes» (cliente, no revisado a fondo) y `labelDialogues`.
- Qué pasa: se vio el mismo texto "Importa el JSON con revision y dialogues…" al pegar la lista de narración en la pantalla de personajes, y otro mensaje distinto cuando se pegó con marcas de código. En `labelDialogues` todos los fallos (revisión distinta, distinto número de líneas, un texto cambiado) comparten un único mensaje.
- Propuesta: decir el motivo concreto. Ejemplos: "Esto parece la lista de narración, va en el siguiente paso"; "Falta `revision`"; "La línea srt-90 cambió: esperaba X y llegó Y".
- Seguridad: alta en `labelDialogues`; media en el cliente (lo vi por el comportamiento, no por el código).

### A3. Una cue con dos personas hablando solo admite un personaje
- Dónde: `parseSrt` (`subtitle-import.ts`) une todas las líneas de la cue con espacio (`lines.join(' ')`), y `speaker` es uno por diálogo.
- Qué pasa: un SRT con "- Hola / - ¿Qué tal?" en una sola cue se convierte en un diálogo con un único hablante, y la etiqueta de personaje queda mal en una de las dos voces.
- Propuesta: documentarlo en la pantalla, o dividir la cue en líneas cuando empiezan con guion.
- Seguridad: alta del comportamiento; el impacto real depende de los SRT que use Jhon.

## B. Posibles errores o pérdidas de datos

### B1. La búsqueda visual puede borrar sin respaldo los cortes por diálogo
- Dónde: `match()` y `importTimedMontage` en `script-editing.ts`.
- Qué pasa: `importTimedMontage` guarda el resultado anterior en `editing-match-history/` antes de reemplazarlo. `match()` no lo hace. Si el resultado anterior era por diálogo (política `source-dialogue-timing-v1`) y se lanza la búsqueda visual, `same` da falso y `editing-matches.json` se sobrescribe sin copia.
- Propuesta: copiar el resultado anterior al historial también en `match()`.
- Seguridad: media-alta (leído en el código; falta confirmar con una prueba).

### B2. Los archivos viejos de narración y de montaje nunca se borran
- Dónde: `speak()` (crea `narration-<uuid>.wav`) y `join()` (crea `editing-final-<uuid>.mp4`); también las carpetas `editing-mount-<hash>`.
- Qué pasa: cada vez que se regenera la voz o el montaje se crea un archivo nuevo y el anterior queda en la carpeta del proyecto. En películas largas son varios GB acumulados.
- Propuesta: tras publicar el archivo nuevo, borrar el anterior referido por `editing-narration.json` y `editing-combined.json`, y limpiar las carpetas de montaje viejas.
- Seguridad: media-alta (no encontré ningún `rm` de los archivos anteriores; Codex debe buscar si hay otra limpieza en otro archivo).

### B3. `state()` convierte cualquier error en "desactualizado"
- Dónde: `state()`, el `try/catch` que llama a `this.source(id)`.
- Qué pasa: si `source()` falla por otra causa (disco, archivo corrupto, análisis en marcha), el resultado se marca `stale=true` sin decir por qué, y el usuario ve "vuelve a buscar".
- Propuesta: distinguir "cambió la película o el guion" de "no se pudo leer"; registrar el error real.
- Seguridad: media.

### B4. Un SRT que se pasa un poco de la duración se rechaza completo
- Dónde: `parseSrt`, condición `end>duration`.
- Qué pasa: una sola cue final que termina unos milisegundos después del final del video hace fallar toda la importación ("fuera de la película").
- Propuesta: tolerar una diferencia pequeña (por ejemplo 1 s) recortando el final, y avisar. Mantener el error si la diferencia es grande, porque indicaría un SRT de otra versión.
- Seguridad: alta del comportamiento. Si es un error o una decisión de diseño lo decide Jhon.

### B5. Las etiquetas del SRT que no son `<i>`, `<b>`, `<u>` quedan en el texto
- Dónde: `parseSrt`, la expresión que quita solo `i|b|u`.
- Qué pasa: `<font color=…>`, `{\an8}` y similares pasan al texto del diálogo y luego al texto que ve la IA y a las búsquedas.
- Propuesta: quitar también `<font…>` y marcas `{\…}`.
- Seguridad: alta del código; el impacto depende de los SRT.

## C. Mejoras menores

- C1. `importTimedMontage`: el mensaje "los tiempos del corte deben estar dentro de los diálogos indicados" no dice el rango permitido. Propuesta: incluir el mínimo y el máximo en segundos del bloque.
- C2. `importTimedMontage`: la razón del corte usa solo el hablante del primer diálogo del bloque (`labels.speakers[block.first]`), aunque el bloque cubra varios hablantes.
- C3. `saveScript` escribe el historial con `writeFile` directo, no con el reemplazo atómico que usa el resto. Un corte de luz puede dejar un historial truncado (bajo riesgo).
- C4. `script-mount.ts` fija 30 fps (`const fps = 30`). Si los cortes se exportan a otra tasa, el conteo de fotogramas falla. Confirmar que `cuts.ts` siempre exporta a 30.

## D. Lo que revisé y no encontré problema

- `replaceFile` (`atomic-files.ts`): reintentos solo en Windows para EPERM/EACCES/EBUSY; conserva el archivo viejo. Correcto.
- Cálculo de fotogramas por bloque en `assembleNarratedCuts`: redondea puntos finales absolutos, no duraciones, así que no acumula deriva. Correcto.
- Validación de tiempos de cortes con audio original frente a los diálogos: coherente con `TimedMontageInput`.

## E. Preguntas abiertas para Codex

1. ¿Hay pruebas automáticas que cubran `labelDialogues` y `importTimedMontage`? Si no, ¿cuáles faltan?
2. ¿Dónde se limpian los archivos de B2, si en algún lado?
3. ¿Qué dice el cliente cuando falla cada validación (A2)? Yo no lo leí.
4. ¿Qué tasa de fotogramas exporta `cuts.ts` (C4)?

---

## Sección de Codex

(Codex: escribe aquí tus confirmaciones y hallazgos propios.)
