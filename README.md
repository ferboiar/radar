# Radar

Registra quién intenta entrar en tu red desde Internet, lo enseña en un mapa y permite bloquearlo en el router y en el proxy inverso.

## Instalar

En la carpeta de Radar, en un Linux o un NAS con Docker:

    sh instalar.sh

Y para conectar un router OpenWrt con `iptables`, primero comprobando si sirve:

    sh router/enviar.sh root@IP_DEL_ROUTER --comprobar
    sh router/enviar.sh root@IP_DEL_ROUTER

## Manual

Está en la propia web: rueda dentada, **Manual**. Explica la instalación, cada ajuste, el uso diario y los problemas más comunes. Para leerlo antes de instalar, construye la imagen y abre `http://IP_DEL_SERVIDOR:8130`:

    docker build -t radar:0.30.1 app
    docker run --rm -p 8130:8120 radar:0.30.1 node src/manual.js

| Para… | Página del manual |
|---|---|
| Instalar | Preparar el servidor, Instalar Radar |
| Conectar un router o un proxy | Router OpenWrt, Nginx Proxy Manager, Otros programas |
| Actualizar o volver atrás | Actualizar |
| Entrar si has olvidado la contraseña | Primer acceso |
| Quitarlo | Desinstalar |

Este fichero cuenta solo lo que hace falta para tocar el código.

## Piezas

| Contenedor | Qué hace |
|---|---|
| `radar` | La web (8120), el colector de registros del router (1514), los avisos, el bloqueo automático y la base de geolocalización |
| `crowdsec` | Detecta y guarda los bloqueos (8088, con clave). Está en simulación: quien bloquea es Radar |
| `crowdsec-web-ui` | Consola de CrowdSec (8121), de la comunidad. Opcional: perfil `consola` |
| `radar-db` | PostgreSQL, para quien no tenga otro. Opcional: perfil `postgresql` |

Dentro de `radar` hay tres procesos. `main.js` arranca los otros dos, los levanta si se caen y es el único que habla con Docker. `web.js` y `collector.js` van con el uid 1000. Lo nuevo va ahí dentro, no en otro contenedor.

En el router, `/root/radar`: el bouncer aplica las IP y redes, `zones.sh` los países y operadores, y `ensure.sh` repone lo que falte cada 5 minutos e informa a la web.

## Carpetas

| Carpeta | Contenido |
|---|---|
| `app/src` | Servidor: `main.js`, `web.js`, `collector.js` y sus módulos |
| `app/public` | La web, sin compilar |
| `app/manual` | Textos del manual (`*.md`) y esquemas. Las capturas, en `app/public/capturas` |
| `app/gate` | El filtro de Nginx Proxy Manager. Notas en `nginx-pm/LEEME.md` |
| `app/test` | Pruebas |
| `crowdsec` | Reglas propias, registros iniciales y `vigilar.sh` |
| `router` | Los programas del router |

## Dónde se guarda cada ajuste

- **En PostgreSQL**, tabla `state`: casi todo lo que se elige en Ajustes.
- **En `config/config.json`**: las conexiones y sus claves (base de datos, CrowdSec, bot, router, reputación). Solo lo lee el uid 1000.
- **En `crowdsec/radar/orden`**: los límites, los registros y la conservación de CrowdSec. Radar escribe números y nombres; `vigilar.sh` los valida, los prueba con `crowdsec -t`, recarga y contesta en `crowdsec/radar/estado`. Si falla, vuelve a lo anterior.
- **En `.env`**: solo lo que Docker necesita antes de arrancar. Está explicado en `ejemplo.env`.

Lo que no se haya elegido sale de `crowdsec/scenarios/radar.yaml`, `crowdsec/config.yaml.local` y `crowdsec/entradas/`.

## Decisiones que no se ven en el código

