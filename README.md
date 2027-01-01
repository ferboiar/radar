# Radar

[![Pruebas](https://github.com/ferboiar/radar/actions/workflows/pruebas.yml/badge.svg)](https://github.com/ferboiar/radar/actions/workflows/pruebas.yml)
[![Licencia: AGPL-3.0](https://img.shields.io/badge/licencia-AGPL--3.0-blue)](LICENSE)

**Quién intenta entrar en tu red desde Internet, en un mapa, y un botón para cerrarle la puerta.**

Cualquier conexión recibe cada día cientos o miles de intentos de acceso. Tu router los rechaza sin decir nada. Radar los registra, averigua de dónde vienen y te deja bloquear a quien insista. Funciona en tu propio servidor, sin cuentas ni servicios de pago.

![El mapa de Radar: 226 intentos han llegado a 2 puertos abiertos, de 25.753 recibidos desde 96 países en 24 horas, con líneas desde cada origen](app/public/capturas/mapa.webp)

## Qué hace

- **Registra** cada intento que llega a tu router OpenWrt y cada ataque a los sitios de tu proxy inverso.
- **Sitúa** cada IP: país, ciudad aproximada, operador y reputación.
- **Detecta** a quien explora puertos, prueba contraseñas o busca fallos, con [CrowdSec](https://www.crowdsec.net).
- **Bloquea** una IP, una red, un operador o un país entero, a mano o de forma automática. También con listas públicas.
- **Avisa** por Telegram si algo se sale de lo normal.
- **Guarda** copias de seguridad en tu servidor, en otro equipo de la red o en la nube.

Todo se configura desde la web, sin editar ficheros.

| Detecciones | Bloqueos |
|---|---|
| ![Las IP detectadas que siguen sin bloquear, con lo que ha hecho cada una y dos elegidas para bloquearlas a la vez](app/public/capturas/detecciones.webp) | ![Lo que está bloqueado, agrupado en listas públicas, operadores e IP, y el formulario para añadir otro bloqueo](app/public/capturas/bloqueos.webp) |

| Análisis | Ficha de una IP |
|---|---|
| ![Mapa de calor con los intentos por día de la semana y hora, y lo que ha cambiado desde el día anterior](app/public/capturas/analisis.webp) | ![Ficha de una IP con sus intentos, su reputación y su operador](app/public/capturas/ficha-ip.webp) |

<sub>Las IP, los operadores y la ubicación de las capturas son inventados. Geolocalización: [DB-IP](https://db-ip.com).</sub>

## ¿Me sirve?

Necesitas un **servidor siempre encendido con Docker** (un NAS, un miniordenador o cualquier Linux de 64 bits), con 1 GB de memoria libre y 5 GB de disco. Y al menos una de estas entradas:

| Lo que tienes | Ver | Bloquear |
|---|:-:|:-:|
| Router **OpenWrt con `iptables`** (hasta la 21.02, y muchos GL.iNet) | Sí | Sí |
| Router OpenWrt con `nftables` (22.03 o posterior) | Sí | No |
| Nginx Proxy Manager (imagen `jlesage/nginx-proxy-manager`) | Sí | Sí |
| Traefik, Caddy, HAProxy, nginx, Apache o Zoraxy | Sí | No |

Se ha hecho y probado con un GL.iNet Flint 2. Si tienes otro equipo, cuéntalo en una [petición de mejora](https://github.com/ferboiar/radar/issues/new/choose).

Conviene saber que Radar está solo en español, que registra y bloquea IPv4 pero no IPv6, y que es para tu red local: no abras sus puertos a Internet.

## Instalar

En el servidor:

```sh
git clone https://github.com/ferboiar/radar.git
cd radar
sh instalar.sh
```

Pregunta lo mínimo, crea las claves y termina con la dirección de la web y un código para entrar. Al abrirla, Radar te guía según lo que tengas.

Para conectar un router OpenWrt, primero mira si sirve, sin cambiar nada, y después instala lo necesario:

```sh
sh router/enviar.sh root@IP_DEL_ROUTER --comprobar
sh router/enviar.sh root@IP_DEL_ROUTER
```

## Manual

**[ferboiar.github.io/radar](https://ferboiar.github.io/radar/)**: la instalación paso a paso, cada ajuste, el uso diario, cómo actualizar, los problemas más comunes y cómo quitarlo.

Es el mismo que lleva Radar dentro, en la rueda dentada, **Manual**.

## Cómo funciona

```mermaid
flowchart LR
  I((Internet)) --> R[Router]
  I --> P[Proxy inverso]
  R -- cada intento --> A[Radar]
  A -- registros --> C[CrowdSec]
  P -- registros --> C
  C -- detecciones --> A
  A -- a quién bloquear --> R
  A -- a quién bloquear --> P
```

Son dos contenedores, `radar` y `crowdsec`, más dos opcionales: una base de datos PostgreSQL, si no tienes otra, y la consola de CrowdSec. En el router, unos pequeños programas cortan el paso y reponen lo que se pierda al reiniciar.

Radar es una capa más, no la única: no sustituye a tener los equipos al día ni a no abrir puertos que no necesitas.

## Ayuda y colaboración

- [Avisar de un fallo o pedir una mejora](https://github.com/ferboiar/radar/issues/new/choose)
- [Comunicar un problema de seguridad](SECURITY.md), en privado
- [Cambiar el código](CONTRIBUTING.md): cómo está hecho por dentro y cómo probarlo

## Licencia

Copyright (C) 2026 ferboiar

Radar es software libre: puedes redistribuirlo y modificarlo según la [GNU Affero General Public License](LICENSE), versión 3 o, si lo prefieres, cualquiera posterior, publicada por la Free Software Foundation. Se ofrece sin ninguna garantía, ni siquiera la de que sirva para un fin concreto.

Si dejas que otros usen por la red una versión cambiada, tienes que darles su código. El enlace que lo hace está en `app/public/components.js`.

Lo que Radar usa de otras personas conserva su licencia: está en [avisos de terceros](app/public/avisos.txt).
