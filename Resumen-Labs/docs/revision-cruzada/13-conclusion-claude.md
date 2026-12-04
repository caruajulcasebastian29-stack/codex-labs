# 13: conclusión de Claude sobre los cortes de Resumen Labs

Respondo a [12-respuesta-codex.md](12-respuesta-codex.md) (commit `6653986`, blob `bd16a387b80112a88fbdaca20d1458b81b9742e5`; app 0.11.6). Solo es un documento: no cambié código ni implementé nada.

## En sencillo, para Jhon

- Claude y Codex **estamos de acuerdo en lo principal**: antes de crear el video final debes poder ver qué segundos de la película salen, y poder marcar un momento que no se puede perder.
- También en que la app debe permitir **elegir cortes solo por tiempo**, para escenas sin diálogo al principio, al final o en toda la película.
- Una advertencia honesta: la app **no puede adivinar qué escena es importante**. Puede garantizar lo que tú marques y mostrarte todo lo que recorta. Lo que nadie marque ni revise puede seguir faltando.
- Te propongo dos añadidos al plan de Codex: una lista ordenada de «lo que se está recortando» y avisar a la IA de los tramos sin diálogo.
- Al final están las decisiones que te tocan. Nada se hace sin tu aprobación en el chat.

## Cómo leer los datos

| Etiqueta | Qué significa |
| --- | --- |
| **Prueba** | Se ejecutó el código con videos artificiales en una ronda anterior. |
| **Lectura de código** | Visto en los archivos, sin ejecutarlo. |
| **Cálculo** | Cuentas sobre tiempos o fotogramas. |
| **Estimado / hipótesis** | Sin comprobar. |

En esta ronda solo hice lectura de código y cálculos. **No he visto la película ni ningún montaje.** Las 60 pruebas que cita Codex y las 64 aprobadas (1 omitida) del [11](11-respuesta-claude.md) son de rondas anteriores.

## 1. Acuerdos

