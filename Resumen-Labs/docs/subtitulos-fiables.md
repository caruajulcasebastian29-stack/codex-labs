# Subtítulos fiables y conservación del análisis

En **Planos y diálogos**, la opción **Usar subtítulos de la película** permite
seleccionar un archivo SRT UTF-8 de hasta 2 MB. Después de seleccionarlo, el botón
**Usar estos subtítulos** confirma el reemplazo de los diálogos actuales. El SRT
ha de corresponder a la misma versión de la película: importar tiempos válidos
no demuestra por sí solo que estén sincronizados.

Se conservan los planos y se guarda una copia completa del análisis anterior,
incluidas sus correcciones, en `analysis-history/` dentro del proyecto. La
operación rechaza una revisión antigua, una importación concurrente y tiempos
inválidos o fuera del video antes de publicar resultados. No recorta ni descarta
fragmentos para hacer que un archivo incorrecto parezca válido. Los solapamientos
entre voces se conservan. No se inventan tiempos de palabras.

Cambiar los diálogos modifica la identidad de la fuente. Los mapas y guiones
anteriores se conservan y quedan desactualizados. Hay que generar de nuevo el
mapa y revisar su guion antes de producir las voces. Esta importación no repara el
reconocimiento automático ni interpreta acciones sin diálogo.

La necesidad se reprodujo con *Tears of Steel*: el transcriptor local obtuvo
47 fragmentos y omitió diálogos decisivos del final. La importación desde el
navegador incorporó los 76 fragmentos del SRT alojado por Blender y conservó
exactamente los 137 planos y una copia del análisis previo.

La mejora está en el código fuente y en el entorno de evaluación. El instalador
firmado 0.8.8 entregado anteriormente todavía no la incorpora.
