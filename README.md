# Codex Labs · Resumen Labs

Aplicación local para preparar cortes de una película, conservar sus diálogos y exportar un montaje base con el guion narrado separado.

## Recorrido

1. Importar la película y reutilizar los diálogos existentes o importar SRT.
2. Detectar cambios de plano, intervalos negros y silencios con FFmpeg, sin Ollama ni servicios de pago.
3. Proponer cortes cronológicos; revisar límites, diálogos parciales y relevancia narrativa.
4. Copiar los diálogos para escribir el guion con una IA externa y guardar la respuesta por separado.
5. Exportar MP4 con audio original, TXT/SRT, guion y mapa de cortes JSON.

La selección es estructural: no garantiza identificar los acontecimientos principales de la trama. El personaje, la nueva voz y el acabado pertenecen a una segunda aplicación futura.

## Instalación y validación

El workflow `windows-installer.yml`, en `instalador-resumen-labs`, construye y prueba el instalador en Windows. Solo publica un instalador cuando pasan los controles. Antes de descargar, consulta `entregas/validacion-windows.json` y la versión/fuente publicadas. Los ejecutables históricos no se trasladaron a este repositorio.

## Desarrollo

Requiere Node >=22.12, FFmpeg y FFprobe. En `Resumen-Labs`: `npm ci`, `npm run build`, `npm start`. Los subtítulos SRT evitan la descarga de modelos de transcripción. No se requieren modelos de comprensión visual.

- [Guía del estudio de cortes](Resumen-Labs/docs/ESTUDIO-DE-CORTES.md)
- [Herramientas y límites](Resumen-Labs/docs/HERRAMIENTAS-GRATUITAS.md)

## Procedencia

Copia de trabajo inicial basada en la fuente `e0688d8dd13112ef21c15bd9bb808b0eff940a25` de Resumen Labs. El repositorio anterior conserva su historial, entregas y respaldos; aquí se publica una nueva instantánea de código, sin su historial privado ni películas/proyectos de usuario.
