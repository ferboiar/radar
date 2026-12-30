Qué necesitas tener y decidir antes de instalar nada.
---
## Un servidor siempre encendido

Un NAS, un miniordenador o cualquier Linux con Docker.

| Recurso | Mínimo | Cómodo |
|---|---|---|
| Memoria libre | 1 GB | 2 GB |
| Disco | 5 GB | 20 GB |
| Procesador | 2 núcleos de 64 bits | 4 núcleos |
| Docker | Con `docker compose` | La última versión |
| Internet | Para descargar las imágenes, las reglas y la base de geolocalización | |

Comprueba que Docker y Compose responden:

```sh
docker version --format '{{.Server.Version}}' && docker compose version
```

:::nota En un NAS Synology
Instala **Container Manager** desde el Centro de paquetes y activa SSH en Panel de control, Terminal y SNMP. Si la orden `docker` no se encuentra, ejecuta antes `export PATH=$PATH:/usr/local/bin`.
:::

## PostgreSQL

Radar guarda todo en una base de datos PostgreSQL, versión 14 o posterior. Vale una que ya tengas. Si no tienes ninguna, en [Preparar el servidor](/manual/preparar) se crea.

## Al menos un punto de entrada

Es lo que da datos a Radar. Con uno basta para empezar.

:::pestanas
=== Router OpenWrt
Es lo que más enseña: cada intento contra tu IP pública. Necesitas acceso por SSH como `root` y un OpenWrt que use `iptables` e `ipset` (hasta la versión 21.02, y muchos GL.iNet).

Compruébalo en el router:

```sh En el router
iptables -V && ipset -v && uname -m
```

:::aviso
OpenWrt 22.03 y posteriores usan `nftables`. Radar puede recibir sus registros, pero los programas que bloquean en el router no funcionan ahí.
:::
=== Proxy inverso
Radar enseña quién ataca a tus sitios. Con Nginx Proxy Manager (imagen `jlesage/nginx-proxy-manager`) también puede cortarles el paso. Con Traefik, Caddy, HAProxy, nginx, Apache o Zoraxy ve los ataques, pero no los corta ahí.
=== Otro router
Sirve si puede enviar sus registros por syslog y anota los intentos con el formato de `iptables` (`SRC= DST= PROTO= DPT=`). Radar los mostrará, pero no podrá bloquear en él.
:::

## Los puertos que usa

:::figura red Quién habla con quién dentro de tu red.

| Puerto | Para qué | Quién se conecta |
|---|---|---|
| 8120 | La página de Radar | Tú y el router |
| 1514 (TCP y UDP) | Recibir registros | El router |
| 8088 | Entregar los bloqueos | El router |
| 8121 | Consola de CrowdSec | Tú |

:::aviso No abras estos puertos a Internet
Son para tu red local. Para entrar desde fuera usa una VPN, como WireGuard o Tailscale.
:::

Mira que estén libres. Si la orden no contesta nada, lo están:

```sh
ss -lntu | grep -E ':(8120|1514|8088|8121) '
```

## Datos que conviene tener a mano

- La IP del servidor en tu red. Debe ser fija: resérvala en el DHCP del router.
- La IP del router en tu red.
- Un gestor de contraseñas: vas a crear varias claves. Tres van en `.env`; las demás se eligen al dar de alta a Radar en CrowdSec y al entrar por primera vez en cada web.
