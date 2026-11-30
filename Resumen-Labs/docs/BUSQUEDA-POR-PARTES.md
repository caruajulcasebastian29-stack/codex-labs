# Búsqueda de imágenes por partes (corrección del 27 nov 2026)

La sincronización se detenía con «El motor local no pudo responder (HTTP 500)» o
dejaba de avanzar en la búsqueda de imágenes. Para cada frase se comprobaban
todas las escenas de la película (592 en el caso real, con 4–8 lecturas del
modelo visual por escena) sin descargar nunca el modelo; Ollama terminaba
fallando tras miles de lecturas seguidas.

- Cada frase revisa sólo las 12 escenas mejor clasificadas (primero las del
  tramo de diálogo de origen). Si ninguna se verifica, la frase queda pendiente
  para elegirla en la revisión; nunca se rellena con otra escena. Los descartes
  guardados por versiones anteriores siguen siendo válidos.
- Los guiones de 40 frases o más se buscan en dos partes. La parte 1 termina en
  una pausa guardada (estado `paused`) y libera el modelo; «Continuar con la
  parte 2» reutiliza todas las coincidencias y descartes guardados.
- El modelo visual se descarga cada 24 comprobaciones, igual que en el estudio.
- Un error recuperable de Ollama (HTTP 5xx, corte, tiempo agotado) libera el
  modelo, espera y reintenta una vez; el candidato no se guarda como descarte.
  Tras 4 candidatos seguidos perdidos por el motor se detiene con un mensaje
  claro y conserva todo el avance.
- El error HTTP de Ollama muestra la causa real a partir de su campo JSON
  `error` (proceso del modelo cerrado, falta de memoria), sin incluir otros
  contenidos de la respuesta.

Ajustes en `SEARCH_LIMITS` (`server/src/synchronization.ts`); pruebas en
`tests/synchronization-limits.test.ts`.
