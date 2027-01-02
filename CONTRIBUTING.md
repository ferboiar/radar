# Colaborar en Radar

Gracias por querer echar una mano. Radar está en español: los textos, el código y los avisos.

- **Algo falla o echas algo en falta**: abre una [incidencia](https://github.com/ferboiar/radar/issues/new/choose). Las plantillas preguntan lo necesario.
- **Has encontrado un problema de seguridad**: no abras una incidencia. Mira [SECURITY.md](SECURITY.md).
- **Quieres cambiar el código**: para algo pequeño, envía el cambio directamente. Para algo grande, cuéntalo antes en una incidencia, así no trabajas en balde.

Al enviar un cambio aceptas que se publique con la licencia de Radar, la [AGPL-3.0](LICENSE) o posterior.

## Antes de enviar un cambio

1. Pasa las pruebas: `npm ci` y `npm test`, en `app`.
2. Si cambias algo que se ve, actualiza también su página del manual, en `app/manual`.
3. Lo que elige quien usa Radar va en Ajustes, no en un fichero de texto.
4. No añadas contenedores: lo nuevo va dentro de `radar`.
5. En ejemplos y pruebas usa direcciones reservadas para eso (`192.0.2.x`, `198.51.100.x`, `203.0.113.x`), nunca las tuyas.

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
| `app/i18n` | Los textos de la web, un fichero por idioma |
| `app/manual` | Textos del manual (`*.md`) y esquemas. Las capturas, en `app/public/capturas` |
| `app/gate` | El filtro de Nginx Proxy Manager. Notas en `nginx-pm/LEEME.md` |
| `app/test` | Pruebas |
| `crowdsec` | Reglas propias, registros iniciales y `vigilar.sh` |
| `router` | Los programas del router |

## Dónde se guarda cada ajuste

- **En PostgreSQL**, tabla `state`: casi todo lo que se elige en Ajustes.
- **En `config/config.json`**: las conexiones y sus claves (base de datos, CrowdSec, bot, router, reputación). Solo lo lee el uid 1000.
- **En `crowdsec/radar/orden`**: los límites, los registros y la retención de CrowdSec. Radar escribe números y nombres; `vigilar.sh` los valida, los prueba con `crowdsec -t`, recarga y contesta en `crowdsec/radar/estado`. Si falla, vuelve a lo anterior.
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

## Idiomas

El español (`app/i18n/es-ES.json`) es el original. Añadir un idioma es copiar ese fichero con su código, como `fr-FR.json`, y traducirlo: aparece solo. De momento solo está pasada la pantalla de Análisis; un texto nuevo en ella va en esos ficheros y se pide con `t('clave')`, o con `{{clave}}` en el HTML.

**La maquetación está ajustada al español y no se toca por una traducción.** Si una frase no cabe, se abrevia o se dice de otra forma. `test/i18n.test.js` la rechaza si ocupa más que la española, con la tipografía de Radar. Las excepciones, en `test/anchos.js`, son sitios donde se ha medido hueco de 320 a 1600 px de ancho.

- `{n}` y demás huecos se dejan igual. Las claves `_one` y `_other` son las formas del plural: cada idioma lleva las que necesite.
- Las claves con `.aria.` no se ven, las leen los lectores de pantalla: ahí no importa el ancho.
- `_countries` dice si los nombres de los países van enteros (`long`) o abreviados (`short`).
- Aún no se elige en Ajustes. Con `dev-local.ps1` se prueba añadiendo `?lang=en-GB` a la dirección.

## Desarrollo

`dev-local.ps1` arranca la web en `http://localhost:8120` con PowerShell 7 y Node 22, contra un PostgreSQL de verdad y con un CrowdSec y un Docker de mentira. Antes crea `.dev.ps1` a su lado, que no se sube:

    $env:PGHOST = '192.168.1.10'; $env:PGPORT = '5432'; $env:PGPASSWORD = 'la-clave'

La contraseña de esa web es `prueba-local`. Sus ajustes van aparte, pero los bloqueos quedan anotados en el historial de esa base de datos.

## Pruebas

En cada cambio, GitHub pasa tres: las que no necesitan servicios, la instalación completa desde cero y los botones de los contenedores. Los lunes repite la instalación con un PostgreSQL ajeno y con otro remoto, por si ha cambiado algo fuera. Está en `.github/workflows/pruebas.yml`. Las demás se lanzan a mano.

| Orden | Qué prueba | Qué necesita |
|---|---|---|
| `npm test`, en `app` | Lo que no necesita servicios, y que el manual esté bien enlazado | Nada |
| `docker exec radar node test/smoke.mjs` | La web entera | Radar en marcha. Deja en el historial bloqueos de prueba de `203.0.113.x` |
| `test/jobs-live.mjs` | Avisos y bloqueo automático, sin enviar ni bloquear nada | La orden está al principio del fichero |
| `bash app/test/crowdsec-live.sh CARPETA_CONFIG [IMAGEN_RADAR]` | Los cambios en un CrowdSec de verdad, aparte del que esté en marcha | Docker |
| `sh app/test/control-live.sh IMAGEN` | Los botones de los contenedores, con otros de usar y tirar | Docker |
| `bash app/test/install-live.sh propia`, `ajena` o `remota` | `instalar.sh` y `router/enviar.sh` de principio a fin, con otros nombres, sin puertos y con un router de mentira. `ajena` y `remota` usan un PostgreSQL que ya existe | Docker |
| `bash app/test/update-live.sh` | Actualizar Radar desde Radar, con versiones de mentira: una buena, una rota que vuelve sola a la de antes y un `compose.yml` cambiado | Docker |
| `bash app/test/geo-live.sh IMAGEN CARPETA_GEO` | La descarga y el cambio de la base de geolocalización | Docker |

## La web del manual

`npm run sitio`, en `app`, escribe en `sitio/` el manual como web suelta, con el mismo aspecto que dentro de Radar. Los textos son los mismos, los de `app/manual`: no hay que mantener dos. Lo propio de esa web está en `app/tools/sitio.mjs`.

## Dependencias

Al añadir, quitar o actualizar una, ejecuta `npm run avisos` en `app`: escribe otra vez `public/avisos.txt` con sus licencias. Una prueba comprueba que no falte ninguna. Solo pueden entrar las que sean compatibles con la AGPL-3.0, como MIT, ISC, BSD o Apache 2.0.

## Publicar una versión

1. Cambia el número en `app/package.json`, `app/package-lock.json` (dos veces) y `compose.yml`, y añade la entrada en `app/public/changelog.js`. Una prueba comprueba que coinciden.
2. Pruébala en tu servidor, construida allí:

       docker build -t ghcr.io/ferboiar/radar:VERSION app
       docker compose up -d --no-deps radar
       docker exec radar node test/smoke.mjs

   El colector pierde los registros de unos 30 segundos. Los bloqueos siguen puestos.

3. Sube el cambio y su etiqueta:

       git tag vVERSION && git push origin main vVERSION

   GitHub construye la imagen para Intel y ARM, la prueba entera en los dos y la guarda en `ghcr.io/ferboiar/radar`. Está en `.github/workflows/imagen.yml`. Una versión ya publicada no se cambia: si algo sale mal, publica la siguiente.

   Si todo va bien, lo último es anunciarla en las publicaciones de GitHub, con sus novedades. Desde ese momento cada Radar ofrece actualizarse, así que no pongas la etiqueta hasta estar seguro. El cambio lo hace el `actualizar.sh` de la versión que ya tenga cada uno, y cómo ha ido lo lee la nueva: lo que ese guion escribe (`PASO`, `TUYO` y `FIN`) no puede cambiar de significado.

   Cuando la versión ya está anunciada, la web del manual se renueva sola, con `.github/workflows/manual.yml`. Para renovarla sin sacar versión, lánzalo a mano desde `main`.

Si cambias el código y usas el instalador, ejecútalo con `--construir`. Sin eso descarga la versión publicada.
