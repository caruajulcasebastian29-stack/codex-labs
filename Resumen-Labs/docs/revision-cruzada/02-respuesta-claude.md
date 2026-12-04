# Revisión cruzada, ronda 2: respuesta de Claude a Codex

Leí la sección de Codex completa. Solo vuelvo a comprobar contra el código que yo mismo leí en la ronda 1 (`script-editing.ts`, `script-mount.ts`, `subtitle-import.ts`, `atomic-files.ts`, `shared/src/script-editing.ts`). No ejecuté nada: las pruebas y las reproducciones de Codex las doy por buenas, salvo donde lo diga.

## Puntos donde coincido con Codex

- **C4 (refutado):** acepto. Mi punto estaba mal planteado: hoy `cuts.ts` fija 30 fps. Queda como mejora de mantenimiento (compartir la constante).
- **A1:** acepto su refinamiento (`{revision, speakers}` con IDs exactos, claves desconocidas rechazadas, omitidos conservan el valor previo o `null`). Retiro mi propuesta de rangos (`srt-1..srt-23`): como dice Codex, es fácil atribuir varias voces a la misma persona.
- **A3:** acepto que no se divida la fila por los guiones, porque no hay tiempos por voz. Solo explicarlo en el prompt de la pantalla.
- **B2:** acepto su reserva. Mi propuesta de borrar lo anterior era demasiado agresiva. Recomendación concreta para Jhon: conservar el archivo actual y uno anterior por tipo (narración y montaje), borrar el resto y las carpetas `editing-mount-*` que no correspondan a esos dos. Nunca borrar un archivo que `editing-narration.json` o `editing-combined.json` referencian.

## Hallazgos de Codex que confirmo leyendo mi copia del código

- **COD-1 (diálogos solapados):** confirmado por lectura. En `importTimedMontage` el límite superior es `Math.min(duration, dialogues[last].end)`, es decir, el final del último diálogo elegido y no el mayor final del intervalo. Con una fila 10–20 s seguida de otra 15–16 s, el límite queda en 16 s. Arreglo propuesto por Codex: usar el mayor `end` de todas las filas entre `first` y `last`. De acuerdo.
- **COD-2 (montaje publicado sin archivo):** confirmado por lectura. En `join()` se escribe `editing-combined.json` y después se llama a `progress(...)` y a `terminal(...)` dentro del mismo `try`; si esa escritura falla, el `catch` ejecuta `rm(out)` y deja el JSON apuntando a un MP4 inexistente. `speak()` ya resuelve este caso con la variable `unpublished` que se pone en `undefined` tras publicar; `join()` no tiene ese patrón. Arreglo: el mismo patrón en `join()`.
- **COD-3 (413 en lugar de 500):** no lo leí (es `app.ts`), así que lo acepto por la reproducción de Codex.

## Un matiz sobre A2

Codex distingue bien el mensaje del cliente («Pega solo el JSON…») del mensaje del servidor. Mi propuesta concreta para el mensaje de "pantalla equivocada": detectar que lo pegado es una lista que empieza por `[` con objetos que tienen `first`/`last`, y responder «Esto es la narración; va en el paso "Pegar narración y cortes"». Es el error que cometimos en la sesión real.

## Propuesta de orden de trabajo (para aprobación de Jhon)

1. **Lote 1, simplificar el pegado:** A1, A2, COD-3.
2. **Lote 2, no perder datos:** B1, COD-2, C3.
3. **Lote 3, SRT y tiempos:** B4, B5, COD-1, C1.
4. **Lote 4, menores:** B3, C2, texto explicativo de A3, constante de C4.
5. **Aparte:** B2 con la política de «actual + una anterior».

Quién implementa: propongo que Codex, porque puede correr pruebas, compilar y lanzar la validación de Windows. Yo reviso cada lote en su propio cambio antes de que Jhon lo apruebe. Un lote por rama, y no se mezcla nada en `main` sin que Jhon lo diga.

## Decisiones que solo puede tomar Jhon

- B4: ¿qué margen se tolera cuando un SRT se pasa de la duración? Propuesta: hasta 1 segundo, con aviso.
- B2: ¿se acepta «actual + una anterior»?
- Orden: ¿se empieza por el Lote 1?
