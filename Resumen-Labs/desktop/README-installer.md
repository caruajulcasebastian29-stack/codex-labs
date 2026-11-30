Resumen Labs se entrega al usuario mediante un único archivo: **ResumenLabs-Instalar.exe**. El ZIP del código fuente y sus carpetas no son un instalador. El usuario abre el EXE, elige su carpeta, espera la preparación y abre el acceso directo del escritorio. No necesita Node, Python, una terminal ni comandos.

El asistente contiene la aplicación compilada y los scripts locales de preparación. Descarga Node y FFmpeg de versiones fijadas en `runtime-catalog.json`, con HTTPS y SHA256 antes de extraer o ejecutar. Si falta Microsoft Visual C++ x64, descarga el redistribuible oficial fijado, comprueba también su firma de Microsoft y solicita el permiso normal de Windows para ese requisito. Puede ser necesario reiniciar Windows y volver a ejecutar el asistente. La aplicación se instala para el usuario actual; no cambia el PATH ni necesita descargar el proyecto desde un repositorio privado.

La interfaz del asistente está en español, muestra la etapa y el progreso, permite reintentar un error y espera una cancelación segura antes de cerrarse. Las descargas completas comprobadas quedan en `%LOCALAPPDATA%\ResumenLabs\InstallerCache`. El estado terminal, sin credenciales, se conserva en `last-install.ini` en esa carpeta. Una cancelación espera la operación en curso; una extracción o el componente de Microsoft pueden tardar en detenerse. Un segundo asistente no puede modificar simultáneamente la misma instalación.

La instalación habitual es `%LOCALAPPDATA%\Programs\Resumen Labs`. Los proyectos, modelos, voces y ajustes están en `%APPDATA%\ResumenLabs`, separados de los archivos del programa. El acceso directo abre un motor local oculto y el navegador; el icono junto al reloj permite cerrarlo. En la edición 0.9.0, «Preparar lo recomendado» prepara Python, Whisper y las dos voces Piper para el recorrido con una IA externa. Ollama y los modelos locales anteriores se conservan si existen, pero no se descargan para este recorrido. Los modelos no van dentro del instalador pequeño y requieren descargas adicionales, espacio y recursos suficientes. No hay suscripción ni API de pago.

Para actualizar a 0.9.0 se ejecuta únicamente el instalador completo nuevo en la misma ubicación, con la app cerrada. Incluye la actualización del bloque de diálogos de 0.8.10 y la nueva interfaz de siete pasos. No requiere aplicar paquetes intermedios. La instalación conserva los datos de proyectos y modelos; quitar los controles antiguos de la interfaz no elimina esos datos.

Desde 0.9.1, si el motor quedó funcionando aunque se haya cerrado el navegador,
el instalador solicita el cierre mediante el protocolo de la propia instalación
y espera antes de reemplazar archivos. Distingue un launcher real de un proceso
que sólo mencione su ruta. No termina otros procesos Node o PowerShell. Si una
instancia sin controlador no confirma el cierre, detiene la actualización y
explica cómo reiniciar y reintentar, conservando la instalación y los datos.

La desinstalación conserva la carpeta de datos y los archivos adicionales que el usuario hubiera puesto en la raíz de instalación. Antes de borrar comprueba la marca `installation.json`, rechaza enlaces dentro de las carpetas gestionadas y exige cerrar el launcher y motor de esta instalación. No finaliza otros procesos Node ni otros programas. Sólo elimina `app`, `runtimes`, los scripts y marcas gestionados, los accesos directos y el registro de desinstalación. Si quedan archivos manuales, conserva la raíz. No elimina el redistribuible compartido de Microsoft ni la caché de descargas comprobadas.

**Compilación para quienes mantienen el proyecto.** Se necesita Node compatible, las dependencias de desarrollo instaladas y NSIS Unicode 3.11. Desde la raíz del proyecto:

```text
npm run build
node desktop/build-payload.mjs --skip-client-build
node desktop/build-installer.mjs
```

El último comando encuentra `makensis` en PATH, en las carpetas habituales de Windows o en las herramientas del entorno de nube. Se puede seleccionar con `MAKENSIS` o `--makensis <ruta>`. Respeta `NSISDIR` y configura su directorio de recursos cuando encuentra una distribución Linux extraída. Invoca el compilador sin shell, usando las opciones `/D` de Windows o `-D` de Linux. `--out <archivo.exe>` permite elegir otra salida sin sustituir archivos ajenos.

El empaquetador comprueba el SHA256 del ZIP, el contenido real de su manifiesto, la lista permitida de archivos, la versión, el lockfile y el catálogo embebido. No empaqueta `.env`, credenciales, proyectos, cachés, `node_modules` ni el repositorio completo. Rechaza enlaces y modificaciones manuales de un artefacto anterior; el empaquetador del payload también protege modificaciones manuales de su carpeta de salida. Si cambian el catálogo, las dependencias o el código, hay que regenerar el payload. La compilación falla si un archivo de instalación cambia mientras NSIS lo está leyendo.

Antes de incrustarlos, prepara copias temporales UTF-8 con BOM de los scripts PowerShell. Así Windows PowerShell 5.1 interpreta correctamente el español; las fuentes originales y sus huellas permanecen intactas.

Los resultados están en `desktop/dist/ResumenLabs-Instalar.exe`, `.exe.sha256` y `.exe.metadata.json`. El tamaño exacto y las huellas se calculan para cada compilación. Los binarios grandes se descargan después; un EXE pequeño no significa que toda la aplicación instalada ocupe ese tamaño. La metadata comprueba las cabeceras MZ/PE y declara explícitamente que compilar no equivale a ejecutar en Windows ni a validar la calidad narrativa.

Para validación automática, `/S /D=C:\ruta con espacios\Resumen Labs` instala sin abrir el navegador; `/D` debe ser el último argumento y su valor no se rodea de comillas según la sintaxis de NSIS. Devuelve 0 al terminar correctamente, 2 al cancelar y 1 ante un error. `uninstall.exe /S` desinstala con las mismas comprobaciones de propiedad. `desktop/test-windows.ps1` y el flujo de Windows deben comprobar instalación, rutas privadas, motor, procesamiento real, reinstalación, conservación de datos y desinstalación antes de publicar un instalador como probado.

**Estado y límites.** La compilación Linux de un EXE y el análisis sintáctico de PowerShell son verificaciones técnicas. La ejecución real en Windows se registra por separado. El instalador de Resumen Labs no está firmado con un certificado comercial; no se debe presentar como editor verificado. El procesamiento automático de bloques y las pruebas con video sintético no demuestran todavía una narración atractiva de una película completa. La validación de modelos reales, estabilidad de películas largas, naturalidad de voz, encuadre vertical y sincronización narrativa sigue el plan de validación de la aplicación.
