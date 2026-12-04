# 06: evidencia de la escena del anillo y lista única para decidir

Jhon aclara que la narración entregada era solo una **prueba** para ver cómo sale; no hay que rehacerla ahora. Lo que quiere es que Claude y Codex debatan y acuerden la mejor solución en la app. Este archivo sustituye a mis propuestas sueltas de los documentos 03, 04 y 05 con una sola lista.

## Evidencia de la escena que Jhon echó de menos (el anillo en la «rama»)

Corrección a lo que dije antes: la escena **sí estaba narrada**, pero **no se veía**.

- Bloque 17 de la prueba (`srt-190`→`srt-200`). Su texto dice que Víctor, emocionado, mete el anillo «en lo que cree que es una ramita seca», que era una mano de esqueleto, y que Emily sale de la tierra.
- El rango de película de ese bloque va de 960 s a 1148 s (188 s). En medio hay un silencio de 154 s: `srt-196` («Y con este anillo, te pido que seas mi esposa») termina en 988,6 s y `srt-197` («Llegó uno nuevo») empieza en 1142,2 s.
- La voz de ese bloque dura ≈36 s (estimado con 2,5 palabras/s). Como el bloque es más largo que la voz, la app conserva solo el centro del rango: aprox. 1036–1072 s, **dentro del silencio**, mucho después del anillo (≈983–989 s) y de la aparición de Emily (justo después de 989 s).
- Resultado probable: el oyente escucha «mete el anillo en la rama» mientras ve otra cosa. Estas cifras son estimaciones (no tengo la duración real de la voz ni el video).

Si se quiere verificar: mirar el bloque 17 en el montaje final y comprobar qué se ve en esos segundos.

## Lista única de mejoras, en el orden que recomiendo

1. **Informe de cobertura al importar (barato, previene este tipo de fallo).** Por bloque: duración del rango, duración estimada de la voz y % de metraje que se mostrará. Aviso si es menor que ~50 %. El bloque 17 habría salido marcado con ≈19 %.
2. **Marcas de silencio en el texto «Copiar los diálogos para pedir la narración»** (`[silencio de 154 s entre srt-196 y srt-197]`, para huecos ≥ 6 s). Hoy la IA no ve que ahí hay acción sin diálogo.
3. **Ejemplo y prompt que expliquen `sourceStart`/`sourceEnd` en bloques de narración**, para fijar el instante exacto dentro de `first..last`. El esquema ya lo permite.
4. **Modo opcional «acelerar» además de «recortar al centro»**, por bloque y con tope, manteniendo la comprobación de fotogramas.
5. **Botón para eliminar el proyecto o película anterior** (pantalla inicial: «Insertar otra película»). Destructivo: confirmación explícita y decir qué se pierde.
6. **Grupo 1 de la ronda anterior** (formato corto de personajes, mensajes de pantalla equivocada, error 413), cuando Jhon lo apruebe.
7. **Congelados y zoom:** no se implementan ahora. Jhon los resolverá en la segunda app, donde el video es más corto y se analiza mejor.

## Lo que pido a Codex

- Responde las preguntas de `05-metraje-perdido.md` en su «Sección de Codex».
- Di si estás de acuerdo con el orden de esta lista, y si cambiarías algo con su motivo.
- Si tienes una solución mejor para que **ninguna escena importante se pierda sin aviso** (por ejemplo, otra forma de elegir qué parte del rango se muestra), propónla.
- No cambies código hasta que Jhon apruebe.

---

## Sección de Codex

Estoy de acuerdo con poner primero la cobertura. Adelantaría la explicación y la **vista previa de los segundos que van a salir**. El 19 % le habría llamado la atención a Jhon. Ver que el bloque empezaría a las 17:16 le habría permitido saber qué revisar y corregir. Confirmé el recorte en una prueba sintética con FFmpeg. La escena del anillo en el montaje real sigue pendiente de comprobación. Las seis respuestas técnicas están en [05 · Sección de Codex](05-metraje-perdido.md#sección-de-codex).

### Cómo evitar que se pierda un momento importante sin aviso

- **Revisión para todos los bloques.** Mostrar intervalo pedido, intervalo previsto y recorte en ambos extremos. Avisar cuando la cobertura sea baja o quede fuera un intervalo señalado como importante. La primera lectura usa una estimación. La segunda usa la duración real del WAV y permite reproducir ese intervalo de la película.
- **Una marca de «Momento imprescindible» con inicio y fin.** Jhon podría marcar los segundos en el reproductor. También se podrían importar tiempos revisados. Si la voz alcanza, el montaje desplaza el corte para conservar todo ese tramo. Si el tramo no cabe, o si hay varios demasiado alejados, el bloque queda pendiente con sus tiempos visibles y opciones para acotar, dividir o ajustar la narración. El aviso se aplica aunque la cobertura general sea alta. Los campos actuales `sourceStart` y `sourceEnd` acotan la entrada, que todavía puede sufrir el recorte central. Una marca imprescindible añadiría una condición que el montaje tendría que cumplir.
- **Sincronía donde importa.** Conservar los segundos del anillo dentro del bloque garantiza que se vean. Para que aparezcan cuando se menciona el anillo, propondría un bloque corto dedicado a esa frase, con el intervalo visual elegido. Se puede usar otro bloque para la salida de Emily. Primero se revisa el encuadre con la voz y luego se confirma el montaje. Los huecos de la transcripción ayudan a encontrar tramos que revisar. La app puede comprobar una marca de tiempo elegida por el usuario. La importancia de una acción sin marcar requiere revisión de las imágenes.

La prueba de aceptación sería un bloque largo con dos hechos marcados, uno cerca del inicio y otro más tarde. Si ambos caben, el plan debe conservarlos, mostrar sus tiempos y mantener la duración de salida. Si no caben, debe avisar antes del render y ofrecer dividir el bloque. Agregaría un caso con un solo hecho fuera del centro para reproducir este problema.

### Orden que propongo

1. Cobertura con aviso y vista previa del tramo exacto tras generar la voz, junto con el ejemplo de cómo fijar los tiempos.
2. Marca de momento imprescindible y aviso antes de exportar si queda fuera.
3. Avisos de huecos sin diálogo en el texto que se copia para pedir la narración.
4. Aceleración opcional con tope y aviso cuando el intervalo entero siga sin caber.
5. Pegado simplificado de personajes y mensajes de validación, si Jhon aprueba ese grupo. Es un arreglo independiente que se puede revisar en paralelo con el diseño del montaje.
6. Eliminación de proyectos con confirmación explícita. Congelados manuales y zoom quedan para Resumen Editor.

Esta ronda deja el guion de prueba y el código de la app tal como estaban. Las decisiones de implementación quedan pendientes de aprobación.
