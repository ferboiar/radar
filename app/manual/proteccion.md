Que Radar bloquee solo a quien insiste, sin que tú tengas que mirar, y sin bloquearte a ti.
---
:::figura automatico Las tres preguntas antes de bloquear a alguien.

Está en **Ajustes, Protección, Bloqueos**. Viene desactivado: mientras tanto solo se bloquea lo que tú bloquees a mano.

![El bloqueo automático y la lista de lo que nunca se bloquea](proteccion.webp 1440x900)

## Activarlo con cabeza

1. Deja Radar funcionando un par de días sin bloquear nada.
2. Mira en **Detecciones** quién sale. ¿Reconoces alguna IP tuya, del trabajo o de un servicio que uses?
3. Añade esas a «Nunca bloquear».
4. En el bloqueo automático, lee la frase «Si lo activas se bloquearán…»: dice exactamente a quién, con lo que hay ahora.
5. Actívalo y guarda.

## Cuándo bloquear

| Opción | Cuándo usarla |
|---|---|
| A la primera detección | Si no publicas nada o solo entras tú por VPN |
| A la segunda en 24 h | Lo recomendable para empezar |
| A la cuarta en 24 h | Si publicas sitios con visitas de verdad |

La duración va de 4 horas a 1 año. Muchas de estas IP son de conexiones que cambian de dueño, así que 24 horas o 7 días suelen bastar: si vuelve a insistir, se le vuelve a bloquear.

## Alargar el bloqueo a quien repite

Con este interruptor, cada vez que una IP vuelve a caer está más tiempo bloqueada. Empieza por la duración que hayas elegido y sube un escalón por vez:

| Duración elegida | Segunda vez | Tercera | Cuarta | Quinta |
|---|---|---|---|---|
| 4 horas | 24 horas | 7 días | 30 días | 3 meses |
| 24 horas | 7 días | 30 días | 3 meses | 3 meses |
| 7 días | 30 días | 3 meses | 3 meses | 3 meses |
| 30 días | 3 meses | 3 meses | 3 meses | 3 meses |

Nunca pasa de 3 meses ni deja a nadie bloqueado para siempre. Con 1 año no hay nada que alargar, y el interruptor se desactiva.

- Solo cuentan los bloqueos automáticos, también los de antes de activarlo. Los que pones tú, no.
- Si desbloqueas una IP, o la red en la que está, empieza de cero.
- También empieza de cero si pasan 90 días desde que acabó su último bloqueo.

En **Bloqueos** y en la página de la IP, el motivo dice qué vez es: «Automático, 2.ª vez».

En una instalación nueva viene activado. Si ya tenías guardado el bloqueo automático, al actualizar sigue apagado hasta que lo actives tú.

:::nota Si desbloqueas a alguien
Radar no vuelve a bloquearlo por lo que hizo antes. Solo cuentan las detecciones nuevas.
:::

## Cuándo salta una detección

En **Ajustes, Protección, Detección** están los límites de las tres reglas de Radar para tu router.

![Los límites de cada regla](deteccion.webp 1440x900)

| Regla | Al principio salta con | Se descuenta uno cada |
|---|---|---|
| Escaneo lento | Más de 8 puertos distintos | 30 minutos |
| Insistencia en un puerto | Más de 15 intentos al mismo | 5 minutos |
| Puerto sensible | Más de 4 intentos a uno de la lista | 30 minutos |

Piensa en un vaso con un agujero. Cada intento añade una gota y cada cierto tiempo cae una. Si el vaso rebosa, hay detección. Con menos **Intentos** se llena antes; con más minutos en **Descontar uno cada** se vacía más despacio. Debajo de cada regla, Radar escribe en una frase lo que hará con tus números.

En **Puertos** de la última eliges cuáles se vigilan más. Vienen los de administración remota y bases de datos.

:::consejo Cambia una cosa cada vez
Espera un día y mira en **Detecciones** qué ha cambiado. **Volver a los iniciales** deshace todos tus cambios.
:::

Al guardar, CrowdSec comprueba el cambio antes de usarlo. Si no vale, sigue con lo que tenía. La recarga dura unos segundos, y en ellos no analiza registros; lo que estuviera a medio contar empieza de cero.

## Nunca bloquear

Lo que está en esta lista no se bloquea, ni a mano ni de forma automática, en ninguna entrada. Hay dos clases:

- **Detectadas**: tus IP públicas. Radar las encuentra y las sigue cuando cambian. Con la rueda dentada eliges cómo se detecta cada una.
- **Las que añades tú**: IP, rangos o nombres, con una nota para recordar de quién son. Se editan con el lápiz y se quitan con la papelera.

### Solo por un tiempo

En **Hasta cuándo** eliges 1 día, 7 días, 30 días o siempre. Cada entrada dice hasta qué día y hora vale.

Cuando caduca, Radar la quita de la lista y lo apunta en el historial de Bloqueos. Lo que se detectó mientras estaba protegida no cuenta: para bloquearla tiene que volver a caer.

### Por nombre

Sirve para alguien cuya IP cambia, como otra casa con DNS dinámico. Escribe su nombre, por ejemplo `casa.ejemplo.net`, y Radar protege la IP que tenga en cada momento:

- Lo consulta cada 5 minutos. Si la IP cambia, protege la nueva, deja de proteger la anterior y lo apunta en el historial. Si la nueva estaba bloqueada, la desbloquea.
- Si el DNS falla, sigue valiendo la última IP conocida, y la entrada dice de cuándo es.
- Solo vale si lleva a direcciones IPv4 de Internet, y a 4 como máximo.

:::aviso Usa solo nombres que controles tú o alguien de confianza
Quien maneja un nombre decide qué IP no se bloquea nunca. No pongas el de una web ni el de un servicio compartido: protegerías también a otros que usan esas mismas direcciones.
:::

### Las que ya vienen puestas

En una instalación nueva están ya las tres redes privadas:

| Rango | Quién lo usa |
|---|---|
| `192.168.0.0/16` | Casi todas las redes domésticas |
| `10.0.0.0/8` | Redes de empresa y algunos routers |
| `172.16.0.0/12` | Docker, entre otros |

Se pueden quitar, pero no hay motivo para hacerlo salvo que quieras poder bloquear un equipo de tu propia red.

:::consejo Si usas Tailscale
Añade `100.64.0.0/10` con la nota «Tailscale». Si algún día dejas de usarlo, quítala.
:::

## Reputación

En **Ajustes, Protección, Reputación** puedes añadir claves gratuitas de AbuseIPDB y VirusTotal. La página de cada IP dirá más cosas de ella. No afecta a los bloqueos.
