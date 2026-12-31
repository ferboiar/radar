Las órdenes que más se usan, para tenerlas a mano.
---
En el servidor, desde la carpeta de Radar.

## Ver cómo va

```sh Estado de los contenedores
docker compose ps
```
```sh Qué está haciendo Radar
docker logs -f --tail 50 radar
```
```sh Qué está llegando del router
docker exec radar tail -f /logs/router.log
```
```sh Cuánta memoria usan
docker stats --no-stream radar crowdsec crowdsec-web-ui
```

## Parar y arrancar

```sh Reiniciar Radar
docker compose restart radar
```
```sh Parar Radar sin tocar los bloqueos del router
docker compose stop
```
```sh Arrancarlo otra vez
docker compose up -d
```

## Recuperar el acceso

```sh Elegir otra contraseña
docker exec radar node src/reset-password.js
```
```sh Volver a la base de datos de .env
docker exec radar node src/reset-config.js db
```

En lugar de `db` se puede escribir otro apartado para borrar lo guardado en él:

| Apartado | Qué pasa |
|---|---|
| `db` | Radar vuelve a la base de datos con la que se instaló |
| `crowdsec` | Hay que poner otra vez la conexión con CrowdSec |
| `source` | Los registros vuelven a llegar por la red, TCP |
| `senders` | Cualquiera puede enviar registros |
| `router` | Hay que crear otra clave para el router |
| `telegram` | Se quita el bot |
| `reputation` | Se quitan las claves de AbuseIPDB y VirusTotal |

## CrowdSec

```sh Bloqueos activos
docker exec crowdsec cscli decisions list
```
```sh Últimas detecciones
docker exec crowdsec cscli alerts list
```
```sh Quitar un bloqueo sin entrar en la web
docker exec crowdsec cscli decisions delete --ip IP_BLOQUEADA
```
```sh Qué ficheros lee y cuántas líneas entiende
docker exec crowdsec cscli metrics show acquisition parsers
```

```sh Qué ha contestado CrowdSec al último cambio hecho en Radar
docker logs --tail 200 crowdsec 2>&1 | grep radar:
```

## En el router

```sh En el router
/root/radar/ensure.sh; tail /tmp/radar_ensure.log
```
```sh En el router
ipset list radar-block | head -20
```

Desde el servidor, para mirar si el router sirve o para volver a poner los programas y las claves:

```sh Solo comprobar
sh router/enviar.sh root@IP_DEL_ROUTER --comprobar
```
```sh Instalar otra vez
sh router/enviar.sh root@IP_DEL_ROUTER
```

:::consejo Este manual, sin Radar
Se puede leer antes de instalar nada, sin base de datos ni claves. En la carpeta de Radar, ejecuta esto y abre `http://IP_DEL_SERVIDOR:8130`:

```sh
V=$(grep -m1 -o 'ghcr.io/ferboiar/radar:[0-9.]*' compose.yml)
docker pull $V || docker build -t $V app
docker run --rm -p 8130:8120 $V node src/manual.js
```
:::
