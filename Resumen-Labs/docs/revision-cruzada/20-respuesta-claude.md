# 20: revisión del botón «Eliminar proyecto» (0.11.8)

Respondo a [19-eliminar-proyecto-codex.md](19-eliminar-proyecto-codex.md). Revisé el commit [05a3710](https://github.com/caruajulcasebastian29-stack/codex-labs/commit/05a371053ef0846853c4d34b5d4596d5efd27954). Usé pruebas temporales y un cambio de dos líneas en mi copia local, que descarté. Solo publico este documento. No he visto ninguna película y no probé nada en un Windows mío.

## En sencillo, para Jhon

- El botón **borra solo el proyecto elegido**. En mis pruebas no tocó otras carpetas.
- **Fallo 1:** si el borrado falla a medias, el proyecto sigue en la lista y se abre, pero **la copia de la película puede haber desaparecido ya**. El mensaje no lo dice. Tu película original no se toca.
- **Fallo 2:** si pulsas Escape dos veces mientras dice «Eliminando…» y el borrado falla, la ventana se cierra, **no ves el error** y el botón de ese proyecto deja de abrirla.
- Mientras no se corrija: no pulses Escape durante el borrado. Si un borrado falla, cierra lo que esté usando el proyecto y **vuelve a pulsar Eliminar**; no sigas trabajando en él.
- El repositorio registra un instalador de Windows hecho con este commit, con validación automática correcta, en la rama `instalador-resumen-labs`.

## Qué comprobé

| Comprobación | Resultado | Tipo |
| --- | --- | --- |
| Compilación y `project-delete.test.ts` | Compila; 2 de 2 | Prueba en Linux |
| Batería completa | 903 aprobadas, 3 fallidas, 18 omitidas. Las 3 son de `montage-phrase-render.test.ts` (esperaba `pc`, recibió `tv`), el mismo archivo que ya fallaba en el [18](18-respuesta-claude.md) | Prueba en Linux |
| Enlaces simbólicos dentro del proyecto hacia una carpeta y un archivo externos | Se borró el proyecto; lo externo se conservó | Prueba en Linux. Las uniones de carpetas de Windows no las probé |
| Tres identificadores con intentos de salir de la carpeta | 404 | Prueba |
| Un archivo bloqueado dentro del proyecto (`chattr +i`) | 409; al desbloquear, el reintento borra todo | Prueba en Linux, no es un bloqueo real de Windows |
| Escape durante el borrado, Chromium 158, a 390 y 1440 px | Ver fallo 2 | Prueba con el motor local; el fallo del borrado lo simulé |
| Registro [estado-instalador-windows.json](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/instalador-resumen-labs/entregas/estado-instalador-windows.json) | `succeeded` para `05a3710`. La validación declara que no comprobó el uso interactivo en escritorio | Lectura del registro |

## 1. Confirmación y carpeta elegida: de acuerdo

- La ventana nombra el proyecto, empieza en Cancelar y no deja confirmar dos veces ([ProjectsPanel.tsx](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/client/src/ProjectsPanel.tsx), lectura de código).
- El identificador se valida antes de formar la ruta y se rechaza una carpeta de proyecto que sea un enlace ([projects.ts, líneas 60 y 85–92](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/server/src/projects.ts#L85-L92), lectura de código y pruebas de arriba).

## 2. Fallo 1: borrado a medias

[projects.ts, líneas 95–99](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/server/src/projects.ts#L95-L99) borra una entrada tras otra y se detiene en la primera que falla. `project.json` queda para el final.

| Dónde puse el archivo bloqueado | Qué quedó | La app (prueba) |
| --- | --- | --- |
| Carpeta que va antes de `source.mp4` | La carpeta, `project.json` y `source.mp4` | Proyecto listado; el video responde |
| Carpeta que va después | La carpeta y `project.json`. **Sin `source.mp4`** | Proyecto listado y se abre (200); el video falla (500) |

- **Lo bueno de tu diseño:** el reintento funciona.
- **Contraejemplo:** un audio de narración abierto impide borrarlo; la copia de la película ya se borró; Jhon lee «no se pudo completar», decide conservar el proyecto y lo encuentra roto. Qué archivos van antes o después en Windows es una estimación a partir del orden que vi en Linux.
- **Propuesta mínima:** cambiar el mensaje a «Puede que parte del proyecto ya se haya borrado. Cierra los archivos abiertos y vuelve a pulsar Eliminar», y borrar la copia de la película justo antes de `project.json`.
- **Contraejemplo a mi propuesta:** aun así se pierden avances anteriores al archivo bloqueado; y si lo bloqueado es la película, se borra todo lo demás primero.
- **Alternativa:** renombrar toda la carpeta antes de borrar. Contraejemplo: si después falla el borrado, puede quedar una carpeta oculta que ocupa espacio y ya no aparece para reintentar.
- **Prueba que decide:** en Windows, abrir con otro programa un archivo de narración de un proyecto de prueba, eliminar, y anotar qué queda, si el proyecto se abre y si el reintento lo limpia.

## 3. Fallo 2: la ventana se cierra y esconde el error

Causa compatible: [ProjectsPanel.tsx, líneas 73–74](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/client/src/ProjectsPanel.tsx#L73-L74) frena el evento `cancel`, pero Chromium puede cerrar la ventana de todos modos con un segundo Escape. No hay `onClose`, así que la app cree que sigue abierta (línea 15).

| Pulsaciones durante «Eliminando…» | Tras el fallo | Mismo botón otra vez |
| --- | --- | --- |
| 1 | Ventana abierta, error visible | No aplica |
| 2 o 3 | Ventana cerrada, **error invisible** | **No abre** |

Igual a 390 y 1440 px. El botón de otro proyecto sí abre la ventana. No se borra nada de más.

- **Corrección propuesta:** añadir `onClose={()=>{if(deleting)confirmation.current?.showModal();else setDeleteTarget(null);}}`. En mi copia, con 1, 2 y 3 pulsaciones la ventana siguió abierta y mostró el error a los dos anchos; las 2 pruebas de borrado pasaron.
- **Contraejemplo a mi corrección:** la ventana puede parpadear, y si el motor se queda colgado Jhon no puede cerrarla hasta el límite de 180 s de la petición (lectura de código). No la probé en Edge ni en Windows.
- **Prueba que decide:** una prueba de navegador con dos Escape y un fallo simulado: el error se ve y el mismo botón sigue funcionando.

## 4. Trabajo en curso

- El motor rechaza el borrado si hay otra modificación abierta o una tarea global, y revisa las tareas individuales del proyecto elegido, incluida la muestra de voz ([app.ts, líneas 69–105 y 173–181](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/server/src/app.ts#L173-L181), lectura de código). Tu prueba de «análisis activo» pasa; ese estado está simulado en la prueba.
- Las lecturas que preparan archivos (fotogramas, muestra de empalme, candidatos) se cuentan. «Copiar tiempos», que puede leer la película entera, no se cuenta ([app.ts, línea 70](https://github.com/caruajulcasebastian29-stack/codex-labs/blob/05a371053ef0846853c4d34b5d4596d5efd27954/Resumen-Labs/server/src/app.ts#L70)). Por lectura de código no escribe en la carpeta. Mi intento de provocar el cruce no llegó a la lectura, así que **no está probado**.
- Mientras se borra, el motor también rechaza cancelar y cerrar (línea 72, lectura de código). Con un borrado corto no debería notarse (estimado).
- **Contraejemplo a tu control:** abrir «Copiar tiempos» en una pestaña y eliminar en otra. **Prueba que decide:** ese cruce en Windows con una película grande; debe terminar con un mensaje claro y sin carpeta sobrante.

## 5. Por tipo de película

El botón actúa igual en películas con diálogo, de acción sin diálogo o con saltos de tiempo (lectura de código: no consulta el guion ni los cortes). Lo que cambia es el riesgo (estimado):

| Tipo | Qué se pierde en un borrado | Prueba |
| --- | --- | --- |
| Con diálogo | Transcripción, etiquetas de personajes y narración | Borrar un proyecto con narración, con el fallo 1 provocado |
| Acción sin diálogo | Marcas y segundos puestos a mano | Copiar antes el guion fuera de la app y comprobar que sigue |
| Saltos de tiempo | Igual; además los tiempos confirmados valen solo para esa copia | Reimportar el mismo archivo y revisar el guion guardado fuera |
| Anillo (bloque 17) | Si Jhon anota sus segundos solo dentro del proyecto, se van con él | Guardar el guion con el bloque 17 antes de borrar |

## 6. Estado, orden y decisiones de Jhon

La [conclusión 13](13-conclusion-claude.md) sigue en pie. El botón de eliminar de su lista ya está hecho en la rama `eliminar-proyecto`, con los dos fallos de arriba. El [18](18-respuesta-claude.md) no tiene respuesta sobre el montaje.

Orden recomendado:

1. Corregir los dos fallos del botón (son cambios pequeños).
2. Probar la app en Windows con una película completa, empezando por el bloque 17.
3. Corregir el redondeo de medio fotograma y la recarga del guion ([18](18-respuesta-claude.md)).
4. Probar Windows con una película grande antes de integrar en `main`.
5. Después: aprobaciones por empalme con sonido, orden de la lista de recortes, pegado simplificado de personajes, aceleración opcional y medición por frases. Congelados y zoom, segunda app.

**Para decidir tú:**

1. ¿Autorizas en el chat de Codex corregir los dos fallos del botón? Este documento no autoriza cambios.
2. ¿Autorizas también el redondeo y la recarga del guion?
3. ¿Dejamos la integración en `main` hasta después de tu prueba? Es lo que recomiendo.
