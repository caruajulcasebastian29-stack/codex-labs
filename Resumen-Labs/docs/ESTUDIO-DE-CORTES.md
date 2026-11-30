# Resumen Labs 0.10.0 · Estudio de cortes

El recorrido principal ahora prepara un montaje base con audio original. No ejecuta Ollama, sincronización semántica, síntesis de voz ni avatares. Los archivos y funciones anteriores se conservan para no destruir proyectos existentes.

1. Abre tu película. En **Diálogos**, reutiliza los resultados existentes. Si tienes SRT, prepara los planos sin transcribir y después importa los subtítulos. La transcripción local es opcional.
2. En **Elegir cortes**, indica la duración objetivo (10, 25 o 30 minutos) y los límites de la historia para excluir logos/créditos. La propuesta ordena fragmentos por cronología y prioriza presencia de diálogo y cambios de plano en cada tramo. No asegura identificar los acontecimientos más importantes de la trama. Ajusta tiempos, quita cortes y guarda.
3. En **Guion aparte**, copia el bloque de cortes y diálogos en tu IA. Pega y guarda la narración resultante. No se genera ni sustituye la voz en esta edición.
4. Revisa la selección y exporta. Descarga el MP4 horizontal 720p con audio original, los diálogos TXT/SRT con tiempos del resumen, el guion narrado y el mapa JSON que relaciona resumen y película.

La duración objetivo corresponde al montaje base; no determina cuánto durará una narración futura. Los diálogos parcialmente incluidos se señalan para revisión. Un nuevo plan o una edición conserva una copia en `cuts-history`; los estudios semánticos, WAV y proyectos anteriores no se borran.

Los cortes exportados completos se reutilizan en una reanudación de la misma revisión tras comprobar sus hashes. Se redondean a fotogramas de 30 fps; los intermedios guardan audio PCM y se codifica AAC una sola vez al unir para evitar pausas acumuladas. Se comprueban pistas y duración antes de publicar el resultado. Cambios de película, diálogos o selección invalidan la revisión/exportación anterior.

La segunda app (personaje, nueva voz, referencias y ritmo) no está implementada aquí. Los archivos separados son el material de intercambio para esa etapa.

## Validación

La validación de Windows de esta edición exige el nuevo recorrido instalado: detección real de planos sin transcripción, importación SRT, propuesta/edición/revisión y exportación con audio, tiempos de diálogo y narración separada. Mantiene instalación, actualizaciones, reversión y desinstalación. Las comprobaciones de modelos semánticos y voces ya no son requisitos del producto de cortes; sus indicadores permanecen falsos y no se presentan como aprobados.