- CrowdSec no debe salir de la simulación. Cada minuto Radar lee lo que ha detectado y crea el bloqueo de las IP que cumplen el criterio, respetando «Nunca bloquear».
- Los SYN repetidos (misma IP, puerto de origen y destino en 60 s) cuentan como un intento.
- Los intentos sueltos solo existen para el router principal. De las demás entradas se cuentan las detecciones.
- Las listas públicas (`src/lists.js`, catálogo en `src/lists-catalog.js`) empiezan solo observando. Las que se elija cortan por el mismo camino que los países: `zones.js` las añade a lo que recoge el router y `gate.js`, a la lista del proxy. El router no necesita nada nuevo. Van en su propia tabla porque `build-zones.js` vacía la de zonas. En `lists_seen`, la fila de la IP `0.0.0.0` es el total de intentos.
- Los países y operadores no pasan por CrowdSec: son miles de redes. Se sacan de `geo/` (tabla `zones`) y solo cortan conexiones nuevas que empiezan fuera.
- Ni la web ni el colector tienen acceso a Docker, aunque compartan contenedor con quien lo tiene: el socket es de root y ellos no lo son ni pueden serlo. Por eso `main.js` no abre puertos ni lee nada de fuera, y por eso el `Dockerfile` quita los permisos de escritura de `/app`: si la web pudiera cambiar ese fichero, en el siguiente arranque sería root. La web se lo pide por el canal entre procesos y solo se admite arrancar, parar y reiniciar los contenedores que usa Radar.
- Los contenedores no se configuran: `containers.js` los reconoce por la conexión que ya hay (nombre, servicio de Compose, dirección o puerto publicado). Solo se pregunta por el que no encaje con ninguno, y se vuelve a mirar si cambia la conexión.
- La puesta en marcha (`/start`) no guarda qué pasos están hechos: cada marca sale de mirar si aquello funciona. Solo se abre sola en una instalación nueva.
- «Reiniciar Radar» vuelve a lanzar los dos procesos, sin Docker. Pararlo no se ofrece: no se podría volver a arrancar desde la web.
- `docker exec radar` entra como root sin permisos sobre `config/`. Las órdenes que la usan cambian solas de usuario con `plain-user.js`.
- Los usuarios de CrowdSec se siguen llamando `radar-web` y `radar-web-ui`: son cuentas, no contenedores.

## Desarrollo

`dev-local.ps1` arranca la web en `http://localhost:8120` con PowerShell 7 y Node 22, contra un PostgreSQL de verdad y con un CrowdSec y un Docker de mentira. Antes crea `.dev.ps1` a su lado, que no se sube:

    $env:PGHOST = '192.168.1.10'; $env:PGPORT = '5432'; $env:PGPASSWORD = 'la-clave'

La contraseña de esa web es `prueba-local`. Sus ajustes van aparte, pero los bloqueos quedan anotados en el historial de esa base de datos.

## Pruebas

| Orden | Qué prueba | Qué necesita |
|---|---|---|
| `node --test test/*.test.js`, en `app` | Lo que no necesita servicios, y que el manual esté bien enlazado | Nada |
| `docker exec radar node test/smoke.mjs` | La web entera | Radar en marcha. Deja en el historial bloqueos de prueba de `203.0.113.x` |
| `test/jobs-live.mjs` | Avisos y bloqueo automático, sin enviar ni bloquear nada | La orden está al principio del fichero |
| `bash app/test/crowdsec-live.sh CARPETA_CONFIG [IMAGEN_RADAR]` | Los cambios en un CrowdSec de verdad, aparte del que esté en marcha | Docker |
| `sh app/test/control-live.sh IMAGEN` | Los botones de los contenedores, con otros de usar y tirar | Docker |
| `bash app/test/install-live.sh propia`, `ajena` o `remota` | `instalar.sh` y `router/enviar.sh` de principio a fin, con otros nombres, sin puertos y con un router de mentira. `ajena` y `remota` usan un PostgreSQL que ya existe | Docker |
| `bash app/test/geo-live.sh IMAGEN CARPETA_GEO` | La descarga y el cambio de la base de geolocalización | Docker |

## Dependencias

Al añadir, quitar o actualizar una, ejecuta `npm run avisos` en `app`: escribe otra vez `public/avisos.txt` con sus licencias. Una prueba comprueba que no falte ninguna. Solo pueden entrar las que sean compatibles con la AGPL-3.0, como MIT, ISC, BSD o Apache 2.0.

## Publicar una versión

1. Cambia el número en `app/package.json`, `compose.yml` y este fichero (dos veces), y añade la entrada en `app/public/changelog.js`. Una prueba comprueba que coinciden.
2. Construye la imagen y recrea los contenedores:

       docker build -t radar:0.30.1 app
       docker compose up -d --no-deps radar
       docker exec radar node test/smoke.mjs

El colector pierde los registros de unos 30 segundos. Los bloqueos siguen puestos.

## Licencia

Copyright (C) 2026 ferboiar

Radar es software libre: puedes redistribuirlo y modificarlo según la [GNU Affero General Public License](LICENSE), versión 3 o, si lo prefieres, cualquiera posterior, publicada por la Free Software Foundation. Se ofrece sin ninguna garantía, ni siquiera la de que sirva para un fin concreto.

Si dejas que otros usen por la red una versión cambiada, tienes que darles su código. El enlace que lo hace está en `app/public/components.js`.

Lo que Radar usa de otras personas conserva su licencia: está en [avisos de terceros](app/public/avisos.txt).
