Los fallos más comunes, por lo que ves en pantalla.
---
Empieza siempre por **Ajustes, Sistema, Estado**. Casi todo lo que falla se ve ahí. **Refrescar** vuelve a comprobarlo.

## La instalación

### El instalador se detiene

La última línea dice por qué. Lo más común:

| Lo que dice | Qué hacer |
|---|---|
| Tu usuario no puede usar Docker | Ejecútalo con `sudo` |
| Ya hay un contenedor llamado… | Es de otra instalación. Si no la usas, quítalo; si es la tuya, lo que buscas es [Actualizar](/manual/actualizar) |
| Aquí ya hay un Radar instalado a mano | Ya tienes un `.env`. El instalador no lo toca: mira [Actualizar](/manual/actualizar) |
| Ya existe el usuario «radar», con otra clave | Queda de un Radar anterior. Pon su clave en `.env`, en `RADAR_DB_PASSWORD` |

### «Desde el router no se llega a Radar»

El servidor tiene un cortafuegos que no deja entrar al router. Permite desde su IP los puertos 8120, 1514 y 8088, y repite la orden. Mira también que `RADAR_IP`, en `.env`, sea la dirección del servidor.

## La web

### No abre

```sh
docker compose ps radar && docker logs --tail 30 radar
```

| Lo que dice el registro | Qué hacer |
|---|---|
| `password authentication failed` | La clave de `RADAR_DB_PASSWORD` no es la del usuario de PostgreSQL |
| `ENOTFOUND` y un nombre | Ese PostgreSQL no está en la red de Docker que dice `RADAR_NETWORK` |
| `ECONNREFUSED` | PostgreSQL está parado o arrancando |
| `EACCES` en `/config` | `sudo chown 1000:1000 config` |

### «Radar no conoce este nombre»

Entra por la IP del servidor y añade el nombre en **Ajustes, Sistema, General**.

### «Demasiados intentos»

Espera unos minutos. Si no recuerdas la contraseña, [elige otra](/manual/primer-acceso#si-olvidas-la-contrasena).

### Dejó de abrir tras cambiar la base de datos

```sh
docker exec radar node src/reset-config.js db
```

Vuelve a la conexión de `.env` en unos segundos, sin reiniciar nada.

## Los datos

### El mapa está vacío

1. ¿El periodo es de 1 hora? Prueba con 24 horas.
2. ¿Hay algún filtro puesto? Quítalo con la equis.
3. ¿Dice que el router no envía registros? Mira [Comprobarlo](/manual/router#3-comprobarlo).

### No salen países, banderas ni operadores

Falta la base de geolocalización. Descárgala en **Ajustes, Sistema, General**. Lo que ya estaba guardado se completa solo en un minuto.

### «Radar no puede escribir en su carpeta geo»

Dásela en el servidor y vuelve a pulsar el botón:

```sh
sudo chown 1000:1000 geo
```

### Las horas no cuadran

La zona se elige en **Ajustes, Sistema, General**. Si el reloj del router está en otra, dilo en los **Registros** de esa entrada.

### Un proxy no enseña nada

Que no haya detecciones puede ser buena señal. En **Registros** de esa entrada mira que las líneas leídas suban al visitar tus sitios. Si no suben, mira que **Leer los registros de esta entrada** esté activado y que la carpeta contenga ficheros. Si está vacía, la ruta montada en `compose.override.yml` no es la buena.

## Los bloqueos

### Bloqueo a alguien y sigue apareciendo

Es normal en el mapa: el router anota también lo que descarta. Lo importante es que en **Bloqueos** diga que el router lo confirma.

### «Al router le faltan bloqueos»

Suele durar unos segundos. Si sigue ahí a los cinco minutos, en el router:

```sh En el router
/root/radar/ensure.sh; tail -5 /tmp/radar_ensure.log
```

### No puedo entrar en casa desde el móvil

Busca en Radar la IP que tenía el móvil: su página dice si está bloqueada y por qué. Si es por una lista pública, añade la IP a «Nunca bloquear» o deja de bloquear con esa lista en **Bloqueos**, [Listas públicas](/manual/bloqueos#listas-publicas).

### Uno de mis sitios no abre desde un lugar

Busca esa IP en Radar. Si está bloqueada, por ella misma o por su país u operador, su página lo dice.

## CrowdSec

### La consola no deja entrar

Tiene su propio usuario, distinto del de Radar. Se crea la primera vez que se abre.

### «CrowdSec no responde»

```sh
docker logs --tail 30 crowdsec && docker exec crowdsec cscli lapi status
```

Si CrowdSec va bien pero Radar no entra, revisa la dirección y la contraseña en **Ajustes, Sistema, CrowdSec**. Si no la recuerdas, esta orden te deja elegir otra; escríbela después en Radar:

```sh
docker exec -it crowdsec cscli machines add radar-web --interactive -f /dev/null --force
```

### «CrowdSec no ha aceptado el cambio»

No se ha roto nada: CrowdSec sigue como estaba. El mensaje dice qué valor no le vale. Si habla de una colección, comprueba que el servidor tiene salida a Internet. El detalle está en su registro:

```sh
docker logs --tail 50 crowdsec 2>&1 | grep radar:
```

### «Falta la carpeta que Radar comparte con CrowdSec»

Sin ella, Radar enseña y bloquea igual, pero no puede cambiar los límites, los registros ni las alertas. Se añade como se explica en [Actualizar](/manual/actualizar#si-vienes-de-una-version-antigua), en la pestaña de la 0.22.

## Los contenedores

### No salen los botones de reiniciar y parar

Radar no llega a Docker. Mira qué dice:

```sh
docker logs radar 2>&1 | grep docker:
```

- **Radar no tiene acceso a Docker**: falta en `compose.yml` la línea de `/var/run/docker.sock`, dentro de `radar`. Ponla y ejecuta `docker compose up -d radar`.
- **Radar no tiene permiso para usar Docker**: el contenedor no funciona como administrador. Deja `user: "0:0"` en `radar`, como viene en `compose.yml`.

### «Decir qué contenedor es»

Radar llega a esa pieza por una dirección que no es de ningún contenedor de los que ve, así que no sabe a cuál darle los botones. Púlsalo y elige cuál es. Si está en otro servidor, elige **No está en este servidor**: seguirá diciendo si responde, sin botones.

## Pedir ayuda

Reúne la versión de Radar, lo que dice Estado y las últimas líneas del registro del contenedor que falla.

:::aviso
Antes de enviar un registro, borra tu IP pública, tus dominios y cualquier clave.
:::
