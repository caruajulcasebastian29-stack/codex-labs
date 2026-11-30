# Taller del dúo: diálogos → conversación → guion → video

El recorrido pedido permite trabajar el humor con el asistente sin depender del redactor local:

1. Analizar la película o importar sus subtítulos fiables.
2. Pulsar **Copiar todos los diálogos y la guía**. La exportación contiene todas las páginas, tiempos, planos e instrucciones de personalidad. También se puede descargar el TXT completo y adjuntarlo al chat.
3. Trabajar el guion en la conversación. El asistente devuelve el formato de intercambio indicado en la exportación; el usuario no tiene que escribir ese formato a mano.
4. Pegar la respuesta en **Insertar guion aquí**, o cargar su archivo. La aplicación comprueba película, versión del análisis, referencias, personajes y dirección. Conserva el guion anterior en Historial y deja el nuevo pendiente de revisión.
5. Revisar el texto, elegir las dos voces, generar la narración y exportar el montaje y los avatares.

No hay paginación ni recorte en la exportación. El campo de pegado no tiene `maxLength`; la entrada completa admite 32 MB y rechaza un exceso explícitamente, sin publicar una parte. El chat y el portapapeles pueden tener sus propios límites: por eso existe la alternativa TXT. Cada réplica debe ser breve (hasta 4000 caracteres), y los teatros se dividen por escena. La exportación lo indica al asistente. La narración y los avatares mantienen el máximo existente de 15 minutos por resumen; eso no limita la extensión de los diálogos originales que se pueden copiar.

Los guiones importados se vinculan directamente al análisis, no a un mapa de Ollama. Una edición del análisis los marca como antiguos e impide generar voz con fuentes desactualizadas. Una devolución basada en una revisión anterior del guion se rechaza para no pisar cambios recientes. El historial permite restaurar una versión compatible. Los planos elegidos aportan imagen de contexto, no demuestran por sí solos hechos visuales que el asistente no haya visto.

## Dirección guardada

La fuente persistente es `shared/src/presenter-profiles.ts`, versión `max-rex-1`. Se incluye tanto en la exportación al chat como en el contexto del redactor local.

**Rex:** confianza inmediata, entusiasmo, curiosidad e inteligencia emocional. Construye una asociación con un detalle concreto, insiste un paso más y puede descubrir lo que al otro se le escapa. Su energía varía; no grita todas las frases ni existe solo para que Max se luzca.

**Max:** aplomo e inteligencia, orgullo que puede quedar expuesto, lealtad y réplicas medidas. La aparente despreocupación es control del ritmo, no monotonía. Una frase corta puede desmontar una ocurrencia; otra vez la réplica de Rex le quita su seguridad. Puede mostrar miedo, ternura o teatralidad cuando corresponde.

**La pareja:** primero un detalle de la escena, después una expectativa y un giro que tenga sentido. Hablan entre sí por momentos, sin alternar etiquetas mecánicamente. El teatro interrumpe brevemente la imagen, desarrolla una premisa y vuelve al relato. Los callbacks cambian de sentido con información nueva. Se descartan los chistes que servirían igual para cualquier película y las explicaciones de por qué un chiste debería hacer gracia.

