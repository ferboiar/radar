Conectar un router OpenWrt para ver cada intento y bloquear en su cortafuegos.
---
:::figura router Qué pasa con cada conexión que llega, y quién mantiene las listas.

Todo se hace desde el servidor, en la carpeta de Radar, y una sola orden lo deja listo. Cambia `IP_DEL_ROUTER` por la suya.

:::nota Qué routers valen
OpenWrt con `iptables` e `ipset`, hasta la versión 21.02, y los GL.iNet basados en ella. Está probado en un GL.iNet Flint 2 con el firmware 4.11. OpenWrt 22.03 y posteriores usan `nftables` y no sirven para bloquear.
:::

## 1. Comprobar que sirve

Esta orden solo mira. No copia ni cambia nada en el router:

```sh
sh router/enviar.sh root@IP_DEL_ROUTER --comprobar
```
```salida
1. Comprobar el router (no cambia nada)
OK     OpenWrt 21.02, GL.iNet GL-MT6000
OK     iptables v1.8.7 (legacy)
OK     ipset
OK     Procesador aarch64
OK     Espacio: 6633 MB

Este router sirve.
```

Te pide la contraseña del router, la misma de su página de administración. Si falta algo, sale una línea que empieza por `FALTA` con lo que hay que hacer.

## 2. Instalarlo

:::aviso Antes de empezar
Vas a tocar el cortafuegos de tu router. Hazlo conectado a tu red, no desde fuera.
:::

```sh
sh router/enviar.sh root@IP_DEL_ROUTER
```

Vuelve a comprobarlo, te cuenta lo que va a poner y pregunta antes de seguir. Después:

1. Descarga en el servidor el bouncer, el programa de CrowdSec que aplica los bloqueos, y comprueba que es el oficial.
2. Copia los programas a `/root/radar`, con la dirección del servidor y las claves ya puestas.
3. Guarda una copia de la configuración del router en `/root/backup-radar`.
4. Pone las reglas y el servicio, y activa el envío de registros.
5. Mira que el router llegue a Radar.

:::aviso Si ya enviabas los registros a otro sitio
Un router solo puede enviarlos a uno. Si ya lo hacía, la orden te dice adónde antes de cambiarlo.
:::

| Fichero en el router | Para qué |
|---|---|
| `firewall.radar` | Las reglas: anotar y descartar |
| `crowdsec-firewall-bouncer`, `bouncer.yaml` | Recogen y aplican los bloqueos de IP y redes |
| `zones.sh` | Recoge la lista de países y operadores, y las listas públicas que bloqueen ahí |
| `exposure.sh` | Mira qué puertos acepta el router desde Internet |
| `ensure.sh` | Cada cinco minutos repone lo que falte y cuenta a Radar cómo va todo |
| `ensure.conf` | La dirección de tu servidor |

Puedes repetir la orden cuando quieras: para actualizar estos programas o si cambian la dirección del servidor o alguna clave.

## 3. Comprobarlo

En Radar, abre **Ajustes, Sistema, Entradas**, tu router, **Registros**. En «Qué está llegando» debe salir la última línea recibida.

:::consejo Pruébalo tú
Con el móvil sin wifi, abre en el navegador `http://TU_IP_PUBLICA:8022`. No cargará nada, pero en unos segundos verás ese intento en el mapa.
:::

:::pestanas
=== No llega nada
En el router, mira que esté enviando y que la regla exista:

```sh En el router
uci get system.@system[0].log_ip
iptables -S input_wan_rule | grep RADAR-IN
```

En el servidor, mira si el colector lo está rechazando:

```sh
docker logs --tail 20 radar
```
=== Llega, pero lo rechaza
En los **Registros** de tu router, en Ajustes, sale quién envía y a quién se rechaza. Pulsa **Admitir** en la que falte. En algunos sistemas Docker cambia el origen y la que llega es la de su puerta de enlace, como `172.20.0.1`.
=== Llega, pero no bloquea
```sh En el router
/etc/init.d/radar-bouncer status
logread | grep -i bouncer | tail
ipset list radar-block | head
```

Un error 403 indica que la clave no es la buena. Repite `sh router/enviar.sh` desde el servidor.
:::

## Lo que nunca se corta

Las reglas del router dejan pasar siempre a las redes privadas y a Tailscale, aunque alguna acabara en la lista. Es una segunda red de seguridad, aparte de «Nunca bloquear», para que no te quedes sin acceso a tu propio router.

Los países y operadores solo cortan conexiones **nuevas que empiezan fuera**. Si abres una web alojada en un país que has bloqueado, sigue funcionando.

## Al actualizar el firmware

:::pestanas
=== Conservando la configuración
No hay que hacer nada. La carpeta de Radar y las tareas programadas se conservan, y `ensure.sh` repone el resto en cinco minutos.
=== Sin conservarla
Repite el paso 2. Las claves siguen en el servidor.
:::

## Otros routers

Si no es OpenWrt pero puede enviar registros por syslog, configúralo para mandarlos a la IP del servidor, puerto 1514. En **Registros** de esa entrada se elige:

- **Cómo llegan a Radar**: por la red, TCP o UDP, o desde un fichero de la carpeta `entrada`.
- **Marca de los intentos**: el texto que tu regla pone en cada línea. Por defecto, `RADAR-IN`.
- **Hora de los registros**: la zona del reloj del router.
