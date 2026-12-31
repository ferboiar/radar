Todo lo que se puede poner en `.env`, los puertos y las carpetas.
---
Casi todo se cambia desde la web. `.env` queda para las claves y para lo que Docker necesita saber antes de arrancar. Lo crea el [instalador](/manual/instalacion).

## Claves

| Variable | Para qué |
|---|---|
| `RADAR_DB_PASSWORD` | Usuario `radar` de PostgreSQL |
| `BOUNCER_KEY` | El router, para recoger los bloqueos |
| `CROWDSEC_UI_PASSWORD` | La consola en CrowdSec |
| `CROWDSEC_PASSWORD` | Radar en CrowdSec. Solo se usa la primera vez: se copia a Ajustes |
| `ROUTER_KEY` | El router, para recoger la lista de países. También se copia a Ajustes |

## Tu servidor

| Variable | Por defecto | Para qué |
|---|---|---|
| `COMPOSE_PROFILES` | | Piezas opcionales, separadas por comas: `postgresql` y `consola` |
| `RADAR_IP` | | Dirección del servidor. La usa `router/enviar.sh` |
| `RADAR_TZ` | `UTC` | Zona horaria de los contenedores. La de Radar se elige en la web |
| `RADAR_UID`, `RADAR_GID` | `1000` | Dueño de las carpetas `web-ui` y `backup` |
| `RADAR_DB_HOST` | `radar-db` | Dónde está PostgreSQL |
| `RADAR_DB_PORT` | `5432` | Su puerto |
| `RADAR_DB_NAME`, `RADAR_DB_USER` | `radar` | Base de datos y usuario |
| `RADAR_NETWORK` | `radar` | Red de Docker |
| `RADAR_INPUT` | `./entrada` | Carpeta con ficheros de registros |
| `RADAR_BACKUP_DIR` | `./backup` | Carpeta de las [copias de seguridad](/manual/copias#otra-carpeta-del-servidor), si no van a otro sitio |
| `RADAR_GATE_DIR` | | Carpeta compartida con el filtro del proxy. Radar te da la línea al [instalarlo](/manual/proxy#parte-2-cortar-a-los-bloqueados) |
| `RADAR_CONSOLE_URL` | | `no` si no hay consola |

Tras cambiar `.env`, recrea los contenedores que lo usan:

```sh
docker compose up -d
```

:::nota Si vienes de una versión anterior a la 0.21
`RADAR_PASSWORD`, `SYSLOG_ALLOW`, `RADAR_HOSTS`, `ALLOWLIST` y las de Telegram ya no hacen falta: al [actualizar](/manual/actualizar#si-vienes-de-una-version-antigua) se copian a Ajustes, y desde entonces manda lo que elijas allí.
:::

## Puertos

| Puerto | Para qué | Contenedor | Variable |
|---|---|---|---|
| 8120 | La página de Radar | `radar` | `RADAR_PORT` |
| 1514 | Los registros del router | `radar` | `RADAR_SYSLOG_PORT` |
| 8088 | Los bloqueos para el router | `crowdsec` | `RADAR_BLOCKS_PORT` |
| 8121 | La consola | `crowdsec-web-ui` | `RADAR_CONSOLE_PORT` |

Si cambias uno de los tres primeros, ejecuta otra vez `sh router/enviar.sh` para que el router lo sepa.

## Carpetas

| Carpeta | Qué contiene | ¿En la [copia a mano](/manual/copias#copia-completa-a-mano)? |
|---|---|---|
| `config/` | Conexiones elegidas en la web, con sus claves | Sí |
| `crowdsec/` | Reglas, usuarios y bloqueos | Sí |
| `crowdsec/radar/` | Lo que Radar pide a CrowdSec y lo que este contesta | Va con la anterior |
| `postgresql/` | La base de datos, si la creó el instalador | Con [su propia orden](/manual/copias#copia-completa-a-mano), no copiando la carpeta |
| `backup/` | Las [copias de seguridad](/manual/copias), si no van a otro sitio | Son las copias |
| `logs/` | Registro del router para CrowdSec | No |
| `geo/` | Base de geolocalización, que descarga Radar | No |
| `entrada/` | Ficheros de registros que dejes tú | No |
| `web-ui/` | Datos de la consola | Opcional |
| `app/` | El código y este manual | No |
| `router/` | Los programas para el router | No |