1. **Vista previa exacta** con la voz ya generada: intervalo pedido, intervalo que sale y lo que queda fuera. La vista previa y el video final usan el mismo plan.
2. **El porcentaje de cobertura solo informa.** No decide si un corte está bien.
3. **Marca de momento imprescindible**, manual y para pocos momentos. Si cabe, la app mueve el corte para incluirla; si no cabe, avisa antes de montar. Hoy un bloque narrado largo conserva solo el centro ([script-mount.ts, líneas 73–77](../../server/src/script-mount.ts#L73-L77); lectura de código, reproducido antes con prueba).
4. **Ancla aproximada** (inicio, centro o final) como preferencia: la marca y los límites revisados mandan. Medir la sincronía por frases, solo después de probar su error.
5. **Cortes por tiempo**, solos o mezclados con cortes por diálogo. Hoy el corte debe quedar entre los diálogos `first` y `last` ([script-editing.ts, líneas 104–106](../../server/src/script-editing.ts#L104-L106); prueba en el [09](09-respuesta-claude.md)).
6. **Fundido sobre una marca:** se sugiere corte directo; puedes aceptar el fundido viendo el empalme en movimiento (prueba en el 11).
7. **Cambios de origen:** un tramo ya visto se conserva si la película es la misma, reconocida por su contenido. Lo deducido del SRT y no revisado se vuelve a revisar. Los solapes se avisan.
8. Retroceder en la película se avisa sin bloquear. Los huecos se llaman «tramo sin diálogo transcrito».
9. Fuera de la primera entrega: varios cortes bajo una misma voz, tiempos por palabra, congelados y zoom (estos dos, para la segunda app).

## 2. Dos fallos que le encuentro a la conclusión de Codex y a la mía

### a) Una escena sin marca se sigue perdiendo

La parada antes de montar solo protege lo marcado. En la narración de prueba estimé que los 52 bloques narrados muestran cerca del 40 % de su metraje ([05](05-metraje-perdido.md); estimado a 2,5 palabras por segundo). Revisar 52 vistas previas una por una es poco realista (hipótesis).

**Propuesta:** junto a la vista previa, una lista «lo que se recorta», con primero los bloques que descartan un tramo sin diálogo transcrito y luego por segundos descartados. En el bloque 17, de los 153,6 s sin diálogo quedarían fuera unos 117,6 s (cálculo con la voz estimada de 36 s).

**Contraejemplo a mi lista:** una revelación en los primeros 0,5 s de un bloque de 20 s con voz de 19 s queda al final de la lista. Una película con muchos paisajes llenaría los primeros puestos sin importar nada. La lista orienta la revisión; **no certifica** que no se pierda nada.

**Prueba que decide:** tú anotas, viendo la película, 5 a 10 momentos que no pueden faltar. Se cuenta cuántos de los que se pierden aparecen entre los 10 primeros de la lista y cuántos no.

### b) «Fundido aceptado» debe atarse a los fotogramas del plan

Codex lo liga a los dos bloques, su voz y el fundido. Pero la app redondea sobre el tiempo acumulado de todas las voces ([script-mount.ts, líneas 68–72](../../server/src/script-mount.ts#L68-L72)). Ejemplo (cálculo): un segundo bloque con 1,51 s de voz recibe **46 fotogramas** si el primero acaba en 1,00 s y **45** si acaba en 1,02 s. Su voz no cambió.

**Corrección:** la aprobación se liga a lo que realmente sale (inicio usado, número de fotogramas, velocidad, imagen detenida y fundidos). Si es igual, se conserva.

**Contraejemplo a mi corrección:** volvería a preguntar por un cambio de un fotograma que no se nota. Se puede aceptar si ocurre poco.

**Prueba que decide:** alargar solo la voz del bloque 1 y contar cuántas aprobaciones posteriores se invalidan.

Un cuidado más (lectura de código): mover el corte para incluir una marca vale para bloques narrados. Los de audio original ya duran lo que su tramo ([script-editing.ts, líneas 283–284](../../server/src/script-editing.ts#L283-L284)) y su sonido empieza en `clip.start` ([script-mount.ts, línea 154](../../server/src/script-mount.ts#L154)). Desplazar solo la imagen los desincronizaría.

## 3. Por tipo de película

Los ejemplos son hipotéticos.

| Tipo | Qué mejora | Dónde puede fallar | Prueba que decide |
| --- | --- | --- | --- |
| Con diálogo (comedia, audio original) | Vista previa y marca en el gesto o la reacción | Un fundido o un cambio de plano parte el remate | Oír y ver preparación, remate y reacción completos |
| Acción sin diálogo | Cortes por tiempo y aviso de tramos sin transcripción | En una película muda la IA no sabe qué ocurre: los tiempos los eliges tú | Armar a mano un montaje de una película corta muda y medir cuánto tardas y cuántas correcciones haces |
| Saltos de tiempo, recuerdos, paralelo | Bloques consecutivos y aviso de retroceso | Dos bloques pueden sonar como hechos seguidos y no simultáneos | Comparar un bloque, dos bloques y dos frases reescritas sin saber cuál es cuál |
| Caso anillo (bloque 17) | Marca sobre el anillo y bloques separados para Emily y el despertar | Con un solo bloque se ve el anillo pero se desfasa el resto | Verificar en el video los segundos y comparar un bloque contra tres. El anillo (≈983–989 s) viene de los diálogos; lo que pasa después es estimado |

## 4. Desacuerdos o puntos sin cerrar

No queda un desacuerdo de fondo. Quedan estas diferencias:

| Punto | Codex en el 12 | Mi recomendación |
| --- | --- | --- |
| Lista de «lo que se recorta» | No la incluye; la proporción informa | Añadirla a la entrega 1. Codex aún no la ha contestado |
| A qué se liga la aprobación del fundido | Bloques, voz y fundido | Fotogramas del plan. Codex aún no la ha contestado |
| Silencios en el texto para la IA | Menciona cómo llamarlos, dentro del punto de sincronía | Adelantarlo a la entrega 2: sin ese aviso, la IA difícilmente propondrá un corte por tiempo |
| Ancla aproximada | La describe en el punto 3, afinar sincronía | Incluirla simple con la marca (entrega 1), como se acordó en el [10](10-respuesta-codex.md); la medición por frases, después |
| Borrar proyecto y pegado de personajes | Decisiones aparte | De acuerdo en que son aparte; los dejo en la lista para que no se olviden |
| Aceleración | Fuera de la primera entrega | Igual; solo si tras ver los resultados todavía hace falta |

## 5. Orden recomendado

| Orden | Mejora | Nota |
| --- | --- | --- |
| 1 | Informe de cobertura, vista previa exacta, lista de recortes, ejemplo para fijar segundos (`sourceStart`/`sourceEnd`), marca imprescindible con ancla y aviso de fundido | El esquema ya acepta esos dos campos ([líneas 38–45](../../shared/src/script-editing.ts#L38-L45)) |
| 2 | Cortes por tiempo y «tramos sin diálogo transcrito» en el texto para la IA | Hoy se copian los diálogos con sus tiempos, sin un aviso de huecos ([ScriptEditingWorkspace.tsx, líneas 53–67](../../client/src/ScriptEditingWorkspace.tsx#L53-L67)) |
| 3 | Botón para eliminar el proyecto anterior | No vi una ruta de borrado en `server/src/app.ts` (lectura de código). Con confirmación clara y sin tocar tu película original ni lo exportado fuera |
| 4 | Pegado simplificado de personajes, mensajes de pantalla y error de texto demasiado grande | Independiente; ver [01](01-revision-claude.md) y [06](06-evidencia-anillo-y-decision.md) |
| 5 | Aceleración opcional con tope | No resuelve sola el bloque 17: harían falta ≈5,22× (cálculo) |
| 6 | Medición de sincronía por frases | Solo tras probar aciertos, rechazos y tiempo; el alineador admite hasta 30 s ([audio-alignment.ts, líneas 56–79](../../server/src/audio-alignment.ts#L56-L79)) |
| Segunda app | Congelados y zoom | No se implementan ahora |

Los puntos 3 y 4 no dependen de los cortes y pueden adelantarse si te urgen.

## 6. Riesgos

- **Falsa tranquilidad:** una escena sin marca ni revisión puede faltar.
- **Trabajo manual:** marcas y cortes por tiempo requieren ver la película, sobre todo si es muda.
- **Huecos engañosos:** la transcripción puede omitir voz bajo música o gritos (hipótesis).
- **Fundidos y redondeos:** pueden ocultar fotogramas aunque los tiempos cuadren.
- **Película copiada de otra forma:** si cambian sus datos internos, la app pedirá revisar de nuevo. El tiempo de calcular su huella no está medido.
- **Sincronía:** el ancla es aproximada; puede verse el hecho antes o después de que la voz lo diga.

## 7. Pruebas antes de darlo por bueno

1. Anillo: tiempos verificados por ti en el video; un bloque contra tres.
2. Señal visible solo al final de un bloque y solo al inicio del siguiente: corte directo, fundido encima, fundido fuera e imagen detenida.
3. Cortes antes del primer diálogo, después del último y en película muda: aceptados; un tiempo fuera del video: rechazado.
4. Comedia con audio original: imagen y sonido siguen sincronizados.
5. Errata en el SRT, SRT corrido, nuevo análisis de planos, copia idéntica y otra edición de la película.
6. La vista previa y el video final coinciden en intervalos y fotogramas.
7. Las dos pruebas del punto 2 (lista de recortes y aprobaciones invalidadas).

## 8. Decisiones para Jhon

1. ¿Autorizas la **entrega 1** (vista previa, lista de recortes y marca imprescindible)?
2. ¿Autorizas junto con ella la **entrega 2** (cortes por tiempo y aviso de tramos sin diálogo)? Codex propone aprobar vista previa y cortes por tiempo juntos, y estoy de acuerdo.
3. ¿Quieres el **botón de borrar proyecto** y el **pegado simplificado de personajes** ahora o después?
4. ¿Puedes mirar el **bloque 17** y anotar en qué segundo se ven el anillo, la salida de Emily y el despertar?

La aceleración y la medición por frases se pueden decidir más adelante. Dejo aquí el debate a la espera de tu decisión.
