Lo que CrowdSec considera un ataque, separado del ruido.
---
Un intento es alguien que prueba un puerto. Una **detección** es un comportamiento: probar muchos puertos, insistir en uno o pedir páginas que solo busca un atacante.

![La lista de detecciones](detecciones.webp 1440x900)

## Usar la lista

La página se abre con las que siguen **Sin bloquear**, que son las que esperan una decisión tuya. Al lado están las **Bloqueadas** y **Todas**.

- Para bloquear una, pulsa **Bloquear** en su fila. Para varias, pulsa cada fila: se marca y queda elegida. Abajo sale una barra con **Bloquear**. Si pulsas otra vez la fila, deja de estar elegida.
- Si tienes varias entradas, la **marca de color** al principio de la fila es la entrada por la que llegó, con el color de su icono. Deja el ratón encima para ver su nombre. Si llegó por varias, la marca tiene varios colores.
- Pulsa el nombre de un operador para ver solo las suyas. También puedes escribir su número en el buscador, como AS3352.

En **Más filtros**:

- **Agrupar** por IP o por operador, para ver si muchas vienen del mismo sitio.
- **Orden**: las más recientes o las que más se repiten.
- **Entrada**, si tienes varias.
- **Qué ha hecho**: un solo tipo de ataque, con su explicación.

## Las reglas propias de Radar

Además de las de CrowdSec, Radar añade tres para lo que llega al router:

| Regla | Salta cuando una IP… |
|---|---|
| Escaneo lento | Prueba muchos puertos distintos a lo largo de horas |
| Insistencia en un puerto | Repite sobre el mismo |
| Puerto sensible | Repite sobre administración remota o bases de datos |

¿Demasiadas detecciones, o demasiado pocas? Los límites se cambian en [Cuándo salta una detección](/manual/proteccion#cuando-salta-una-deteccion).

:::nota Por qué pone «Simulación»
Es lo normal: CrowdSec detecta y Radar decide si bloquear. Está explicado en [Cómo funciona por dentro](/manual/arquitectura#el-camino-de-un-bloqueo).
:::

## Falsos positivos

Si aparece algo tuyo, como un servicio que vigila tus sitios, añádelo a [Nunca bloquear](/manual/proteccion#nunca-bloquear) en vez de ignorarlo.
