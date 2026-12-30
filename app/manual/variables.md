Todo lo que se puede poner en `.env`, los puertos y las carpetas.
---
Casi todo se cambia desde la web. `.env` queda para las claves y para lo que Docker necesita saber antes de arrancar.

## Variables obligatorias

| Variable | Para qué |
|---|---|
| `RADAR_DB_PASSWORD` | Usuario `radar` de PostgreSQL |
| `CROWDSEC_UI_PASSWORD` | Usuario `radar-web-ui` de CrowdSec |
| `BOUNCER_KEY` | Clave del bouncer del router |
| `RADAR_UID`, `RADAR_GID` | Dueño de la carpeta `web-ui` |

## Variables opcionales

| Variable | Por defecto | Para qué |
|---|---|---|
| `RADAR_TZ` | `Europe/Madrid` | Zona horaria de los contenedores. La de Radar se elige en la web |
| `RADAR_CONSOLE_PORT` | `8121` | Puerto en el que se publica la consola |
| `RADAR_INPUT` | `./entrada` | Carpeta con ficheros de registros |
| `RADAR_GATE_DIR` | | Carpeta compartida con el filtro del proxy. Radar te da la línea al [instalarlo](/manual/proxy#parte-2-cortar-a-los-bloqueados) |

Tras cambiar `.env`, recrea el contenedor que la usa:

```sh
docker compose up -d
```

:::nota Si vienes de una versión anterior a la 0.21
`RADAR_PASSWORD`, `CROWDSEC_PASSWORD`, `ROUTER_KEY`, `SYSLOG_ALLOW`, `RADAR_HOSTS`, `ALLOWLIST` y las de Telegram ya no hacen falta: al [actualizar](/manual/actualizar#si-vienes-de-una-version-antigua) se copian a Ajustes, y desde entonces manda lo que elijas allí. `RADAR_CONSOLE_URL` tampoco: el enlace se elige en **Ajustes, Sistema, CrowdSec**.
:::

## Puertos

| Puerto | Contenedor | Se puede cambiar en |
|---|---|---|
| 8120 | `radar` | `compose.yml`. El router lo usa también, en `zones.sh` |
| 1514 | `radar` | `compose.yml` y `ensure.conf` |
| 8088 | `crowdsec` | `compose.yml` y `bouncer.yaml` |
| 8121 | `crowdsec-web-ui` | `RADAR_CONSOLE_PORT` |

## Carpetas

| Carpeta | Qué contiene | ¿En la copia? |
|---|---|---|
| `config/` | Conexiones elegidas en la web, con sus claves | Sí |
| `crowdsec/` | Reglas, usuarios y bloqueos | Sí |
| `crowdsec/radar/` | Lo que Radar pide a CrowdSec y lo que este contesta | Va con la anterior |
| `logs/` | Registro del router para CrowdSec | No |
| `geo/` | Base de geolocalización, que descarga Radar | No |
| `entrada/` | Ficheros de registros que dejes tú | No |
| `web-ui/` | Datos de la consola | Opcional |
| `app/` | El código y este manual | No |
| `router/` | Los programas para el router | No |
