# Continuación de Resumen Labs

## Sincronización por contenido 0.9.3

La app ahora estudia imágenes y busca escenas según las acciones del guion, conservando el WAV existente. Añade preparación visual accesible, exclusión de autores/logos, comprobación del primer fotograma narrativo, revisión por frase y selección manual con instante exacto. Los montajes anteriores vuelven al paso 6 y permanecen recuperables; no se declaran corregidos por medir su duración. Ver [SINCRONIZACION-POR-CONTENIDO.md](docs/SINCRONIZACION-POR-CONTENIDO.md). La validación nativa incluye modelo real y flujo de la app instalada con inspección de los píxeles exportados.

## Sincronización por frases 0.9.2

Se conserva el trabajo anterior. La actualización añade referencias visuales por frase y alineación sobre el audio real, revisión conjunta y una ayuda visual opcional. El recorrido y las limitaciones están en [SINCRONIZACION-POR-FRASES.md](docs/SINCRONIZACION-POR-FRASES.md). Los guiones antiguos siguen disponibles como aproximados; no se migra su significado automáticamente.


## Corrección del instalador 0.9.1

Cerrar el navegador no detiene el motor local. El instalador anterior rechazaba
cualquier PowerShell que mencionara `launch.ps1`, incluso si era un inspector
ajeno. Esta edición reconoce el archivo ejecutado mediante argumentos nativos
de Windows y solicita el cierre por el evento privado de esa instalación, con
su carpeta de datos y puerto. Espera la salida antes de cambiar archivos y
repite la comprobación al terminar las descargas. No termina procesos por
nombre ni modifica los proyectos. Si un motor sin controlador no puede confirmar
el cierre, conserva la instalación y ofrece una instrucción específica.

La prueba nativa añade el caso de app sin ventana ni bandeja abierta, con datos
y puerto propios, y procesos ajenos que deben sobrevivir a la reinstalación.
El instalador completo 0.9.1 conserva el recorrido guiado de 0.9.0.
La misma edición incorpora el perfil `max-rex-2`: Rex conduce la narración con
español latino neutro-mexicano, dicción clara y energía; Max es grave, pausado y
sarcástico. Se eliminan las antiguas reglas contrarias a esos acentos y las
comparaciones genéricas como propuestas de humor. Las acotaciones de actuación
se conservan en `stageDirection`, se muestran entre paréntesis y no se locutan.
La exportación identifica la versión de la guía; los guiones anteriores siguen
guardados y se distinguen de respuestas preparadas con el nuevo estilo.

La preparación básica recomienda ahora Davefx para Max y Claude de español de
México para Rex. Se conservan Sharvard y las elecciones anteriores. Estas voces
Piper son una opción básica para probar el recorrido, no una validación de
interpretación conversacional.

Se elimina la aceleración automática de Rex y la velocidad inicial de una nueva
narración es 0.95x, conservando elecciones y audios ya guardados. Habrá que
regenerar cada narración para aplicar la cadencia nueva. Esto no cambia el
motor de voz: la investigación para sustituir
la lectura básica por voces expresivas se registra en `docs/VOCES-EXPRESIVAS.md`.

## Edición actual 0.9.0: recorrido ordenado

Se distribuye un único instalador completo para actualizar directamente desde
las ediciones anteriores. Incluye también la copia de todos los diálogos
introducida en 0.8.10; no hace falta instalar esa actualización por separado.
La importación de películas se conserva. La interfaz anterior queda sustituida
por siete pasos: película, diálogos, copiar para tu IA, insertar y revisar,
voces, montaje, avatares y descarga.

Sólo se muestra un paso a la vez. Los mensajes de tareas antiguas terminadas no
se acumulan; los resultados desactualizados no se presentan como descargas
actuales. Las fuentes, revisión, narración y montaje deben corresponder entre
sí para continuar. Los archivos de proyectos, modelos e historiales existentes
se conservan. Abrir un proyecto continúa desde el siguiente paso válido.

«Preparar lo recomendado» instala Whisper small, Piper Davefx para Max y Piper
Sharvard para Rex. Son las recomendaciones compatibles de esta edición, no una
consulta en vivo al modelo más reciente de Internet. No descarga Ollama ni un
modelo de escritura para el recorrido con una IA externa. Las voces ya elegidas
manualmente no se sustituyen automáticamente.

El paso 3 permite copiar todos los diálogos y su guía, seleccionar el bloque o
descargarlo como TXT. El paso 4 importa la respuesta, permite editarla y exige
aprobar la revisión antes de las voces. El texto pendiente se conserva al
cambiar de pantalla; se protege el cierre del proyecto y de la pestaña mientras
queden cambios sin guardar. Los controles técnicos permanecen plegados.

