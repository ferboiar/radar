Construir la imagen, dar de alta a los usuarios de CrowdSec y arrancar.
---
Todas las órdenes se ejecutan en la carpeta de Radar.

## 1. Construir la imagen

La versión está escrita en `compose.yml`. Esta orden la lee de ahí:

```sh
V=$(grep -m1 -o 'radar:[0-9.]*' compose.yml)
docker build -t $V app && echo "Construida $V"
```

La primera vez tarda unos minutos.

## 2. Arrancar CrowdSec

```sh
docker compose up -d crowdsec
docker exec crowdsec cscli lapi status
```

La segunda orden debe acabar diciendo que ha podido hablar con la API. Si da error, espera medio minuto: al arrancar por primera vez descarga sus reglas, y para eso necesita Internet.

## 3. Dar de alta a los usuarios

La primera orden te pide una contraseña para Radar: invéntala y apúntala, la escribirás en su web. La consola y el router entran con las claves que pusiste en `.env`:

```sh
c() { grep "^$1=" .env | cut -d= -f2; }
docker exec -it crowdsec cscli machines add radar-web --interactive -f /dev/null
docker exec crowdsec cscli machines add radar-web-ui --password "$(c CROWDSEC_UI_PASSWORD)" -f /dev/null
docker exec crowdsec cscli bouncers add radar-router --key "$(c BOUNCER_KEY)"
```

Comprueba que están:

```sh
docker exec crowdsec cscli machines list && docker exec crowdsec cscli bouncers list
```

:::nota Por qué «-f /dev/null»
Sin eso, CrowdSec intentaría guardar esa clave en su propio fichero de acceso y dejaría de funcionar.
:::

## 4. Arrancar el resto

:::pestanas
=== Con la consola de CrowdSec
```sh
docker compose up -d
```
=== Sin la consola
La consola es opcional: Radar ya enseña las detecciones y los bloqueos.

```sh
docker compose up -d radar
```

Después, en **Ajustes, Sistema, CrowdSec**, desactiva el enlace a la consola.
:::

## 5. Comprobar que todo funciona

```sh
docker compose ps
```

Todos deben decir `Up`, y `radar`, al cabo de un minuto, `healthy`. Comprueba también la web:

```sh
curl -s http://127.0.0.1:8120/healthz
```

:::consejo Si algo no arranca
El motivo suele estar en la última línea de su registro: `docker logs --tail 20 radar`. En [Solución de problemas](/manual/problemas) están los casos más comunes.
:::
