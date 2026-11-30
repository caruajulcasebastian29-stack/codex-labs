# Resumen Labs 0.8.0: referencias y actualizaciones del estudio

## Cambios entregados

- Mapa de acontecimientos, continuidad entre bloques, integración global, guion y destacados restringen las respuestas a sus fuentes actuales. Las respuestas inválidas se vuelven a solicitar hasta completar tres intentos en total; no se inventan ni sustituyen referencias para declarar éxito.
- El mapa antiguo y el guion subdividen automáticamente lotes densos, conservando diálogos completos, orden, IDs y tiempos absolutos. Se reserva espacio para reintentos. Una fuente indivisible demasiado grande se comunica sin truncarla.
- Se recomienda el modelo de texto preparado para mapa y guion cuando está disponible; el modelo visual de la captura también se comprueba con inferencias reales.
- Las muestras visuales uniformes se detectan con FFmpeg antes de consultar el modelo. No se aceptan como descripción de escena sin revisión manual del original. Esto no demuestra precisión visual general.
- El motor admite actualizaciones firmadas desde el propio estudio, con reinicio controlado, copia recuperable y restauración si el arranque falla. Se conservan datos, proyectos, modelos y herramientas fuera de la carpeta de aplicación.
- Se recuperan estados de actualización interrumpidos antes de guardar un PID; los reinicios del actualizador evitan diálogos que bloqueen la recuperación.

## Evidencia exacta

Código probado: `dc5ec806aac1734baf023ce28541cca6d4013c0c`. Informe y archivos probados: commit `550229442a025ec474e516239f2209b973897b7b`, carpeta `entregas`.

[Comprobación automática de Windows](https://github.com/Jhonneyri/proyecto-codex/actions/runs/42367909853): 301 pruebas aprobadas, 3 omitidas y 15 comprobaciones de la aplicación instalada. La actualización y recuperación incluyen 4 comprobaciones reales con paquetes firmados suministrados localmente en Windows; esto no demuestra la descarga desde un canal HTTPS público. Incluye un fallo deliberado de arranque sin desactivar el modo de bandeja y con supresión de diálogos, una sustitución de aplicación correcta y la restauración tras un paquete que no arranca.

Las inferencias no se repitieron en la comprobación corta: se reutilizó el informe real del código `4b3ecf4624c949d9b79ece529d7b17b9de7a2f7c`, después de verificar por Git y SHA256 que las peticiones, los validadores y el código de producción permanecen iguales, salvo las dos ampliaciones de plazo documentadas. Los indicadores de modelos de esta nueva ejecución permanecen en falso y la evidencia original se conserva en `reusedEvidence`.

Los modelos locales `qwen2.5:3b` y `qwen2.5vl:3b` realizaron inferencias sobre diálogos sintéticos breves para comprobar referencias en mapa, guion y destacados. La continuidad también comprobó tres ventanas en dos bloques e integración global. En aquel ensayo, la inferencia visual tardó 565,9 segundos y produjo texto repetitivo que requiere revisión humana. No demuestra precisión visual. El modelo visual recibió tres imágenes técnicas distintas y se comprobó la protección frente a imágenes uniformes. Piper sintetizó audio español y FFprobe lo comprobó; se ejecutó una exportación técnica de video y audio.

El ejecutable probado ocupa 746.869 bytes. SHA256: `a4ecff4b619a114e488f2d86438a5499c5b3387bc4b6da7808a907257b60aadf`. El paquete de aplicación publicado tiene SHA256 `ced96ea800b7570c9b272b7d74eef274637df4acf7e2b86b2a7b8c1115f96a35`.

Chrome aprobó siete comprobaciones del portal HTTPS controlado y de la apertura del motor local real en otra pestaña, sin desactivar sus protecciones. No demuestra por sí solo una publicación pública ni interacción humana con el protocolo de Windows.

La [comprobación HTTP lenta](../validation/ollama-delayed-headers-0.8.0.json) esperó una respuesta local durante 305 segundos: fetch falló a los 301 segundos y el nuevo cliente HTTP completó la consulta dentro de su plazo explícito. Es una prueba real de transporte, sin inferencia ni valoración narrativa. La causa exacta de la ejecución Windows anterior no se había conservado.

## Activación y límites

Las instalaciones antiguas necesitan preparar una vez el motor que incorpora el protocolo de actualizaciones. Una vez publicado el canal, las correcciones compatibles se podrán buscar y aplicar desde «Actualizaciones del estudio», conservando los componentes grandes ya preparados. La página de acceso abre el estudio local en su propia pestaña.

La disponibilidad pública depende de habilitar GitHub Pages con fuente GitHub Actions. El estado exacto se conserva en `entregas/estado-web.json`; sólo `publicWebsiteVerified: true` confirma la dirección publicada y los archivos comprobados por HTTPS. Los fixtures deliberadamente defectuosos de `.github/update-fixtures` nunca forman parte de la web.

Estas pruebas no certifican calidad narrativa o visual, naturalidad de voces, una película completa de dos horas, rendimiento en el equipo del usuario, SmartScreen ni una instalación interactiva en un PC limpio. El programa sigue siendo una versión de desarrollo sin firma de editor. No se ha modificado el equipo del usuario desde este entorno.
