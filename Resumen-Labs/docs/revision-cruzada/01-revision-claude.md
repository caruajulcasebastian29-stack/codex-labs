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

### Alcance y comprobaciones

Revisé la versión 0.11.6 del commit `cb2501ed`. Contrasté los cinco archivos de la revisión inicial con las pantallas, las rutas del motor, la exportación de cortes y sus pruebas. Las líneas de abajo corresponden a esa versión y las rutas parten de `Resumen-Labs/`.

Pasaron las 46 pruebas dirigidas de edición, análisis, subtítulos, cortes y guardado atómico, además de la compilación. En un proyecto desechable con FFmpeg reproduje B1 y el fallo de guardado de COD-2. También probé el importador SRT y envié al motor local un JSON sintético superior a 2 MB. Estas comprobaciones se hicieron en Linux con material de prueba. Esta ronda modifica únicamente este documento.

### A · Flujo de diálogos

- **A1 · CONFIRMADO.** `shared/src/script-editing.ts:21–27` exige el objeto con todos los diálogos. `server/src/script-editing.ts:76–86` compara revisión, número de filas e ID, tiempos y texto por posición. Con 852 líneas, la IA tiene que devolver las 852 aunque solo se quieran añadir nombres. Propongo aceptar también `{revision, speakers}` con IDs exactos. El motor conservaría su propia transcripción, comprobaría la revisión y rechazaría claves desconocidas. Para una importación parcial, los IDs omitidos conservarían el nombre que ya tengan o quedarían en `null` si aún no tienen uno. El formato completo mantendría sus controles actuales. Dejaría los rangos para una decisión aparte porque es fácil atribuir varias voces a la misma persona.
- **A2 · PARCIAL.** `server/src/app.ts:245–255` usa un mensaje genérico para cada esquema. `server/src/script-editing.ts:79–83` agrupa tres clases de discrepancia en un solo error. La interfaz sí admite un bloque completo entre tres acentos graves, con o sin la etiqueta `json` (`client/src/ScriptEditingWorkspace.tsx:14–16`), aunque el mensaje de error de la línea 80 da a entender que esas marcas siempre estorban. Propongo distinguir JSON inválido, respuesta pegada en la pantalla equivocada, campo ausente y revisión desactualizada. Si cambió una fila, indicar su posición, ID y campo afectado. Para diálogos largos basta mostrar el primer problema con un extracto breve.
- **A3 · CONFIRMADO.** `server/src/subtitle-import.ts:11–21` une las líneas de cada fragmento SRT y `shared/src/script-editing.ts:23–26` admite un nombre por fragmento. Reproduje la entrada «- Sí. / - No.» y quedó guardada como una sola fila. El usuario puede conservarla con `speaker: null` si contiene varias voces. Propongo explicarlo al copiar el prompt. Si luego se decide dividir filas, conservaría el intervalo compartido y pediría confirmar la separación, porque los guiones por sí solos no dan los tiempos de cada voz.

### B · Conservación y diagnóstico

