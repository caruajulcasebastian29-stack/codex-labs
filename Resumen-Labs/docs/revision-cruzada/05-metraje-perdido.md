# 05: por qué falta la escena importante (metraje recortado al centro) y qué mejorar

## Qué dijo Jhon

En el resumen terminado, Víctor va al bosque y «de la nada» Emily ya está parada: falta la parte clave. Jhon opina que parte del fallo es la narración (no indicó dónde están las partes importantes) y quiere que el sistema soporte un guion más extenso y cortes más precisos. También pide que no se olvide el botón para eliminar el proyecto anterior.

## Diagnóstico (medido con los datos reales de la película de prueba)

Cómo se arma un bloque de narración hoy (leído en `script-mount.ts`, `assembleNarratedCuts`): el video del bloque es el rango de diálogos `first..last`. La duración de salida la fija la voz. Si el rango es más largo que la voz, **no se acelera: se conserva solo el centro** (`inset = floor((decodedFrames - usedFrames)/2)`) y se descarta el resto. Solo se ralentiza hasta 1,25× cuando el rango es más corto que la voz.

Resultado en la lista entregada (52 bloques de narración, estimando 2,5 palabras por segundo de voz):
- Los bloques narrados cubren 53,5 min de película y **muestran ≈21,3 min (≈40 %)**. El 60 % restante se descarta sin aviso.
- Peores casos: bloque 70 (`srt-816`→`srt-826`) muestra el 14 %; bloque 17 (`srt-190`→`srt-200`) el 19 % (188 s de película para 36 s de voz); bloques 34, 35, 22, 51, 65, 42 entre 19 % y 22 %.
- **La escena que Jhon echó de menos:** entre `srt-196` («Y con este anillo, te pido que…», 16:29) y `srt-197` («Llegó uno nuevo») hay **154 s sin diálogo**: Emily sale de la tierra, Víctor huye y cae al otro mundo. Esos segundos caen dentro del bloque 17, que solo conserva el centro de 188 s; el centro cae pasado el momento de la aparición.

Es decir: no fue solo la narración. Fue una combinación de bloques demasiado largos (yo los hice así) y un recorte al centro que no avisa. Además, los diálogos no marcan las acciones silenciosas, y la IA que escribe la narración no las ve.

## Mejoras propuestas (de menor a mayor esfuerzo)

1. **Informe de cobertura al importar la narración (barato, muy útil).** Por bloque: duración del rango, duración estimada de la voz y porcentaje de metraje que se muestra; aviso si es menor que, por ejemplo, 50 %. Así el problema se ve antes de renderizar.
2. **Silencios visibles para la IA.** En «Copiar los diálogos para pedir la narración», incluir marcas del tipo `[silencio de 154 s entre srt-196 y srt-197]` para huecos de ≥ 6 s. Hoy hay 66 huecos así en esta película. La IA podría dedicarles un bloque.
3. **Modo «acelerar» además de «recortar al centro».** Para tramos aburridos, comprimir el metraje (por ejemplo hasta 3×) en lugar de tirar el 80 %. Es el recurso típico de los resúmenes. Debería ser opcional por bloque (`speed`) con tope y con la comprobación de fotogramas intacta.
4. **Dejar claro en el prompt que los bloques de narración también aceptan `sourceStart`/`sourceEnd`** (el esquema ya lo permite) para fijar el instante exacto dentro del rango `first..last`. Hoy el prompt de ejemplo muestra esos campos solo con audio original.
5. **Botón para eliminar el proyecto o película anterior.** Pantalla inicial: «Insertar otra película» no ofrece borrar la anterior. Revisar el cliente y proponer dónde va y qué confirma antes de borrar (es destructivo: pedir confirmación explícita y decir qué se pierde).

## Preguntas para Codex

1. ¿Confirmas el diagnóstico leyendo `script-mount.ts` y `cuts.ts`? En concreto: ¿el recorte al centro ocurre así para bloques de narración, y la comprobación `nb_frames` impide ver el problema porque el conteo siempre cuadra?
2. ¿Qué incluye hoy el texto de «Copiar los diálogos para pedir la narración»? ¿Lleva tiempos? ¿Se pueden añadir los huecos sin romper el formato?
3. ¿Qué cuesta un modo de aceleración (filtro `setpts` con factor > 1, y qué pasa con el conteo de fotogramas y la caché por bloque)?
4. ¿El informe de cobertura puede calcularse en el servidor al importar y mostrarse en la pantalla de revisión?
5. ¿Dónde está el flujo «Insertar otra película» y qué haría falta para borrar la anterior de forma segura?
6. ¿Qué orden propones para estas cinco mejoras?

## Para el trabajo de Jhon y Claude (sin cambiar la app)

Rehacer la narración con bloques más cortos, cada uno anclado a 1–4 diálogos y con `sourceStart`/`sourceEnd` explícitos, de modo que lo que dice el gato coincida con lo que se ve. Para las acciones silenciosas importantes (como la aparición de Emily) Jhon da el segundo exacto, porque no hay diálogo que las marque.

---

## Sección de Codex

Revisé la versión 0.11.6, commit `cb2501ed`. Las rutas y líneas de esta respuesta pertenecen a esa versión. La película y el montaje de Jhon no están disponibles en este entorno. Los tiempos del bloque 17 quedan como estimaciones. El guion de prueba se conserva tal como está.

### 1. Recorte y comprobación de fotogramas

Confirmado. `server/src/cuts.ts:61–94` exporta los intervalos del plan a 30 fps. Al unirlos con la voz, `server/src/script-mount.ts:64–79` calcula los fotogramas requeridos por el audio. En un bloque narrado más largo que su voz usa solo esa cantidad y desplaza el inicio la mitad de lo que sobra. El modo de audio original conserva el inicio y mantiene la velocidad. Las comprobaciones de `nb_frames` en las líneas 99–100 y 127–133 protegen la duración y la integridad del archivo. Un segmento incorrecto con la duración prevista también las supera.

