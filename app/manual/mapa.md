La página principal: quién llama ahora, desde dónde y a qué puertas.
---
![La página principal](mapa.webp 1440x900)

## Lo primero que dice

Arriba, una frase resume si hay algo de lo que ocuparse:

| Lo que ves | Qué significa |
|---|---|
| Un visto verde | Nada ha llegado a un puerto abierto, o tu router no acepta conexiones de Internet |
| Una «i» roja | Han llegado intentos a un puerto abierto. No quiere decir que hayan entrado: ese servicio les ha contestado, y conviene que esté al día y bien protegido |
| Una exclamación ámbar | Algo ha dejado de funcionar, y dice qué |

Los intentos a un puerto abierto incluyen los tuyos cuando te conectas desde fuera, por ejemplo por VPN. «Sin recuento» quiere decir que el router acepta esas conexiones antes de anotarlas, así que Radar no las ve.

## Leer el mapa

- Cada **punto** es una IP. Cuanto más grande, más intentos.
- Un punto **con un número** reúne varias IP cercanas. Púlsalo para acercarte.
- Un punto **vacío y tachado** ya está bloqueado.
- Las **líneas** que se mueven van de cada origen a tu entrada. Se apagan con el botón **Trayectorias**, el del arco.

:::nota La ubicación es aproximada
Suele acertar el país y a menudo la ciudad, pero indica dónde está registrada la red, no una casa. Un atacante puede además usar equipos de otros.
:::

## Filtrar

Pulsa un puerto, un país o un operador de las listas de abajo y toda la página se limita a él. Los filtros activos salen arriba; quítalos con la equis. El periodo, de 1 hora a todo, está a la izquierda.

**Pausar** congela los datos y la animación para mirar con calma.

## Las listas de la página

| Apartado | Qué responde |
|---|---|
| Exposición | Qué puertos acepta tu router desde Internet y cuántos los buscan |
| Qué ha cambiado | Novedades frente al periodo anterior |
| Cuándo llegan | Intentos por hora o por día |
| IP más insistentes, puertos, países y operadores | Quién y a qué |
| Últimos intentos | Uno por uno |

:::aviso Mira «Exposición» a menudo
Si sale un puerto que no recuerdas haber abierto, averigua qué equipo es antes que cualquier otra cosa.
:::

## Análisis

En **Análisis** está el mapa de calor por horas y días de la semana, y la comparación de un periodo con el anterior.

![El mapa de calor de Análisis](analisis.webp 1440x900)

Un barrido constante a todas horas es ruido de fondo. Un grupo de horas muy marcado suele ser un mismo programa.

## En el móvil

Funciona igual en una pantalla pequeña: las listas pasan a una columna y los filtros quedan arriba.

![Radar en el móvil](movil.webp 390x844)
