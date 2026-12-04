# Codex Labs · Resumen Labs

Aplicación local para montar escenas a partir de los diálogos de una película y preparar una versión narrada.

## Recorrido de la versión 0.11.6

1. Inserta una película o abre un proyecto guardado.
2. Extrae y copia los diálogos con sus tiempos y envíalos a la IA.
3. Pega los diálogos con personajes, conservando IDs, tiempos y palabras.
4. Copia los diálogos ya ordenados para pedir la narración y pega los bloques que cite la IA.
5. Revisa los intervalos y exporta los cortes.
6. Genera la narración con Piper y descarga el montaje, el WAV y el mapa de tiempos. Los bloques marcados conservan el audio original en el montaje final.

La opción «Guion libre con búsqueda visual» sigue disponible para guiones sin referencias de diálogo.

## Instalación y validación

El workflow `windows-installer.yml`, en `instalador-resumen-labs`, prueba la aplicación instalada en Windows. Solo publica un instalador si pasan los controles. Consulta `entregas/validacion-windows.json`: una versión en desarrollo no sustituye una entrega validada.

## Desarrollo

Requiere Node >=22.12, FFmpeg y FFprobe. En `Resumen-Labs`: `npm ci`, `npm run build`, `npm start`. Los modelos se descargan una vez desde «Preparar equipo». No se requiere una API de pago; los modelos locales consumen memoria y tiempo de procesamiento.

- [Montaje por guion](Resumen-Labs/docs/MONTAJE-POR-GUION.md)
- [Herramientas gratuitas](Resumen-Labs/docs/HERRAMIENTAS-GRATUITAS.md)

## Procedencia

Instantánea inicial basada en `e0688d8dd13112ef21c15bd9bb808b0eff940a25` de Resumen Labs, sin historial privado ni películas/proyectos del usuario. El repositorio anterior conserva sus entregas e historial.
