# Pantalla en blanco y canal de actualizaciones

El usuario confirmó que Ctrl + F5 recuperó la interfaz de su instalación 0.8.0.
Se reprodujo el fallo en Chromium con el paquete entregado: al actualizar un
HTML de igual tamaño y fecha ZIP, el navegador reutilizó el índice anterior y
pidió un JavaScript eliminado. Una dirección nueva recuperó el estudio sin
reinstalar ni modificar los proyectos.

Se preparó una corrección en el código: los archivos de la interfaz se sirven
sin almacenamiento ni validadores basados en tamaño/fecha. El HTML inicial
muestra una indicación de recarga en lugar de quedar vacío si el módulo no abre.
El mismo ensayo de actualización con el paquete de desarrollo ya conserva la
interfaz visible. Esto no significa que esos cambios se hayan instalado en el
PC del usuario: la recuperación actual se hizo con la recarga del navegador.

El 404 del botón de actualizaciones procede del canal HTTPS todavía no
publicado. La instalación 0.8.0 ya incorpora las correcciones de referencias;
puede usarse aunque esa comprobación falle. El mensaje del código nuevo explica
que repetir la comprobación no publica el canal. Se necesita activar GitHub
Pages con fuente GitHub Actions desde la cuenta y completar la publicación.
No se marca el canal como disponible ni el estudio como actualizado por un 404.

Validación de esta corrección: 13 pruebas específicas aprobadas, compilación
correcta, reproducción y recuperación reales en Chromium y ocho controles del
portal. El control de navegador ahora comprueba que React dibuja el estudio y
que permanece visible sin excepciones; antes sólo comprobaba la respuesta del
motor en esa pestaña. No se repitieron modelos ni se publicó otro instalador.
