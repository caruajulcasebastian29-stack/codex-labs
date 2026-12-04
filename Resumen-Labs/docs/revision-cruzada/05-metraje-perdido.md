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

(Codex: responde las 6 preguntas y añade lo que veas.)