- **B1 · CONFIRMADO.** `server/src/script-editing.ts:120–128` archiva el resultado anterior al importar un montaje por diálogo. La búsqueda visual carga el anterior en las líneas 161–162 y lo sustituye en las líneas 232, 245 o 251 sin ese respaldo. Reproduje el cambio desde un resultado por diálogo y confirmé que no apareció su archivo en `editing-match-history`. Esto afecta las coincidencias y el estado de revisión. Si ya había un plan de cortes, ese plan vive en otro archivo y se archiva cuando se reemplaza (`server/src/cuts.ts:39–44`). Propongo archivar el resultado antes de la primera escritura de una búsqueda que lo sustituya y verificarlo con una prueba.
- **B2 · CONFIRMADO.** La narración y el montaje usan nombres nuevos en `server/src/script-editing.ts:297,314`. La carpeta de trabajo del montaje depende de su revisión (línea 322). Las limpiezas de las líneas 298 y 335 actúan sobre salidas de la ejecución actual, y `server/src/script-mount.ts:104` limpia cada fragmento temporal. No encontré una limpieza de las generaciones anteriores de esta ruta. Existe una purga para otra caché de video en `server/src/render-cache.ts:14–15` y `server/src/montage.ts:187`. Propongo conservar el archivo publicado actualmente y los datos necesarios para retomar. La limpieza de archivos anteriores debería tener un límite explícito y excluir los archivos referenciados. El riesgo aquí es llenar el disco. Borrar automáticamente la narración anterior podría quitar una versión que Jhon quiera recuperar.
- **B3 · CONFIRMADO.** `server/src/script-editing.ts:35,44–54` convierte cualquier fallo al consultar la fuente en `stale` si existe un resultado. Esto incluye un análisis en curso o un fallo al leer la película. La pantalla muestra el aviso común en `client/src/ScriptEditingWorkspace.tsx:101`. Propongo distinguir «análisis en curso», «fuente inaccesible» y «cambió la revisión». Mantendría el bloqueo de exportación mientras la fuente no se pueda comprobar.
- **B4 · CONFIRMADO.** `server/src/subtitle-import.ts:16–17` rechaza la importación entera si algún final pasa la duración del video. Lo reproduje con un video de 2 s y un fragmento que terminaba a los 2,001 s. El rechazo mantiene el análisis anterior, como verifica `tests/analysis.test.ts:37–44`. Propongo un margen pequeño con aviso y recorte únicamente cuando el fragmento empieza dentro del video y el exceso es menor que el límite acordado. El rechazo completo seguiría para desfases importantes o entradas que comienzan fuera del video.
- **B5 · CONFIRMADO.** `server/src/subtitle-import.ts:19–21` solo quita las etiquetas simples `i`, `b` y `u`. Confirmé que `<font color=red>Hola</font>` llega completo al diálogo. Propongo quitar marcas de formato conocidas, incluidos `font` y los códigos de posición de subtítulos, con pruebas que comprueben que se conservan las palabras y signos normales. El cambio se aplicaría al importar y respetaría el texto ya guardado.

### C · Mejoras menores

- **C1 · CONFIRMADO.** `server/src/script-editing.ts:104–106` conoce los límites y el número de bloque, pero el mensaje omite el rango permitido. Propongo mostrar el intervalo de la película y la duración mínima de un fotograma. Si falla una marca de audio original, indicar qué extremo excede el rango.
- **C2 · CONFIRMADO.** `server/src/script-editing.ts:112–116` muestra como explicación el hablante de la primera fila del corte. En un intercambio de varias voces puede dar la impresión de que toda la escena corresponde a una sola persona. Propongo mostrar los nombres confirmados que intervienen o un texto neutral cuando haya varias voces o atribuciones pendientes.
- **C3 · CONFIRMADO.** `server/src/script-editing.ts:64` escribe el respaldo directamente y publica el guion actual con el guardado atómico de la línea 34. La interrupción durante el respaldo puede dejarlo incompleto. El mismo patrón aparece en `server/src/cuts.ts:39`. Propongo usar el guardado atómico existente para ambos historiales y comprobar que un fallo deje intacto el registro anterior.
- **C4 · REFUTADO como fallo actual.** La tasa fija existe en `server/src/script-mount.ts:7`, pero la ruta que genera su entrada también fija 30 fps (`server/src/cuts.ts:20,87–94`). El supuesto se cumple hoy. Como mejora de mantenimiento, compartiría la constante o comprobaría la tasa al abrir la entrada si se añade otra opción de exportación.

### D · Controles que conviene conservar

`server/src/atomic-files.ts:11–27` conserva el destino durante los reintentos de Windows y limita los reintentos a errores de acceso transitorios. `server/src/script-mount.ts:64–72` redondea finales absolutos para evitar que el desfase crezca por bloque. Los límites explícitos de audio original se validan en `server/src/script-editing.ts:100–109`. La comprobación cubre el intervalo elegido, con la excepción de los diálogos solapados descrita en COD-1.

