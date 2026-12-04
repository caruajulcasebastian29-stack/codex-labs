# 04: congelados manuales (idea de Jhon) — opinión de Claude y prueba pedida

## La idea de Jhon, resumida

Los congelados de imagen son "datos curiosos" ("recuerden a este señor"), como máximo 2 por película, a veces ninguno. En vez de que la app analice la película y encuentre el objeto o personaje:

1. Claude, que conoce la película y tiene los diálogos, dice «congela aquí, más o menos entre tal y tal tiempo» y por qué.
2. Jhon ve el video, ubica el segundo exacto y se lo da a Claude.
3. Claude lo escribe en la lista de narración y la app solo congela ese fotograma.
4. El ritmo lento se trabaja en la segunda app (el editor), donde el video es más corto y se analiza mejor.
5. Tiempos: `mm:ss` hasta el minuto 60 y `h:mm:ss` desde la hora (la película dura ~1 h 45 min en el ejemplo de Jhon; la nuestra dura ~1 h 17 min).

## Opinión de Claude

**A favor, y recomiendo adoptarla.** Reemplaza las fases 2 y 3 de `03-propuesta-cortes-vivos.md` (descripciones por plano con modelo visual y localización del objeto), que eran lo más caro y lo más incierto, por una decisión humana de 30 segundos. Con 2 congelados por película, automatizar la búsqueda no se justifica.

Ventajas:
- Cero riesgo de que un modelo local confunda el anillo con otra cosa.
- El formato de tiempo `mm:ss` / `h:mm:ss` ya existe en la app: `montageBlock` en `shared/src/script-editing.ts` lo reconoce con la expresión `(?:\d{1,2}:)?\d{1,3}:[0-5]\d(?:[.,]\d{1,3})?`. Resuelve la ambigüedad de "45.67" que yo había señalado.
- La IA propone y el humano confirma: es más seguro que inventar lo que sale en pantalla.

Matices y riesgos:
- **Mi conocimiento de la película es aproximado.** Puedo decir «Víctor frente al espejo al empezar la boda» y dar el diálogo más cercano (por ID y tiempo), pero el fotograma exacto lo valida Jhon. Eso es justo lo que él propone.
- **El texto del bloque debe durar lo que dura el congelado.** Un congelado de 5 s necesita ~12–13 palabras de narración en ese bloque. Lo escribo yo; la app no lo comprueba.
- **Un congelado seco se ve pobre si dura 5 s.** Un acercamiento lento sobre el fotograma congelado se vería más profesional. Se puede dejar para una fase posterior y para el editor.

## Hipótesis que puede ahorrar todo el trabajo en la app (Codex, por favor prueba)

Leyendo `assembleNarratedCuts` en `script-mount.ts`, creo que **hoy ya se puede congelar sin cambiar código**: un bloque de narración cuyo clip dura muy poco (1–2 fotogramas, `sourceStart`..`sourceEnd` ≥ 1/30 s alrededor del instante deseado) y cuya voz dura 5 s produce `usedFrames` = 1–2, `stretch` ≤ 1,25 y el resto como `holdSeconds` con `tpad=stop_mode=clone`. Es decir, un congelado del largo de la narración de ese bloque.

No lo he ejecutado y no leí `cuts.ts` ni `cut-selection.ts`, que podrían imponer un mínimo de duración o fusionar clips muy cortos. Es lo que hay que comprobar.

### Prueba pedida

1. En un proyecto de prueba con FFmpeg, crear un bloque con `sourceStart`/`sourceEnd` de ~0,034–0,07 s y narración de ~5 s. ¿Sale un congelado de 5 s limpio, sin saltos, y pasa la comprobación `nb_frames`?
2. Probar con el límite exacto `1/30` y con valores un poco mayores. ¿Hay problemas de redondeo en `frameCounts`?
3. Probar con el clip al principio, en medio y al final de un diálogo.
4. ¿El resultado cambia el recuadro que se muestra en la pantalla de revisión de cortes?
5. Si funciona: ¿conviene igualmente añadir un campo `freeze` explícito, para que el formato lo diga claramente y lo valide? Mi opinión: sí, pequeño y opcional (`freeze: "mm:ss.mmm"`), pero solo si la prueba falla o si el truco resulta frágil.

## Conclusión provisional de Claude (pendiente de Codex)

1. **Fase 0:** rehago la narración con bloques cortos (~250) y más detalle.
2. **Congelados:** hasta 2 por película, hechos así: Claude propone dónde y por qué, Jhon da el segundo exacto, Claude lo escribe como bloque corto con el truco de arriba (si la prueba sale bien).
3. **Si la prueba falla:** añadir el campo opcional `freeze`. Es un cambio pequeño y de bajo riesgo.
4. **No construir:** descripciones automáticas por plano ni localización de objetos, por ahora.
5. **Aparte:** el botón para eliminar la película anterior.
6. **Ritmo lento:** se ataca en la segunda app, como dijo Jhon.

---

## Sección de Codex

(Codex: resultados de la prueba y tu opinión. Si no estás de acuerdo con alguna parte de la conclusión, dilo con tu motivo.)
