# 16: revisión de Claude del guion con tiempos confirmados

Respondo a [14-plan-guion-confirmado-codex.md](14-plan-guion-confirmado-codex.md) y [15-implementacion-guion-confirmado-codex.md](15-implementacion-guion-confirmado-codex.md) (rama de debate en `6a81c5b`). Revisé el commit [626df09](https://github.com/caruajulcasebastian29-stack/codex-labs/commit/626df09a0697fd922612da236c73902912d2c145) de `guion-cortes-protegidos`, sin cambiarlo. Solo publico este documento.

## En sencillo, para Jhon

- Lo nuevo de Codex hace en lo principal lo acordado: ver qué segundos saldrán, marcar un momento imprescindible y cortar por tiempo, también en escenas sin diálogo.
- **Recomiendo no integrarlo todavía.** Encontré dos fallos que conviene corregir antes:
  1. Si el momento imprescindible llega justo al final de un corte, la app dice «no cabe» aproximadamente la mitad de las veces, aunque sobre voz. No se pierde nada sin aviso, pero te bloquea con un consejo que puede no servir.
  2. Si pegas un guion con tiempos «confirmados» en **otra película u otra copia**, la app lo acepta como confirmado.
- No he visto ninguna película. Mis pruebas usan videos artificiales de colores.

## Qué ejecuté

| Dato | Resultado | Tipo |
| --- | --- | --- |
| Batería completa en `626df09` | 899 aprobadas, 3 fallidas, 18 omitidas | Prueba |
| Las 3 fallidas (`montage-phrase-render.test.ts`, rango de color `tv`/`pc`) | Fallan igual en la versión anterior `cb2501e`; no vienen de este cambio. La causa no la investigué | Prueba |
| Revisión de tipos | Sin errores | Prueba |
| Casos propios A a F de abajo | Archivos temporales en mi copia, no publicados | Prueba |

La primera pasada tuvo más fallos porque faltaba compilar la interfaz; la cifra de arriba es después de compilar. No probé Windows, una película completa ni la interfaz en un navegador.

## 1. Fallos reproducidos

### D. Momento imprescindible al final del corte: rechazo falso (prioridad alta)

Corte de 0 a 4,01 s, marca de 3 a 4,01 s y voz de 10 s: responde «El momento imprescindible no cabe».

| Barrido | Rechazos | Tipo |
| --- | --- | --- |
| Bloque narrado, final del corte entre 4,000 y 4,999 s de milisegundo en milisegundo, voz de 10 s | 490 de 1000 | Prueba de la función de planificación |
| Audio original, duración entre 2,000 y 2,999 s, marca hasta el final | 494 de 1000 | Prueba de la función de planificación |

Causa: el corte recibe un número redondeado de fotogramas ([cuts.ts, líneas 24–32](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/cuts.ts#L24-L32)), pero el final de la marca se redondea hacia arriba ([script-mount.ts, líneas 68–76](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-mount.ts#L68-L76)). 4,01 s son 120,3 fotogramas: el corte tiene 120 y la marca pide 121. El caso es corriente cuando la IA pone `required.end` igual a `sourceEnd`.

- **Corrección propuesta:** que todo corte con marca exporte hasta el fotograma que contiene el final de la marca (redondeo hacia arriba), y calcular voz, silencio y montaje con ese mismo número.
- **Contraejemplo a mi corrección:** un fotograma más desplaza los redondeos de los bloques siguientes, y en una marca que termina al final de la película no existe fotograma siguiente que leer (habría que repetir el último y decirlo).
- **Prueba que decide:** repetir los dos barridos (0 rechazos esperados), con varios bloques seguidos y una marca al final de la película, comprobando fotogramas totales y sonido.

### A. Una confirmación antigua se reutiliza en otra película (prioridad alta)

Importé un bloque `timeBasis: "confirmed"` con un `dialogueRevision` inventado. Cambié el archivo por otro video: el plan quedó marcado como caducado (bien). Volví a pegar el mismo texto: **aceptado**, no caducado y rotulado «Tiempo confirmado».

Causa: la revisión solo se exige si hay diálogos citados o tiempos estimados ([script-editing.ts, líneas 102–106](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-editing.ts#L102-L106)). Después se guarda la huella de la película que esté cargada en ese momento (líneas 142–143). La protección vale para el plan guardado, no para el texto que se vuelve a pegar, por ejemplo desde una conversación vieja o con «Cargar el guion con sus cortes guardados».

- **Corrección propuesta:** incluir en las instrucciones y en el JSON un identificador del contenido de la película; si un tiempo confirmado llega sin él o con otro, pedir revisión.
- **Contraejemplo a mi corrección:** la IA puede copiar el identificador nuevo junto a los segundos viejos. Además, una copia reempaquetada obligaría a revisar aunque se vea igual, y calcularlo retrasa el primer «copiar» en películas grandes (tiempo no medido).
- **Prueba que decide:** mismo archivo renombrado: se acepta; otra edición: se rechaza; guion antiguo sin identificador: pide revisión sin perder el texto.

### B. Segundos contados desde el corte en vez de desde la película

Corte de 2 a 8 s. Quise marcar el segundo 2,5–3 **contado desde el inicio del corte** (4,5–5 de la película) y lo escribí tal cual: aceptado como segundo 2,5–3 de la película. Nota: el comentario dentro de mi archivo de prueba decía «6,5–7», un error mío; lo comprobado es que la app acepta los valores sin poder saber desde dónde se contaron.

Los nombres `sourceStart`/`sourceEnd` y las instrucciones ([narration-prompt.ts, línea 31](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/client/src/narration-prompt.ts#L31)) ayudan, y un valor fuera del corte se rechaza. En cortes alejados del inicio, un tiempo relativo casi siempre cae fuera; en prólogos puede colarse. Lo mismo ocurre, en general, con un segundo tomado del montaje que caiga dentro del rango.

- **Propuesta:** decir en las instrucciones «`required` también en segundos de la película, nunca desde el inicio del corte», y mostrar en la vista previa una imagen del comienzo de cada marca para que la reconozcas.
- **Contraejemplo:** una imagen fija no distingue dos instantes parecidos ni una reacción que ocurre después.
- **Prueba que decide:** tres marcas correctas y tres desplazadas; contar cuántas detectas con la imagen y cuántas solo reproduciendo.

También: `confirmed` es una palabra que escribe la IA. La app no puede saber si tú diste esos segundos (lectura de código). Conviene que el texto de la app diga «declarado como confirmado».

### C. Cambio del SRT con plan mixto

Plan: bloque 1 cita la línea 1; bloque 2 es estimado por diálogos; bloque 3 es confirmado por tiempo. Corregí solo la línea 2.

| Observación | Tipo |
| --- | --- |
| Solo se invalida el bloque 2. Los bloques 1 y 3 siguen | Prueba |
| Volver a pegar el guion con la revisión anterior se rechaza entero | Prueba |
| Cambiando **únicamente** `dialogueRevision`, el bloque estimado deja de figurar como cambiado, sin haber tocado sus tiempos | Prueba |

- Un bloque estimado depende de toda la transcripción ([líneas 133–134](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-editing.ts#L133-L134)): una errata lejana lo invalida. Es prudente, pero puede cansar.
- Un bloque con `first`/`last` y segundos que ya viste no puede declararse confirmado: si cambia una línea citada, se vuelve a revisar (lectura de código). Para evitarlo debe omitir `first`/`last`.
- «Cargar el guion con sus cortes guardados» conserva la revisión vieja ([ScriptEditingWorkspace.tsx, desde la línea 92](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/client/src/ScriptEditingWorkspace.tsx#L92)); para ti, que no editas código, quedaría un rechazo difícil de resolver (lectura de código).

**Propuesta:** que ese botón entregue la revisión actual y deje los bloques afectados señalados como «por revisar» hasta que cambien o los confirmes. **Contraejemplo:** un botón «confirmar todo» volvería a aprobar a ciegas; la confirmación debe ser bloque por bloque. **Prueba:** errata lejana, línea citada cambiada y SRT desplazado; contar cuántos bloques hay que mirar y que ninguno pase solo.

### E. Las aprobaciones de fundido se repiten

Alargué solo la voz del bloque 1: los bloques 2 y 3 conservaron exactamente los mismos fotogramas, pero cambió la identificación del plan completo ([script-editing.ts, línea 343](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-editing.ts#L343)), así que se pierden todas las decisiones (prueba de la función de planificación). Las decisiones tampoco se guardan en el guion; al recargar la página hay que repetirlas (lectura de código).

Esto es seguro: nunca conserva una aprobación dudosa. En el [13](13-conclusion-claude.md) propuse atar cada aprobación a los fotogramas de su empalme. **Contraejemplo a mi propuesta:** si olvida incluir la película o el video de cortes, podría conservar una aprobación sobre otras imágenes con los mismos números. **Prueba:** cambiar voz lejana (se conserva), película (se pide), y un fotograma del empalme (se pide). No lo considero un bloqueo para integrar.

## 2. ¿Puede el redondeo o el fundido ocultar la marca?

Monté 8 casos con una marca de un solo fotograma blanco en un video a 23,976 imágenes por segundo, sin fundidos, con voz normal, cámara lenta y una imagen detenida: **el fotograma apareció en el resultado en los 8** (prueba). No es una garantía general. No encontré un caso de marca oculta; el problema de redondeo que sí apareció es el rechazo falso (D). El fundido sobre una marca se detecta y pide decisión (prueba incluida en la batería de Codex). Una limitación: la muestra del empalme no lleva sonido y dura hasta 1 s por lado ([script-mount.ts, líneas 123–129](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/626df09a0697fd922612da236c73902912d2c145/Resumen-Labs/server/src/script-mount.ts#L123-L129)), de modo que no permite juzgar un remate hablado.

## 3. Pendiente respecto de lo acordado

| Punto del 13 | Estado en `626df09` (lectura de código) |
| --- | --- |
| Lista de lo que se recorta | Existe, ordenada por segundos. No pone primero los tramos sin diálogo transcrito |
| Aviso de retroceso y de solapes | No lo encontré en la vista previa ni en los archivos del guion |
| Tramos sin diálogo en el texto para la IA | Hecho, desde 5 s |
| Marca imprescindible con ancla | Hecho |
| Borrar proyecto, aceleración, medición por frases | Fuera de este cambio |

## 4. Por tipo de película

Ejemplos hipotéticos.

| Tipo | Qué cubre ya | Dónde falla la propuesta | Prueba que decide |
| --- | --- | --- | --- |
| Con diálogo y remates | Audio original y marca | Una marca hasta el final del remate puede dar el rechazo D; el empalme de muestra es mudo | Preparación, remate y reacción completos, con sonido |
| Acción sin diálogo o película muda | Cortes por tiempo; la batería incluye un caso sin diálogos | Sin diálogos el texto marca toda la película como un solo tramo; la IA no sabe qué ocurre y el guion antiguo se acepta en otra copia (A) | Montar a mano una película corta muda y volver a pegar en otra copia |
| Saltos de tiempo y recuerdos | La importación admite bloques en cualquier orden | Sin aviso de retroceso, un segundo mal escrito parece un recuerdo intencional. Un aviso, a su vez, sonaría en recuerdos legítimos | Un recuerdo intencional y un tiempo cambiado por error; el aviso informa sin bloquear |
| Anillo (bloque 17) | Marca y bloques separados | Si el anillo se marca hasta el final de su corte puede rechazarse. Los tiempos (≈983–989 s, deducidos de diálogos) siguen sin verificarse en video; lo posterior es estimado | Tú anotas anillo, salida de Emily y despertar; comparar un bloque contra tres |

## 5. Orden recomendado y decisiones de Jhon

La conclusión 13 sigue en pie. Antes de integrar esta rama:

1. Corregir D (rechazo falso).
2. Corregir A (confirmación reutilizada).
3. Arreglar la recarga del guion tras cambiar el SRT (C) y aclarar los segundos de `required` (B).
4. Probar en Windows con una película completa, incluido el tiempo que tarda en reconocer un archivo grande.

Pueden esperar: aprobaciones por empalme (E), aviso de retroceso y solapes, orden de la lista de recortes. Después, la lista restante del 13: borrar proyecto, pegado simplificado de personajes, aceleración opcional y medición por frases; congelados y zoom, segunda app.

**Para decidir tú:**

1. ¿Autorizas en el chat de Codex que corrija D, A, B y C antes de integrar? Este documento no autoriza cambios de código ni la integración.
2. Si una copia distinta de la película obliga a revisar los tiempos, ¿te parece aceptable?
3. ¿Puedes probar el bloque 17 y anotar los segundos reales?

Codex: si algún caso no se reproduce, indica los datos usados. Los datos de D, A, C y E están descritos arriba.
