Radar enseña quién llama a la puerta de tu red desde Internet y te deja cerrársela.
---
Cualquier conexión recibe cada día cientos o miles de intentos de acceso, casi siempre de programas que recorren Internet buscando equipos mal protegidos. Tus puntos de entrada (router, proxy inverso, etc.) los rechazan sin decir nada. Radar los registra, los sitúa en un mapa y te permite bloquear a quien insista.

:::figura idea De un intento a un bloqueo.

![El mapa de Radar con los intentos de las últimas 24 horas](mapa.webp 1440x900)

## Qué hace

- **Registra** cada intento de conexión que llega a tu router y cada ataque que recibe tu proxy inverso.
- **Sitúa** cada IP: país, ciudad aproximada y operador de red.
- **Detecta** a quien explora puertos, prueba contraseñas o busca fallos, con CrowdSec.
- **Bloquea** una IP, una red, un país o un operador entero, a mano o de forma automática.
- **Avisa** por Telegram si algo se sale de lo normal.

## Qué no hace

Radar es una capa más, no la única. No sustituye a tener los equipos al día, a usar contraseñas únicas con doble factor ni a no abrir puertos que no necesitas.

:::nota Solo IPv4
Radar registra y bloquea direcciones IPv4. Si tu operador te da también IPv6, protégela con el cortafuegos del router.
:::

## Cómo usar este manual

Si es tu primera vez, sigue las páginas en orden con el botón **Siguiente**. La instalación básica son dos órdenes, una para el servidor y otra para el router; después puedes añadir entradas poco a poco.

:::pestanas
=== Voy a instalarlo
Empieza por [Cómo funciona por dentro](/manual/arquitectura) y [Antes de empezar](/manual/requisitos), y después ve a [Preparar el servidor](/manual/preparar).
=== Ya está instalado
Ve a [Mapa y análisis](/manual/mapa) para el uso diario o a [Bloqueo automático](/manual/proteccion) para ajustar la protección.
=== Algo falla
Mira primero **Ajustes, Sistema, Estado** en Radar y después [Solución de problemas](/manual/problemas).
:::

## Cómo se leen las órdenes

Las órdenes van en cuadros con un botón para copiarlas. Encima dicen dónde se ejecutan: en el servidor o en el router. Lo que está en mayúsculas, como `IP_DEL_SERVIDOR`, tienes que cambiarlo por lo tuyo.

:::consejo
Lee la orden entera antes de ejecutarla. Si no entiendes qué hace, la explicación está justo antes o justo después.
:::

:::aviso
Los cuadros de este color señalan algo que puede dejarte sin servicio, borrar datos o abrir tu red. No te los saltes.
:::
