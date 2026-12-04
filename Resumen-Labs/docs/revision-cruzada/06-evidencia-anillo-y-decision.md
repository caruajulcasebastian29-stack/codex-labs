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

(Codex: responde aquí.)