La comprobación en Chromium cubre escritorio y móvil, 1.350 diálogos en un solo
bloque, mensajes antiguos, importación SRT sin transcriptor, portapapeles real,
texto pendiente largo, importación y revisión del guion, recomendaciones y
bloqueo de pasos sin audio o video. El informe está en
`validation/guided-studio-ui-0.9.0.json`. Las pruebas usan material técnico;
no certifican humor, actuación o calidad narrativa de una película completa.
La publicación del instalador exige además la validación nativa de Windows,
incluida la nueva preparación real de las dos voces.

## Historial de entregas anteriores

Estado de la entrega del 5 de noviembre de 2026. El código original de
`Resumen-Labs-Montaje.zip` se incorporó en esta carpeta; el README de la raíz del
repositorio se conservó. Este documento describe los cambios actuales. Las
secciones históricas del README de la aplicación describen entregas anteriores.

## Qué se añadió

La vista de cada proyecto ofrece **Confirmar y procesar película**. Organiza el
trabajo secuencialmente en unidades de hasta 600 segundos, con 20 segundos de
contexto a cada lado cuando existen. No son escenas narrativas. No exige dividir
el archivo ni pulsar continuar entre unidades. Los controles individuales de
análisis y edición existentes siguen disponibles para tareas específicas.

FFmpeg lee intervalos del original. El WAV auxiliar contiene únicamente el
intervalo actual; Whisper conserva su lector interno de aproximadamente un
minuto. Se desplazan también los tiempos de palabras al reloj del original. Los
temporales del intervalo se eliminan antes de continuar. La importación original
sigue copiando la película a la carpeta de proyectos: el archivo completo no
desaparece ni reduce su tamaño por usar bloques.

Cada unidad guarda análisis y comprensión en puntos de recuperación, con
identidad del original, opciones, herramientas, metadatos del modelo Whisper y
digest del modelo de comprensión. Cancelar conserva resultados terminados;
retomar reutiliza solamente trabajo compatible. Si falta una identidad fiable
del modelo no se promete reutilización semántica segura. Las firmas de archivos
se basan en metadatos, no en hashes completos de películas o modelos pesados.

La memoria compacta conserva personajes mencionados, fuentes, momento de
revelación, acontecimientos y dudas. No identifica automáticamente quién habla
ni reconoce caras. Los tramos de comprensión siguen siendo menores que las
unidades de diez minutos. El contexto anterior se distingue de la evidencia
actual; una duda no se convierte automáticamente en un hecho.

Al terminar se realiza una revisión global contra los diálogos originales. Se
registran importancia, selección editorial, conexiones, posibles omisiones y
contradicciones pendientes. Los acontecimientos y sus fuentes permanecen
disponibles aunque no entren en la selección final. El límite de contexto puede
reducir los acontecimientos comparados en la última consulta; el mapa lo avisa.
La aplicación no afirma haber resuelto semánticamente todas las contradicciones.

El guion puede partir de esa selección global. Distribuye presupuestos de
palabras según importancia, conserva las fuentes originales y ofrece una lista
de revisión editorial. Las comprobaciones estructurales y las preguntas de
revisión no certifican que una narración sea atractiva o fiel. Las revelaciones
se ordenan por el final de la última fuente necesaria para conocerlas.

La búsqueda de destacados puede activarse en la configuración inicial. Reutiliza
los diálogos de los bloques actual y anterior para ventanas que cruzan sus
límites, sin volver a extraer el video. Los candidatos se guardan y se comparan
globalmente; cambiar de cuatro a cinco no repite inferencias compatibles. La
selección puede contener menos de cuatro
o cinco momentos si no hay suficientes candidatos adecuados. La revisión de
límites y la exportación con audio original siguen siendo pasos explícitos. Las
puntuaciones son juicios editoriales, sin predicción de visitas.

Las nuevas propuestas de montaje rechazan imágenes insuficientes para cubrir la
voz e indican cuánto material falta. Permitir repetición requiere una selección
explícita. No se reescriben planes antiguos ni cortes manuales al abrirlos. El
montaje final sigue usando una línea de tiempo de narración y cortes: no concatena
videos de cada bloque de procesamiento.

## Conservación y recuperación

- Los resultados anteriores siguen disponibles mientras se procesa. Reemplazar
  análisis, correcciones, mapa o selección de momentos requiere autorización
  explícita en la configuración inicial.
- Los checkpoints están bajo `.processing/` dentro de cada proyecto; no se deben
  borrar para liberar espacio si se quiere retomar un trabajo.
