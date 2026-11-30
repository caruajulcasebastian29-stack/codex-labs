# Uso privado y actualizaciones locales

Resumen Labs se abre en `http://127.0.0.1:3711` y procesa las películas en la computadora del usuario. No necesita publicar una web, activar GitHub Pages, contratar alojamiento ni añadir una API de pago. Se desactivaron los flujos de publicación y comprobación de Pages; no se cambió la visibilidad del repositorio.

La versión 0.8.1 introduce archivos privados `.rlupdate`. Desde «Actualizaciones del estudio» se elige el archivo recibido, se verifica y después se pulsa aplicar. No existe una búsqueda automática de versiones en Internet ni se declara una versión como la última disponible sin comprobar una fuente. El motor no consulta el canal público que producía el HTTP 404.

Para pasar desde la instalación 0.8.0, cuyo panel todavía no reconoce esos archivos, se proporciona un único `ResumenLabs-Actualizar.exe`. Es una corrección de la aplicación: usa el verificador instalado y conserva las herramientas, modelos, películas, proyectos y puntos de recuperación. No vuelve a preparar componentes pesados. La aplicación debe estar sin tareas activas y los cambios manuales deben estar guardados antes de actualizar.

Cada paquete requiere firma Ed25519, versión compatible, tamaño acotado, SHA256, inventario completo y rutas seguras. El actualizador instalado vuelve a verificar el paquete, comprueba la propiedad del motor que cerrará, cambia sólo los archivos de aplicación y comprueba el arranque. Conserva la recuperación de la versión anterior si falla el nuevo arranque. No ejecuta scripts descargados de otras direcciones.

La clave privada de firma permanece fuera del repositorio y de todas las entregas. Se mantiene la clave pública ya instalada. Por compatibilidad con el verificador 0.8.0, el manifiesto firmado conserva un campo URL canónico: la actualización privada usa los bytes locales y nunca solicita esa dirección. No exige un sitio publicado.

El portal HTTPS y sus herramientas antiguas se conservan como trabajo previo, pero no forman parte del flujo privado actual. Sus pruebas controladas no certifican publicación pública ni calidad de una película completa.

La entrega 0.8.1 incluye las correcciones del JSON global y la caché del navegador. Sus pruebas de contrato usan respuestas controladas; la comprobación del actualizador en Windows no sustituye la evaluación con modelos reales de una película larga. Cada entrega documenta sus resultados y límites por separado.
