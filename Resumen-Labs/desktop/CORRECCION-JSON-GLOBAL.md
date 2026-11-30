# Corrección de respuestas JSON en la integración global

La captura muestra ocho bloques válidos y reutilizados; el fallo está en la
revisión posterior. El contrato anterior permitía hasta 40 conexiones largas,
12 conflictos y 12 notas con sólo 2400 tokens de respuesta. Reintentar tres
veces la misma petición no corregía ese desequilibrio.

Se implementaron identificadores breves de petición con correspondencia exacta
con las referencias originales, listas y textos acotados y comprobación conjunta
del tamaño de petición, sistema y esquema. Los IDs desconocidos se rechazan;
no se completan ni recortan respuestas JSON para aparentar éxito. El proveedor
detecta `done_reason: length` y conserva el diagnóstico del límite de salida.

Cada auditoría y la selección final se guardan sólo después de validarse. La
recuperación valida de nuevo los resultados; su clave incluye contrato, entrada,
esquema y modelo. El coordinador separa la caché por fuente e identidad del modelo
y no reutiliza esa caché si no dispone de una identidad estable. Se mantiene la
versión 2 de los bloques físicos y semánticos para conservar los ya terminados.

Validación: 47 pruebas específicas aprobadas y compilación correcta. Incluyen
IDs largos, referencias inválidas, límites de respuesta, caché corrupta,
interrupción global y recuperación con los ocho bloques reutilizados. Son
pruebas de contrato y protocolo con respuestas controladas, además del
adaptador HTTP; no certifican comprensión narrativa ni inferencia real con
estas nuevas peticiones. La corrección se incluye en la entrega privada 0.8.1; no se aplica remotamente a la instalación del usuario.

El 404 de «Actualizaciones» era independiente: el canal HTTPS no estaba publicado. La entrega privada 0.8.1 elimina esa dependencia. No hace falta habilitar GitHub Pages ni pagar alojamiento; se aplica el archivo firmado localmente. La instalación del usuario sólo cambia cuando abra la corrección suministrada.
