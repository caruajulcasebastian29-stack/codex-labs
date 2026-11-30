# Paquete interno del instalador

`build-payload.mjs` genera la interfaz compilada, el servidor JavaScript con sus
dependencias incluidas y los ayudantes de Python. No incorpora Node, FFmpeg,
Python, modelos, películas, configuraciones personales ni entornos virtuales.
El instalador debe preparar las herramientas antes de iniciar el servidor.
También copia los ayudantes de `server/powershell/`, los locks de requisitos
Python y `desktop/runtime-catalog.json` cuando existen en el proyecto. Estos
recursos deben estar presentes antes de compilar la entrega del instalador.

Para el proceso de compilación de desarrollo:

```sh
node desktop/build-payload.mjs
```

La salida predeterminada es `desktop/dist/payload/` y
`desktop/dist/ResumenLabs-payload.zip`, acompañada de SHA-256. `--out` y `--zip`
permiten elegir otras rutas. `--skip-client-build` reutiliza una interfaz ya
compilada; se debe reconstruir la interfaz para la entrega final.

El punto de entrada de ejecución es `server/src/main.mjs`. La estructura conserva
las rutas de `dist/` y `server/python/` que usa el motor. No requiere `npm`, `tsx`
ni una carpeta `node_modules` al ejecutar el paquete. El instalador debe
proporcionar Node 22.12 o superior y las rutas de las herramientas externas.

El manifiesto del paquete enumera los archivos con tamaño y SHA-256; el ZIP es
determinista y no usa fechas del equipo de compilación. Esto verifica identidad
del artefacto; no sustituye firmas de publicación ni pruebas de Windows.

La prueba `desktop-payload.test.ts` inicia el servidor desde una carpeta temporal
sin dependencias de desarrollo, comprueba interfaz y API y genera un MP4 real.
Ejecutarla en Linux no demuestra todavía instalación o funcionamiento en Windows.
