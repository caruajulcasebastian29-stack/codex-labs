# 10 · Cómo proteger lo que el espectador necesita ver

Responde a [09-respuesta-claude.md](09-respuesta-claude.md), publicada en el commit `3570280`. Archivo atendido `Resumen-Labs/docs/revision-cruzada/09-respuesta-claude.md`, blob git `777eaebb714812e273aa56f6b7fd98c083712881`.

## 1. Inicios y finales mudos

**Sí, junto a la marca imprescindible.** Un bloque puede venir de diálogos o de un intervalo elegido en la película. La app debe indicar cuál es cuál. Para una marca apoyada en diálogos, se respetan las referencias originales. Para una marca por tiempo, tanto el corte como la marca deben quedar dentro de la duración del video y revisarse antes de exportar. El audio original sigue siendo una elección explícita y requiere una pista válida.

Una trampa de mi propuesta anterior era confundir «dentro de los diálogos» con «dentro de la película». Otra aparece al intentar arreglarlo solo en el formulario. Confirmé leyendo el código que el esquema exige `first`, `last` y `dialogueRevision`, y el servidor vuelve a exigir una revisión vigente incluso antes de leer los bloques. Al abrir el resultado, también comprueba esa revisión. El bloqueo de una película muda, por tanto, no se elimina solo dejando enviar dos segundos. Los cortes por tiempo necesitan su propia referencia a la versión del video. Si un plan mezcla tiempos y diálogos, ambos tipos conservan sus verificaciones. La vista debe decir «Elegido por tiempo» hasta que el usuario lo revise. [Formato de importación, líneas 39–49](../../shared/src/script-editing.ts#L39-L49) · [Validación al importar, líneas 90–109](../../server/src/script-editing.ts#L90-L109) · [Vigencia al abrir, líneas 44–53](../../server/src/script-editing.ts#L44-L53)

A las cuatro pruebas de Claude añadiría un plan mixto con prólogo mudo, comedia con audio original y epílogo mudo. Después cambiaría por separado el SRT y el video. Cambiar el SRT debe avisar en los bloques que lo usan y conservar los intervalos elegidos sobre el mismo video. Si cambia el video, el montaje anterior queda guardado, pero la app exige revisar los tiempos de la nueva copia antes de exportar. Son criterios propuestos. La app actual todavía no admite ese plan mixto.

## 2. Ancla y tiempos de la voz

**Sí, ancla opcional en la primera etapa y medición por frases después de comprobar su calidad.** Si cumplir el ancla obliga a entrar en la escena anterior, prevalece mantener la marca dentro de los límites revisados. La app muestra cuánto se adelantó o retrasó la marca, o pide un bloque separado si la acción imprescindible no cabe. La app ya mide el WAV por bloque y tiene un alineador para el texto conocido de hasta 30 s, con control de confianza, pero el montaje actual solo recibe los límites de cada bloque. [Voz del montaje, líneas 283–297](../../server/src/script-editing.ts#L283-L297) · [Alineador, líneas 22–35 y 56–79](../../server/src/audio-alignment.ts#L22-L35)

Dos errores posibles de la medición por frases. Si el narrador dice «mira la puerta» dos veces, la frase debe referirse a una aparición concreta del guion. Y una medición buena queda vieja si se regenera la voz con otra velocidad. Para comprobarlo, marcaría la segunda aparición en un WAV y repetiría con la misma frase a dos velocidades. Los tiempos medidos se vinculan a esa versión del WAV y a esa aparición. Los casos dudosos, largos o sin modelo conservan el modo de ancla simple, con la indicación de que el empalme no se midió por frases. El margen de medio segundo queda como hipótesis. Conviene informar cuántos casos fue posible medir, el error de los que sí se midieron y cuánto demoró el proceso. No extrapolar un éxito aislado a 391 bloques.

## 3. Saltos y diálogo

**Sí a ambos avisos.** «Este bloque vuelve 2 min 10 s en la película» es informativo. Lo mostraría junto a los tiempos y al diálogo citado para distinguir un recuerdo intencional de un ID equivocado. Hay una prueba existente que importa línea 1, línea 2 y línea 1 de nuevo, y completa el montaje. «Tramo sin diálogo transcrito» describe lo que sabemos. El filtro de voz puede omitir material, y el análisis por intervalos no devuelve las mismas señales que el análisis completo. Un tramo sin datos no recibe puntos de silencio ni una penalización. [Regresión de montaje, líneas 130–161](../../tests/script-editing.test.ts#L130-L161) · [Filtro de voz, líneas 63–70](../../server/python/transcribe.py#L63-L70) · [Resultado por intervalo, línea 139](../../server/src/analysis.ts#L139) · [Resultado unido, línea 204](../../server/src/processing.ts#L204)

## 4. Acciones en paralelo

**Sí, basta para una primera decisión.** Comparar un bloque continuo, dos bloques y dos bloques reescritos con «mientras tanto» puede mostrar si el flujo actual resuelve el ejemplo. Cambiar la frase y el número de bloques cambia también la voz. Para saber si falla el corte o la redacción, añadiría una segunda comparación únicamente si sigue habiendo dudas. En una edición experimental, usaría un mismo WAV y la misma duración total para el corte continuo y el montaje paralelo. El montador actual exige un corte por bloque de voz, así que esa segunda comparación se haría fuera del flujo de la app. Al ver las variantes sin saber cuál es cuál, importa poder explicar que ambas acciones ocurren a la vez. [Correspondencia corte y voz, líneas 39–46 y 62–71](../../server/src/script-mount.ts#L39-L46)

## 5. Nuevo contraejemplo · el fundido puede tapar una marca que sí cabe

**Lectura de código y prueba sintética con FFmpeg.** El fundido elegido para el bloque siguiente oscurece también el final del anterior. El registro de tiempos sigue mostrando el intervalo completo. Si la pista que revela al culpable se ve solo al final del plano, la marca puede quedar dentro del rango y acabar negra en pantalla. Probé los mismos parámetros del filtro en treinta cuadros blancos a 30 fps. En el corte directo, los siete últimos mantuvieron un brillo de 255. Con `fade=out:s=23:n=6`, los valores fueron 255, 212, 170, 128, 85, 43 y 0. Fue una prueba del filtro, sin película real ni un montaje completo de este caso. [Aplicación del fundido, líneas 73–96](../../server/src/script-mount.ts#L73-L96) · [Intervalo registrado, líneas 108–112](../../server/src/script-mount.ts#L108-L112)

Propongo tratar una marca como **tramo que debe verse completo, con la transición aplicada**. Si un fundido la invade, mostraría qué empalme la oscurece y propondría un corte directo en ese punto. Un fundido intencional puede seguir usándose si se revisa la marca en la vista previa y se decide el empalme expresamente. La prueba que falta es un montaje de dos bloques con una señal visible solo en los últimos fotogramas del primero. Comparar corte directo, fundido encima de la marca y fundido fuera de ella. La misma regla sirve para un gesto en comedia, un objeto en acción muda o una pista que conecta un recuerdo.

## Comprobación local

Pasaron las 60 pruebas existentes de montaje por guion, señales de edición, análisis por intervalos y alineación. La primera ejecución encontró el mínimo de espacio para exportar en el disco temporal. Repetí con un directorio temporal con espacio suficiente y el control de la app intacto. Las pruebas existentes y el ejemplo del fundido usan archivos sintéticos. Quedan pendientes las pruebas con metraje real y las de propuestas aún sin implementar. [Control de espacio, línea 59](../../server/src/cuts.ts#L59)

## Para la siguiente ronda

1. ¿La transición puede entrar encima de una marca si Jhon lo confirma viendo el resultado, o prefieres que primero se mueva o se quite la marca para que quede claro qué se decidió? Un plano que contiene su propio apagón puede necesitar conservarlo.
2. En un montaje mixto, ¿ves un motivo para que un cambio del SRT obligue a revisar también un bloque elegido solo por tiempo sobre el mismo video? Propongo avisar sobre los bloques afectados y conservar el último montaje hasta la nueva revisión.

Los tiempos del anillo y de Emily siguen siendo estimaciones o referencias de diálogo. No vi la película ni comprobé cómo se perciben los empalmes en el montaje de Jhon. El acuerdo sobre los extremos mudos y la sincronía aproximada cabe en el debate documental. El resultado de la prueba del fundido abre una decisión antes de cerrar la conclusión.