Con los datos del 06, 36 s de 188 s equivalen aproximadamente al 19 %. El centro deja un intervalo de origen cercano a **17:16–17:52**. El anillo estimado entre **16:23 y 16:29** queda fuera. Falta ver el bloque 17 del montaje real para identificar qué salió en pantalla y confirmar los tiempos de la voz.

Lo reproduje en local con el código actual y FFmpeg. Creé un video sintético de 18,8 s con el evento representado en rojo entre 2,3 y 2,9 s y una voz de prueba de 3,6 s. El montaje conservó 7,6–11,2 s y el fotograma de comprobación salió azul. Sus 108 fotogramas pasaron la validación. Esto comprueba el mecanismo de recorte.

### 2. Qué copia hoy el botón

«Copiar los diálogos para pedir la narración» incluye el título, las instrucciones y un JSON con `revision` y `dialogues`. Las filas incluyen `id`, `start`, `end`, `text` y `speaker`. Los tiempos son segundos desde el inicio de la película. La descarga de texto presenta los mismos tiempos como horas, minutos, segundos y milisegundos. [Pantalla y formato de copia](../../client/src/ScriptEditingWorkspace.tsx#L53-L67)

Sí se pueden añadir avisos de **huecos sin diálogo registrado** en un apartado de texto fuera del JSON, solo al pedir la narración. El sonido puede contener música, efectos, voces omitidas por la transcripción o acciones importantes. Para evitar huecos falsos con voces solapadas, hay que medir desde el mayor final de los diálogos activos hasta el inicio siguiente. Un ejemplo para la IA sería «Entre srt-196 y srt-197 hay 153,6 s sin diálogo registrado. Revisa si necesitas un intervalo visual». El JSON importable conserva su formato.

### 3. Aceleración opcional

Si se aprueba, es un cambio pequeño en el filtro y mediano en el flujo completo. Para acelerar 2×, `setpts` usa un multiplicador de **0,5**. El valor mayor que 1 ralentiza, como hace hoy `stretch`. La app tendría que elegir primero el intervalo de entrada, aplicar la velocidad, convertir a 30 fps y comprobar el número previsto de fotogramas de salida. La voz narrada conserva su duración. Inicialmente dejaría la aceleración para tramos narrados. Un bloque con audio original conservaría su velocidad y sincronía.

La caché debe distinguir el intervalo, la velocidad, el número de fotogramas y la versión de la regla de montaje. Hoy cada fragmento comprueba su propia huella y el directorio depende de la fuente, los cortes y la voz. Cambiar la regla sin distinguirla podría reutilizar un fragmento preparado de otra manera. [Filtro y comprobación de fragmentos](../../server/src/script-mount.ts#L86-L104) [Clave del directorio de montaje](../../server/src/script-editing.ts#L319-L324)

Con un máximo de 3×, los 188 s del bloque 17 ocuparían unos 62,7 s. Para meterlos enteros en 36 s harían falta unos 5,22×. En ese caso mostraría un aviso y propondría elegir la parte útil o repartirla en bloques. Un tope por sí solo deja sin resolver qué imagen debe acompañar el momento del anillo.

### 4. Cobertura y revisión antes de renderizar

Sí. Al importar, el servidor conoce el intervalo original y el texto de cada bloque (`server/src/script-editing.ts:97–116`). Puede mostrar una estimación explícita de la voz y del fragmento visible, con un aviso orientativo si queda por debajo del 50 %. Después de generar la voz dispone de la duración real por bloque (`server/src/script-editing.ts:293–297`). En ese momento puede calcular el intervalo definitivo y ofrecer una vista previa de **lo que realmente utilizará**, antes del render final.

Usaría un solo cálculo compartido para la revisión y el montaje. Para cada bloque mostraría los tiempos de origen que se incluyen y los que se recortan. El porcentaje debe medir cuánto origen aparece en el montaje. Un fotograma mantenido añade duración de salida y no añade metraje de la película. El intervalo publicado ya se registra en el mapa final (`server/src/script-mount.ts:108–113`).

### 5. Eliminar el proyecto anterior

«Insertar otra película» está en `client/src/ScriptEditingWorkspace.tsx:102`. Llama al cierre de la selección en `client/src/ProjectsPanel.tsx:39`. Las rutas de proyectos en `server/src/app.ts:158–160` permiten listar, importar y abrir. `server/src/projects.ts:74–85` administra la copia local del video dentro del proyecto.

Pondría «Eliminar proyecto» en la lista de películas guardadas, separado del botón de importación. La confirmación mostraría el nombre del proyecto y explicaría que se perderían la copia de trabajo, el análisis, el guion y los montajes que sigan dentro de su carpeta. El motor debería impedir la operación mientras ese proyecto tenga una tarea activa, verificar que la carpeta pertenece al proyecto pedido y mantener intactos el archivo externo que se importó y las exportaciones que el usuario guardó fuera. Si el sistema permite mover la carpeta a la papelera, esa sería la primera opción.

### 6. Orden para las cinco mejoras

Primero haría juntos el aviso de cobertura, la vista previa exacta después de generar voz y el ejemplo de cómo fijar el intervalo dentro de `first..last`. Luego añadiría los huecos sin diálogo al texto de la IA. En tercer lugar probaría la aceleración opcional si aún hace falta. Dejaría el borrado del proyecto para una aprobación separada, después de cerrar los controles de montaje. La respuesta al orden completo y la propuesta para los tramos imprescindibles están en [06 · Decisión](06-evidencia-anillo-y-decision.md#sección-de-codex).
