# Codex Labs · Resumen Labs

Aplicación local para buscar escenas según un guion, revisar y exportar cortes sin audio original, generar la narración y preparar un montaje preliminar.

## Recorrido de la versión 0.11.2

1. Escribir el guion y una búsqueda visual breve por bloque, conservando toda la narración.
2. Importar la película y detectar planos con FFmpeg. La transcripción es opcional.
3. Preparar los modelos gratuitos locales. SigLIP2 crea un índice reutilizable y propone candidatas; Qwen-VL y el verificador textual independiente comprueban las imágenes antes de aceptarlas.
4. Revisar los fotogramas y las escenas. Una frase sin coincidencia queda pendiente: no se rellena con un corte aleatorio.
5. Exportar los cortes **sin audio original**, generar la narración con Piper y unir ambos. También se pueden descargar el guion, WAV y mapa de escenas por separado.

La unión es preliminar: conserva la duración de ambas pistas y puede mantener el último fotograma. La sincronización fina, el personaje y el acabado de la segunda aplicación no están incluidos.

## Instalación y validación

El workflow `windows-installer.yml`, en `instalador-resumen-labs`, prueba la aplicación instalada en Windows. Solo publica un instalador si pasan los controles. Consulta `entregas/validacion-windows.json`: una versión en desarrollo no sustituye una entrega validada.

## Desarrollo

Requiere Node >=22.12, FFmpeg y FFprobe. En `Resumen-Labs`: `npm ci`, `npm run build`, `npm start`. Los modelos se descargan una vez desde «Preparar equipo». No se requiere una API de pago; los modelos locales consumen memoria y tiempo de procesamiento.

- [Montaje por guion](Resumen-Labs/docs/MONTAJE-POR-GUION.md)
- [Herramientas gratuitas](Resumen-Labs/docs/HERRAMIENTAS-GRATUITAS.md)

## Procedencia

Instantánea inicial basada en `e0688d8dd13112ef21c15bd9bb808b0eff940a25` de Resumen Labs, sin historial privado ni películas/proyectos del usuario. El repositorio anterior conserva sus entregas e historial.
