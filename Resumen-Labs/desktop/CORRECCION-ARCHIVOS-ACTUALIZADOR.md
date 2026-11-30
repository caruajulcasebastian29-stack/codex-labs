# Reparación de archivos auxiliares del actualizador

La captura del usuario muestra que no existe `apply-update.ps1` bajo la ruta registrada `D:\Resumen Labs`. El actualizador privado anterior comprobaba ese archivo antes de detectar el proceso en ejecución y dependía de que ya estuviera instalado. Ese ejecutable no podía reparar una instalación incompleta; las pruebas anteriores usaban una base completa.

La revisión 2 del ejecutable de actualización incorpora el trabajador y el verificador local, junto con sus hashes, y verifica primero el paquete firmado usando el verificador incorporado. Después restaura únicamente los archivos auxiliares ausentes. Los archivos existentes, herramientas, modelos y proyectos se conservan. No descarga herramientas ni modelos.

La búsqueda prioriza el motor local después de contrastar su registro de ejecución, PID, ejecutable Node, inicio del proceso, comando del lanzador y propietario del puerto. Esto permite ignorar una ruta obsoleta del registro de Windows sin recorrer discos ni elegir carpetas al azar. Si no hay motor iniciado, sólo puede arrancar una instalación registrada compatible y volver a verificar su propiedad.

Aplicar la misma corrección a una aplicación ya actualizada comprueba y repara los auxiliares si faltan, sin reemplazar el motor sano ni reiniciarlo. La interfaz normal abre el estudio local una vez comprobado el resultado. La revisión no cambia el paquete de aplicación 0.8.1 firmado ni el contrato de los bloques guardados.

Validación local: compilación NSIS, análisis de sintaxis PowerShell y 15 pruebas de paquetes/firmas. Windows aprobó once comprobaciones, incluidos los cuatro escenarios reales: instalación intacta, trabajador ausente, trabajador y verificador ausentes con registro obsoleto y aplicación ya actualizada. No se repiten inferencias ni se certifica una película completa.

Fuente del reparador: `b5d4015e0e1dadae7c34f70077ffb028cc39f93f`. [Validación de Windows](https://github.com/Jhonneyri/proyecto-codex/actions/runs/42420830923). Archivo probado: 714819 bytes, SHA256 `265c42ad88f69a021a95f25a5407da3af311fef35cd90a071d2d6f8f11109957`. [Descarga directa](https://github.com/Jhonneyri/proyecto-codex/raw/a15c69f433423fbd23b008763e9afd6d9046aaaa/entregas/ResumenLabs-Actualizar.exe?download=1). La prueba no se ejecutó remotamente en la computadora del usuario.

## Recuperación del lanzador ausente (revisión 3)

La siguiente captura del usuario permitió identificar también la ausencia de `launch.ps1`. La revisión 2 no reconocía una instalación sin ese lanzador: no cubría ese caso, aunque pasara sus cuatro escenarios anteriores.

La revisión 3 incorpora el lanzador al inventario de reparación y permite su ausencia únicamente durante la identificación inicial para reparar. Mantiene las comprobaciones del marcador, aplicación, versión, Node y rutas ordinarias; un directorio o enlace en lugar del lanzador sigue rechazándose. Antes de restaurar archivos verifica el paquete firmado con el verificador incorporado. Después restaura únicamente los auxiliares ausentes y arranca el lanzador normal, cuya propiedad y conexión se comprueban de nuevo. Los archivos presentes no se sustituyen.

Con la aplicación cerrada usa la misma carpeta de datos del lanzador original: `RESUMEN_DATA_DIR` si está configurada; en otro caso, la carpeta `ResumenLabs` de AppData del usuario. No traslada proyectos ni descarga modelos. La comprobación fría debe probar expresamente el arranque sin lanzador, sin motor y sin registro de proceso; otra comprobación debe borrar ambos scripts con el motor funcionando.

La revisión 3 pasó los seis escenarios y trece comprobaciones de [Windows real](https://github.com/Jhonneyri/proyecto-codex/actions/runs/42429278916). Fuente `ff80cafe88328262f2bfec91fffcb88c0decabd1`, archivo 717825 bytes, SHA256 `af2e9a6f78495780d5ca0c63b62cf45a79c61763eb39fc7505d4351b32511430`. Los dos escenarios nuevos probaron expresamente ambos scripts borrados con el motor detenido y con el motor funcionando.
