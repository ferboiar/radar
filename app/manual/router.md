Conectar un router OpenWrt para ver cada intento y bloquear en su cortafuegos.
---
:::figura router Qué pasa con cada conexión que llega, y quién mantiene las listas.

:::aviso Antes de empezar
Vas a tocar el cortafuegos de tu router. Hazlo conectado por cable a tu red, no desde fuera, y guarda antes una copia de su configuración.
:::

```sh En el router
mkdir -p /root/backup-radar && sysupgrade -b /root/backup-radar/antes-de-radar.tar.gz
```

## 1. Copiar los ficheros

Todo se hace desde la carpeta de Radar, en el servidor. Primero descarga el bouncer, el programa de CrowdSec que aplica los bloqueos:

```sh
U=https://github.com/crowdsecurity/cs-firewall-bouncer/releases/download/v0.0.38
curl -fsSL $U/crowdsec-firewall-bouncer-linux-arm64.tgz | tar xzO --wildcards '*/crowdsec-firewall-bouncer' > router/crowdsec-firewall-bouncer
ls -lh router/crowdsec-firewall-bouncer
```

Debe ocupar unos 11 MB. Es para procesadores `aarch64`, los habituales en routers actuales. Si `uname -m` dice otra cosa en el tuyo, elige el de tu procesador en [sus publicaciones](https://github.com/crowdsecurity/cs-firewall-bouncer/releases).

Ahora copia todo al router. Cambia `IP_DEL_ROUTER` por la suya:

```sh
ssh root@IP_DEL_ROUTER mkdir -p /root/radar
scp -O router/* root@IP_DEL_ROUTER:/root/radar/
```

| Fichero | Para qué |
|---|---|
| `firewall.radar` | Las reglas: anotar y descartar |
| `crowdsec-firewall-bouncer` | Recoge los bloqueos de IP y redes |
| `zones.sh` | Recoge la lista de países y operadores, y las listas públicas que bloqueen ahí |
| `exposure.sh` | Mira qué puertos acepta el router desde Internet |
| `ensure.sh` | Repone lo que falte y cuenta a Radar cómo va todo |
| `ensure.conf` | La dirección de tu servidor |

## 2. Decirle dónde está Radar

En el router, escribe la IP de tu servidor. El resto de órdenes usan ese dato:

```sh En el router
cd /root/radar
SERVIDOR=IP_DEL_SERVIDOR
printf 'LOG_IP=%s\nLOG_PORT=1514\n' "$SERVIDOR" > ensure.conf
sed "s#^api_url:.*#api_url: http://$SERVIDOR:8088/#" bouncer.yaml.ejemplo > bouncer.yaml
chmod 600 bouncer.yaml && chmod +x *.sh firewall.radar crowdsec-firewall-bouncer
```

## 3. Poner las claves

1. Edita `bouncer.yaml` con `vi bouncer.yaml` y cambia `PONER_AQUI_BOUNCER_KEY` por el valor de `BOUNCER_KEY` de `.env`.
2. En Radar, abre **Ajustes, Sistema, Entradas**, tu router, **Bloqueos**, y pulsa **Crear la clave**. Ejecuta en el router la orden que aparece.

## 4. Ponerlo en marcha

`ensure.sh` hace todo lo demás: pone las reglas, activa el envío de registros y arranca el servicio. Se ejecuta cada cinco minutos y, si todo está en su sitio, no cambia nada:

```sh En el router
echo '*/5 * * * * /root/radar/ensure.sh' >> /etc/crontabs/root
/etc/init.d/cron restart
/root/radar/ensure.sh; cat /tmp/radar_ensure.log
```

Verás una línea por cada cosa que ha puesto. Si lo ejecutas otra vez, no debe añadir ninguna.

## 5. Comprobarlo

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

Un error 403 indica que `BOUNCER_KEY` no es la misma en `.env`, en CrowdSec y en `bouncer.yaml`.
:::

## Lo que nunca se corta

Las reglas del router dejan pasar siempre a las redes privadas y a Tailscale, aunque alguna acabara en la lista. Es una segunda red de seguridad, aparte de «Nunca bloquear», para que no te quedes sin acceso a tu propio router.

Los países y operadores solo cortan conexiones **nuevas que empiezan fuera**. Si abres una web alojada en un país que has bloqueado, sigue funcionando.

## Al actualizar el firmware

:::pestanas
=== Conservando la configuración
No hay que hacer nada. `/root` y las tareas programadas se conservan, y `ensure.sh` repone el resto en cinco minutos.
=== Sin conservarla
Repite esta página entera. Las claves siguen en el `.env` del servidor.
:::

## Otros routers

Si no es OpenWrt pero puede enviar registros por syslog, configúralo para mandarlos a la IP del servidor, puerto 1514. En **Registros** de esa entrada se elige:

- **Cómo llegan a Radar**: por la red, TCP o UDP, o desde un fichero de la carpeta `entrada`.
- **Marca de los intentos**: el texto que tu regla pone en cada línea. Por defecto, `RADAR-IN`.
- **Hora de los registros**: la zona del reloj del router.
