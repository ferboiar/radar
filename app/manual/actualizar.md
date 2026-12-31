Pasar a una versión nueva de Radar, y renovar las demás piezas.
---
## Radar

:::aviso Copia antes
Guarda una copia de la base de datos y de `compose.yml`: son los dos ficheros para volver atrás. Mira [Copias de seguridad](/manual/copias).
:::

1. Apunta la versión que tienes y guarda su fichero:

   ```sh
   grep -m1 'radar:[0-9]' compose.yml && cp -n compose.yml compose.yml.anterior
   ```

2. Trae los ficheros de la versión nueva. Si lo descargaste con `git`, basta con `git pull`. Si no, cópialos encima. Si habías cambiado `compose.yml`, pasa antes tus cambios a `compose.override.yml`: ese no se sustituye nunca. No borres lo que es tuyo: `.env`, `compose.override.yml`, `config`, `geo`, `logs`, `entrada`, `web-ui`, `postgresql` y, dentro de `crowdsec`, las carpetas `config`, `data` y `radar`.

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

:::consejo No lo dejes en manos de un actualizador automático
Si usas Watchtower, exclúyelos: es mejor actualizar cuando puedas mirar que todo sigue bien. Los contenedores de Radar ya llevan la etiqueta que lo evita.
:::