### E · Respuestas a las cuatro preguntas

1. **Cobertura automática.** `tests/script-editing.test.ts:130–187` prueba que se conserva la identidad del diálogo, se rechaza un tiempo alterado y un ID inexistente, se monta con FFmpeg, se preserva el audio original donde se marcó y queda desactualizado el resultado tras corregir un diálogo. Las líneas 191–196 cubren la acotación de audio original con tiempo válido o ambiguo. `scripts/validate-script-editing-app.ts` ejercita la importación y el montaje en la aplicación instalada. Faltan pruebas separadas de revisión incorrecta, filas eliminadas o reordenadas, texto alterado, mensajes que distingan la pantalla equivocada y cualquier formato compacto que se apruebe.
2. **Limpieza de B2.** La ruta actual conserva los WAV publicados, los MP4 publicados y las carpetas `editing-mount-*` anteriores. El código limpia temporales y existe una purga para otra caché, según las referencias de B2.
3. **Mensajes del cliente.** Si falla la lectura del JSON pegado, personajes muestra «Pega solo el JSON de los diálogos, sin explicaciones ni marcas de código» y narración muestra «Pega solo la lista JSON de los bloques de narración» (`client/src/ScriptEditingWorkspace.tsx:77–87`). Si el JSON se lee pero su forma está mal, muestra el mensaje de la ruta del motor (`server/src/app.ts:245–255`). Cuando cambia la revisión, la cantidad de filas o cualquiera de sus datos protegidos, muestra el mismo mensaje «La transcripción cambió…» del servidor (`server/src/script-editing.ts:79–83`). Los IDs de corte inexistentes o invertidos y los tiempos fuera del intervalo sí indican el número de bloque (líneas 100–109).
4. **Tasa de corte.** `cuts.ts` exporta a 30 fps. El filtro de la línea 87 fija esa tasa aunque la película original tenga otra.

### Hallazgos propios

- **COD-1 · Un diálogo solapado puede quedar cortado aunque esté seleccionado.** `server/src/subtitle-import.ts:16–18` permite solapamientos y ordena por hora de inicio. `server/src/script-editing.ts:97–106` usa como final el del último diálogo seleccionado. Comprobé que el importador acepta una fila de 10 a 20 s seguida de otra de 15 a 16 s. Con ambas seleccionadas, el límite calculado es 16 s, y una marca válida para la primera fila a los 19 s se rechaza. Propongo calcular el mayor final de todas las filas del intervalo y añadir una prueba con dos voces solapadas.
- **COD-2 · Un fallo al guardar el progreso puede dejar un montaje publicado sin archivo.** En `server/src/script-editing.ts:332–335` se guarda la referencia al MP4, luego se escribe el progreso y, si esa escritura falla, se borra el MP4 ya referido. Lo reproduje simulando un fallo solo en la escritura del último progreso. El estado seguía ofreciendo un montaje cuyo archivo ya faltaba. Propongo distinguir la salida aún provisional de la ya publicada y probar que un error posterior de progreso conserve un montaje reproducible.
- **COD-3 · Un JSON demasiado grande se reporta como problema de disco o permisos.** `server/src/app.ts:55` limita el JSON a 2 MB y la línea 286 responde como error general cuando el tamaño excede el límite. Envié una petición sintética de más de 2 MB a la ruta de personajes y recibí HTTP 500 con «Revisa el almacenamiento y los permisos del motor». Propongo responder con el estado 413 y un mensaje que indique el tamaño permitido. Si se aprueba A1, el mensaje también puede señalar la opción de enviar solo los nombres. El límite debe seguir siendo explícito.

### Orden propuesto para la decisión de Jhon

Empezaría por A1, A2 y COD-3 para simplificar el ida y vuelta con la IA. Después protegería los resultados con B1 y COD-2. Revisaría B4, B5 y COD-1 juntos para que la importación y los cortes respeten los tiempos del video. B2 requiere decidir cuánto historial conservar antes de habilitar una limpieza. Las correcciones quedan pendientes de aprobación.
