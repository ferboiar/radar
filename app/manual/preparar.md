Carpetas, claves, red de Docker y base de datos. Todo se hace una sola vez.
---
:::figura pasos Lo que vas a hacer, por orden.

## 1. Copiar Radar al servidor

Elige una carpeta que esté en tus copias de seguridad. En el manual es `/opt/radar`; en un NAS Synology suele ser `/volume1/docker/radar`. Copia en ella los ficheros de Radar y entra:

```sh
cd /opt/radar && ls
```
```salida
README.md  app  compose.yml  crowdsec  ejemplo.env  ejemplo.override.yml  nginx-pm  router
```

Crea las carpetas que faltan:

```sh
mkdir -p config logs geo entrada web-ui crowdsec/radar/orden crowdsec/radar/estado
sudo chown 1000:1000 config logs geo crowdsec/radar/orden
sudo chmod 700 config
```

El colector y la web funcionan con el usuario 1000, sin privilegios. Por eso `config`, `logs`, `geo` y `crowdsec/radar/orden` tienen que ser suyas.

## 2. Crear las claves

Parte del ejemplo y protégelo:

```sh
cp ejemplo.env .env && chmod 600 .env
```

Ahora edita `.env` y rellena las obligatorias. Crea cada clave por separado con esta orden:

```sh
openssl rand -hex 24
```

| Variable | Para qué |
|---|---|
| `RADAR_DB_PASSWORD` | Usuario de Radar en PostgreSQL |
| `CROWDSEC_UI_PASSWORD` | La consola en CrowdSec |
| `BOUNCER_KEY` | El router, para recoger los bloqueos |

Pon también en `RADAR_UID` y `RADAR_GID` tu usuario, el que devuelve `id -u` e `id -g`: es quien escribirá en `web-ui`. Lo demás de ese fichero es opcional y casi nadie lo necesita; está explicado en [Variables y puertos](/manual/variables).

:::aviso
`.env` contiene todas las claves. No lo subas a un repositorio ni lo compartas al pedir ayuda.
:::

## 3. Crear la red de Docker

Los contenedores de Radar y PostgreSQL hablan por una red llamada `backend`:

```sh
docker network inspect backend >/dev/null 2>&1 || docker network create backend
```

## 4. Preparar la base de datos

:::pestanas
=== Ya tengo PostgreSQL
Si está en un contenedor, conéctalo a la red. Aquí se llama `postgresql`:

```sh
docker network connect backend postgresql
```

Si ya estaba conectado, la orden lo dirá y no pasa nada.
=== No tengo PostgreSQL
Crea la carpeta `/opt/postgresql` con este `compose.yml`:

```yaml /opt/postgresql/compose.yml
services:
  postgresql:
    image: postgres:17
    container_name: postgresql
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes: ["./data:/var/lib/postgresql/data"]
    networks: [backend]
networks:
  backend:
    external: true
```

Guarda una clave nueva en su `.env` y arráncalo:

```sh
cd /opt/postgresql
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env && chmod 600 .env
docker compose up -d && cd /opt/radar
```

No publica ningún puerto: solo se llega a él desde la red `backend`.
=== Está en otro equipo
Crea `compose.override.yml` con los datos de tu servidor:

```yaml compose.override.yml
services:
  radar:
    environment:
      PGHOST: 192.168.1.20
      PGPORT: "5432"
```

Después de entrar, en **Ajustes, Sistema, Base de datos** puedes activar el cifrado.
:::

Crea el usuario y la base de datos de Radar. La orden toma la clave de `.env`:

```sh
P=$(grep '^RADAR_DB_PASSWORD=' .env | cut -d= -f2)
docker exec -i postgresql psql -U postgres <<SQL
create user radar password '$P';
create database radar owner radar;
SQL
```
```salida
CREATE ROLE
CREATE DATABASE
```

Las tablas las crea Radar al arrancar.

## 5. Añadir lo propio de tu servidor

`compose.yml` no se toca: al actualizar Radar se sustituye por el nuevo. Lo que sea solo de tu servidor va en otro fichero, `compose.override.yml`, que Docker suma a ese.

Si solo vas a conectar un router, no necesitas ninguno. Si usas Nginx Proxy Manager, parte del ejemplo y pon la ruta de su carpeta de registros:

```sh
cp ejemplo.override.yml compose.override.yml
```

Comprueba que todo es correcto. Si no contesta nada, lo es:

```sh
docker compose config -q
```
