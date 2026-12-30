Traefik, Caddy, HAProxy, nginx, Apache, Zoraxy o un honeypot: cualquier programa que CrowdSec sepa leer.
---
Radar enseña los ataques que reciben y los bloquea en las entradas que tengan con qué cortar. Por ejemplo, un honeypot puede servir para descubrir a un atacante que después se bloquea en el router.

## Programas conocidos

| Programa | Tipo | Colección de CrowdSec |
|---|---|---|
| Traefik | Proxy inverso | `crowdsecurity/traefik` |
| Caddy | Proxy inverso | `crowdsecurity/caddy` |
| HAProxy | Proxy inverso | `crowdsecurity/haproxy` |
| nginx | Proxy inverso | `crowdsecurity/nginx` |
| Apache | Servidor web | `crowdsecurity/apache2` |
| Zoraxy | Proxy inverso | `Raithmir/zoraxy` |
| MikroTik | Router | `a1ad/mikrotik` |
| Cowrie | Honeypot | `PumbaLP/cowrie` |
| Endlessh | Honeypot | `crowdsecurity/endlessh` |
| sshesame | Honeypot | `thespad/sshesame` |

## Añadir uno

El ejemplo es con Traefik. En Radar, al elegir el programa en los datos de la entrada, **Cómo hacer que CrowdSec la lea** te da la orden con sus nombres.

1. En `compose.override.yml`, junto a `compose.yml`, monta la carpeta de sus registros. Si ya tienes ese fichero, añade solo la última línea:

   ```yaml compose.override.yml
   services:
     crowdsec:
       volumes:
         - /ruta/de/traefik/logs:/entradas/traefik:ro
   ```

2. Recrea CrowdSec para que la vea:

   ```sh
   docker compose up -d --no-deps crowdsec
   ```

3. En Radar, **Ajustes, Sistema, Entradas**, pulsa **Añadir** y elige el programa.

4. Abre la entrada, **Registros**, activa **Leer los registros de esta entrada** y elige la carpeta. Al guardar, Radar instala la colección en CrowdSec, comprueba que todo vale y lo aplica. Tarda menos de un minuto.

:::aviso El programa tiene que escribir en un fichero
Muchos contenedores solo escriben en su consola. Activa su registro de accesos en un fichero, dentro de una carpeta que puedas montar.
:::

## Si tu programa no está en la lista

Busca su colección en el [catálogo de CrowdSec](https://app.crowdsec.net/hub/collections). Sin una, CrowdSec no sabe leer sus registros. Si la tiene, se añade a mano:

1. En `compose.override.yml`, monta la carpeta de sus registros, como arriba, y añade a `crowdsec` un `environment` con `COLLECTIONS`: las que hay en `compose.yml` más la suya.
2. Crea `crowdsec/entradas/NOMBRE.yaml`. El `type` lo dice la página de la colección:

   ```yaml crowdsec/entradas/NOMBRE.yaml
   filenames:
     - /entradas/NOMBRE/*.log
   force_inotify: true
   labels:
     type: TIPO
   ```

3. Recrea CrowdSec con la orden de antes.
4. En Radar, añade la entrada con «Otro programa» y escribe en Registros `/entradas/NOMBRE/*`.

## Registros sin entrada

Si CrowdSec lee un fichero que no es de ninguna entrada, sale al final de la lista, en «Registros sin entrada». Desde ahí puedes asignarlo a una.

## Que no cuente para bloquear

En **Bloqueos** de cada entrada, **Usarla en el bloqueo automático** decide si lo que se detecte ahí puede bloquear a alguien. Déjalo apagado hasta que veas que no marca como ataque algo tuyo.