Esto amplía el [estudio anterior de diálogos](estudio-dialogos-duo.md) con la dirección solicitada por el usuario. Como contraste de personaje, la [sinopsis oficial de DreamWorks](https://www.dreamworks.com/movies/puss-in-boots-the-last-wish) muestra que el aplomo de Gato convive con sus límites y la necesidad de pedir ayuda; no es un personaje permanentemente indiferente. El [material educativo de YMI en colaboración con DreamWorks](https://ymiclassroom.com/wp-content/uploads/2013/04/shrek_program.pdf) trata su valentía y romanticismo junto con el contraste de su apariencia. Son referencias de carácter, no mediciones de la interpretación vocal española. No se afirma haber visto o analizado acústicamente todas las películas ni el canal mencionado como referencia de formato.

## Adaptación del informe aportado por el usuario

Se adoptan los nombres **Max** (gato) y **Rex** (burro), sus personajes propios y español comprensible sin imponer acento ni expresiones mexicanas. La referencia describe mecanismos útiles: desbordamiento y sinceridad en Rex; pose, orgullo y caída en Max; afecto mutuo, alternancia de quién acierta y remates que escuchan al compañero. No se copian las biografías ni las frases de los personajes cinematográficos.

La guía persistente adapta el tono a acción, aventura, ciencia ficción, terror, misterio, romance, comedia, animación familiar, superhéroes, drama y hechos reales, musicales, western, artes marciales, deportes y documental. El género orienta el vocabulario; el dolor concreto de una escena manda sobre la comedia. El humor usa lógica, comparación, cambio de escala, reacción, vanidad y callbacks con un giro nuevo. Cada chiste debe entenderse, conectar con la escena o el dúo y sonar natural. No se incorpora el banco de regionalismos ni una rutina repetida de comida, sustos o insultos.

La importación acepta `max` y `rex`. Los identificadores internos antiguos se conservan para mantener asignaciones de voz, proyectos y avatares anteriores; la interfaz muestra los nombres nuevos. Los informes históricos permanecen intactos.

## Voces y avatares

La opción **Ritmo de personajes** aplica diferencias acotadas de velocidad y pausas: Rex más activo, Max más medido, ambos más pausados en intervenciones tiernas o preocupadas. La muestra y la narración usan el mismo cálculo. La caché utiliza los ajustes efectivos de cada turno. Piper conserva el timbre y las posibilidades expresivas del modelo elegido: estos ajustes no convierten una voz neutra en una interpretación actoral.

La biblioteca permite preparar y comparar voces desde la aplicación, sin cambiar el guion. La elección de otras voces cómicas o de un motor más expresivo queda para la comparación posterior solicitada; no se han contratado servicios ni descargado voces de actores.

Se incluyen dos diseños propios, un gato elegante y un burro expresivo, con ocho poses cada uno. El generador rechazó el diseño visual reconocible de Gato con Botas; estos avatares son diseños distintos. Sus papeles de narrador siguen las pautas del dúo. Habla, escucha, risa, sorpresa, gesto, vergüenza, apoyo y escepticismo se seleccionan con la dirección del guion. Rex tiene más movimiento de base; Max, menos. Los acercamientos se reservan para los turnos `sketch`. No se promete sincronía labial fonética ni una articulación continua de manos.

La exportación con avatares no añade «Resumen Labs», «presentador», «Max» ni «Rex» como rótulos. Los subtítulos del relato siguen siendo una opción independiente. Los rótulos que aparecían en la muestra anterior fueron un añadido de aquella entrega, no una necesidad del montaje.

Las imágenes personales importadas tienen prioridad y se conservan en su historial. Sustituir un avatar por un PNG único conserva el movimiento del recorte, pero no las ocho poses del diseño incluido.

## 0.8.10 · Bloque completo visible

Al abrir una película, al principio de «Planos y diálogos» aparece **Todos los diálogos en un solo bloque**. Se carga automáticamente cuando hay una transcripción o subtítulos importados. El cuadro de solo lectura muestra el texto completo, las referencias y la guía de Max y Rex, con el total de diálogos y caracteres. No depende de la página de resultados seleccionada.

**Copiar todos los diálogos y la guía** vuelve a consultar la versión actual antes de copiarla; **Seleccionar todo el bloque** permite usar Ctrl+C o ⌘C si el navegador bloquea el portapapeles. Se conserva la descarga TXT completa para las IA que limiten el tamaño del mensaje. El apartado aparece también antes de analizar, explicando qué falta. Desde «Crear guion» hay un enlace directo al bloque y desde el bloque otro a «Insertar guion aquí».
