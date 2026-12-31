Pasar a una versión nueva de Radar, y renovar las demás piezas.
---
## Radar

Desde la 0.33, Radar se actualiza desde el propio Radar. Para llegar a ella, hazlo una vez [a mano](#a-mano).

### Desde Radar

Cuando sale una versión nueva, un aviso arriba lo dice.

![El aviso de una versión nueva y sus novedades](novedades.webp 1440x900)

1. Pulsa **Ver novedades** para saber qué cambia.
2. Pulsa **Actualizar** y escribe tu contraseña.
3. Espera uno o dos minutos. La página sigue sola cuando Radar vuelve.

Si cierras el aviso con la **x**, no sale más hasta la versión siguiente. El botón sigue en **Ajustes, Sistema, General**, junto a **Comprobar ahora**.

Esto es lo que hace Radar:

1. Descarga la versión nueva mientras sigue funcionando.
2. Guarda en `copias/antes-de-X` los ficheros que va a cambiar.
3. Pone los nuevos y cambia su contenedor. Lo hace otro contenedor, `radar-actualizador`, que se borra al acabar: Radar no puede sustituirse a sí mismo.
4. Comprueba que la versión nueva responde. Si no, recupera la de antes.

Radar se para cerca de un minuto, o unos cinco si tiene que volver a la versión de antes. Los bloqueos siguen puestos, pero los intentos de ese rato no se registran.

- **No toca lo tuyo**: ni `.env`, ni `compose.override.yml`, ni tus datos.
- **No toca lo demás**: ni CrowdSec, ni la base de datos, ni el router. Si la versión nueva también cambia algo suyo, al acabar te da la orden.
- **Nunca empieza sin que lo pidas**. Solo busca si hay otra versión, una vez al día, y se puede apagar.

### Si no se puede actualizar

Si algo falla, Radar dice por qué y sigue en la versión que tenías.

| Lo que dice | Qué hacer |
|---|---|
| `compose.yml` tiene cambios tuyos | Pásalos a `compose.override.yml`, que no se sustituye nunca, y deja el original |
| La versión nueva no respondía | Vuelve a probar más tarde. Si se repite, [cuéntalo](/manual/problemas#pedir-ayuda) con lo que diga `docker logs radar` |
| No se ha podido llegar a GitHub, o descargar | Mira que el servidor tenga Internet y sitio en el disco |
| Se ha cortado a medias | Los ficheros de antes están en `copias`. Copia encima los de `copias/antes-de-X` y ejecuta `docker compose up -d --no-deps radar` |

En vez de **Actualizar** puede salir **Cómo actualizar**. Entonces Radar no puede hacerlo solo, y en **Ajustes, Sistema, General** dice el motivo:

- Has construido Radar en tu servidor, quizá con cambios tuyos.
- Le has quitado el acceso a Docker.
- Usas otros ficheros de Docker Compose, además de `compose.yml` y `compose.override.yml`.

En esos casos, hazlo a mano.

### A mano

:::aviso Copia antes
Guarda una copia de la base de datos y de `compose.yml`: son los dos ficheros para volver atrás. Mira [Copias de seguridad](/manual/copias).
:::

1. Apunta la versión que tienes y guarda su fichero:

   ```sh
   grep -m1 'radar:[0-9]' compose.yml && cp -n compose.yml compose.yml.anterior
   ```

2. Trae los ficheros de la versión nueva. Si lo descargaste con `git`, basta con `git pull`; si alguna vez has actualizado desde Radar, usa `git fetch && git reset --hard origin/main`, que deja los ficheros como en GitHub. Si no, cópialos encima. Si habías cambiado `compose.yml`, pasa antes tus cambios a `compose.override.yml`: ese no se sustituye nunca. No borres lo que es tuyo: `.env`, `compose.override.yml`, `config`, `geo`, `logs`, `entrada`, `web-ui`, `postgresql` y, dentro de `crowdsec`, las carpetas `config`, `data` y `radar`.

3. Descarga la imagen, o constrúyela si no se puede, y recrea el contenedor de Radar:

   ```sh
   V=$(grep -m1 -o 'ghcr.io/ferboiar/radar:[0-9.]*' compose.yml)
   docker pull $V || docker build -t $V app
   docker compose up -d --no-deps radar
   ```

4. Comprueba que funciona. Al acabar no debe quedar ningún error:

   ```sh
   docker exec radar node test/smoke.mjs
   ```

Radar se para cerca de un minuto: no se abre y los intentos de ese rato no se registran, pero los bloqueos siguen puestos. La comprobación bloquea y desbloquea direcciones de ejemplo, como `203.0.113.7`: las verás en el historial.

Los cambios de cada versión están en **Ajustes, Acerca de**.

### Si vienes de una versión antigua

Mira la que tienes en el paso 1. Haz esto una sola vez, antes del paso 3.

:::pestanas
=== Anterior a la 0.29
`compose.yml` trae ahora su propia base de datos y su propia red, y las dos son opcionales. Para seguir con las tuyas, añade esto a `.env`, con los nombres de tu contenedor de PostgreSQL y de su red:

```sh
cat >> .env <<FIN
COMPOSE_PROFILES=consola
RADAR_DB_HOST=postgresql
RADAR_NETWORK=backend
RADAR_TZ=Europe/Madrid
RADAR_IP=IP_DEL_SERVIDOR
FIN
```

Y esto al final de `compose.override.yml`:

```yaml compose.override.yml
networks:
  backend:
    external: true
```

Si no usas la consola, deja `COMPOSE_PROFILES` vacía. El router no necesita nada.
=== Anterior a la 0.25
Haz también lo de la pestaña anterior.
La web, el colector y `radar-control` son ahora un solo contenedor, `radar`, y la consola pasa a llamarse `crowdsec-web-ui`. Quita los antiguos: los datos no están dentro de ellos, así que no se pierde nada.

```sh
for c in radar-web radar-collector radar-control radar-web-ui; do docker stop $c && docker rm $c; done
```

Después del paso 3, arranca la consola con su nombre nuevo:

```sh
docker compose up -d --no-deps crowdsec-web-ui
```

Cuando todo funcione, borra lo que ya no se usa: la carpeta `control` y la línea `RADAR_DOCKER_GID` de `.env`.
=== Anterior a la 0.23
Haz también lo de las pestañas anteriores.
Radar descarga él mismo la base de geolocalización, así que su carpeta tiene que ser suya:

```sh
sudo chown 1000:1000 geo
```
=== Anterior a la 0.22
Haz también lo de las pestañas anteriores. Los límites, los registros y las alertas de CrowdSec se eligen en Radar, y para eso comparten una carpeta. Créala y, después del paso 3, recrea también CrowdSec:

```sh
mkdir -p crowdsec/radar/orden crowdsec/radar/estado
sudo chown 1000:1000 crowdsec/radar/orden
docker compose up -d --no-deps crowdsec
```

Mientras no elijas nada, todo sigue como estaba.
=== Anterior a la 0.21
Haz también lo de las demás pestañas. La contraseña, las claves y las listas que tenías en `.env` se copian a Ajustes la primera vez que arranca. Para que Radar las vea esa vez, crea este fichero antes del paso 3:

```sh
printf 'services:\n  radar:\n    env_file: .env\nnetworks:\n  backend:\n    external: true\n' > compose.override.yml
```

Comprueba que todo funciona. Luego quítalas de `.env`, donde solo quedan las de [Variables y puertos](/manual/variables), quita del fichero las tres primeras líneas y recrea Radar:

```sh
sed -i 1,3d compose.override.yml && docker compose up -d --no-deps radar
```
:::

### Volver a la anterior

La imagen anterior sigue en el servidor:

```sh
cp compose.yml.anterior compose.yml && docker compose up -d --no-deps radar
```

Para volver a una anterior a la 0.25, quita antes los contenedores nuevos y arranca los de entonces:

```sh
docker stop radar crowdsec-web-ui && docker rm radar crowdsec-web-ui
cp compose.yml.anterior compose.yml && docker compose up -d
```

Si actualizaste desde Radar, los ficheros de antes están en `copias/antes-de-X`, con la versión nueva en el nombre:

```sh
cp -a copias/antes-de-X/. . && docker compose up -d --no-deps radar
```

## Base de geolocalización

DB-IP publica una nueva cada mes, gratis. En **Ajustes, Sistema, General**, pulsa **Actualizar ahora**, o activa **Actualizarla sola cada mes**. Son unos 65 MB. Radar la descarga, la comprueba y la cambia sin reiniciar nada. Si algo falla, sigue puesta la anterior. Las IP guardadas se recolocan en un minuto, y las redes de cada país, en unos pocos.

Si Radar dice que no puede escribir en su carpeta, dásela en el servidor:

```sh
sudo chown 1000:1000 geo
```

## CrowdSec

Cambia la versión en `compose.yml` y recréalo. Sus datos están en `crowdsec/`, así que no se pierden:

```sh
docker compose pull crowdsec && docker compose up -d --no-deps crowdsec
```

:::consejo No lo dejes en manos de otro programa
Watchtower y otros parecidos cambian la imagen, pero no los ficheros que van con ella. Los contenedores de Radar ya llevan la etiqueta que evita Watchtower.
:::