- Se guardan copias de resultados anteriores bajo `.processing-history/` y de
  selecciones de destacados bajo `.highlights-history/`.
- El análisis y el mapa usan un registro de publicación para recuperar un cierre
  entre sus dos reemplazos. La selección de destacados se publica por separado;
  un error en ella debe mostrarse como fallo, conservando los avances del resto.
- Se bloquean modificaciones y otras tareas del motor durante el procesamiento
  automático. Las lecturas y la cancelación permanecen disponibles. El guardado
  final breve no se cancela a mitad de sus reemplazos.
- Los guiones, voces y montajes manuales se conservan, pero pueden quedar
  desactualizados cuando cambian las fuentes. Nunca se aprueban de nuevo solos.

## Qué demuestra la validación

La base recibida reprodujo **124 pruebas aprobadas y 3 omitidas**, con compilación
correcta. Las comprobaciones añadidas ejercitan lectura de intervalos con FFmpeg
real, WAV acotado, tiempos absolutos, recuperación, cambios de fuente/modelo,
protección de ediciones, selección y exportación existentes.

La suite final de esta entrega terminó con **188 pruebas aprobadas y 3 omitidas**
(191 en total; 21 archivos aprobados y 2 omitidos). La compilación de producción
también pasó. Las tres omisiones corresponden a verificaciones opcionales; no se
cuentan como éxitos ni sustituyen la validación integral pendiente.

El motor recuperado se inició con datos separados del código. La página y su
bundle JavaScript respondieron 200; la API confirmó FFmpeg, FFprobe y escritura.
El diagnóstico produjo un MP4 real con audio e imagen de un segundo. Señaló como
faltantes los componentes/modelos de comprensión, visión, transcripción y voz.
No se hizo una comprobación visual interactiva en navegador en esta sesión.

`scripts/validate-blocks.ts` genera un video técnico silencioso de 7200 segundos,
64 × 64 píxeles y 1 fotograma por segundo. Recorre doce unidades con FFmpeg,
cancela después de guardar tres y reabre el procesador para comprobar su
reutilización y la cobertura temporal final. Guarda las mediciones en
[validation/block-processing-technical.json](validation/block-processing-technical.json).

Ese archivo **no es una película evaluada**. La prueba no ejecuta Whisper, Piper
ni inferencia narrativa de Ollama. Su identidad de modelo es una dependencia de
prueba controlada. No mide comprensión, precisión en español, calidad de voz,
montaje semántico ni rendimiento equivalente a una película real en 1080p/4K.
No compara velocidades contra el flujo anterior. La memoria RSS de Node es una
muestra del proceso del motor; no es la memoria total de los modelos. Las
mediciones del árbol de procesos pueden no estar disponibles, excluir servidores
externos o perder picos entre muestras; no se presentan como garantía de RAM.

La última repetición completó doce bloques, reutilizó tres después de cancelar
y muestreó aproximadamente 84,5 MiB de RSS máximo de Node. Tardó 7,39 segundos
incluida la generación del archivo técnico y coincidió con otras pruebas del
entorno. Es una observación de esta carga artificial, no una estimación del tiempo
ni del consumo de una película completa con modelos.

Se guardaron `install_script` y `start_skill` en el borrador de configuración del
entorno. No se publicaron: revisar, guardar y publicar desde la configuración del
entorno es un paso del producto. Una nueva tarea y Windows no se han validado por
el mero hecho de guardar esas instrucciones.

## Qué sigue pendiente

1. Preparar y verificar modelos locales reales de comprensión, visión,
   transcripción y voz; no se han instalado componentes en la computadora del
   usuario.
2. Validar una película real de aproximadamente dos horas y revisar su relato,
   giros, desenlace y candidatos. No se ha aportado esa película en esta sesión.
3. Comprensión visual suficiente de acciones sin diálogo y seguimiento continuo
   fiable de personajes y relaciones. El nuevo flujo no pretende haberlos
   resuelto mediante segmentación temporal.
4. Correspondencia semántica de cada frase con sus imágenes y distribución fina
   dentro del párrafo. Evitar repeticiones no proporciona esa correspondencia.
5. Alineación de subtítulos por palabra y evaluación auditiva de pronunciación,
   naturalidad y expresividad de las voces en español.
6. Subtítulos en destacados y mejor encuadre automático con seguimiento de sujetos.
7. Preparación de componentes desde botones, instalador Windows y pruebas de
   estabilidad, recursos y exportaciones largas/4K en Windows.

La aplicación sigue siendo una versión de desarrollo. No se solicita instalarla
en el equipo del usuario ni se declara cumplida la aceptación integral. Antes
del instalador definitivo deben completarse las verificaciones reales anteriores.
