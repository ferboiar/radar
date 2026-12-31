Copiar los ficheros y saber qué te va a preguntar el instalador.
---
:::figura pasos Lo que vas a hacer, por orden.

## 1. Copiar Radar al servidor

Elige una carpeta que esté en tus copias de seguridad. En el manual es `/opt/radar`; en un NAS Synology suele ser `/volume1/docker/radar`. Descárgalo en ella y entra:

```sh
git clone https://github.com/ferboiar/radar.git /opt/radar
cd /opt/radar && ls
```
```salida
CONTRIBUTING.md  LICENSE  README.md  SECURITY.md  app  compose.yml  crowdsec  dev-local.ps1
ejemplo.env  ejemplo.override.yml  instalar.sh  nginx-pm  router
```

Si el servidor no tiene `git`, abre [la página de Radar en GitHub](https://github.com/ferboiar/radar), pulsa **Code**, **Download ZIP** y descomprímelo en esa carpeta.

## 2. Pensar las respuestas

El instalador propone una respuesta para cada cosa. En la mayoría de los casos basta con aceptarlas.

| Pregunta | Qué contestar |
|---|---|
| Dirección de este servidor | Su IP en tu red. Es donde el router buscará a Radar, así que no debe cambiar |
| Zona horaria | La tuya, como `Europe/Madrid` |
| ¿Crear una base de datos? | Sí, salvo que ya tengas un PostgreSQL y quieras usarlo |
| ¿Instalar la consola de CrowdSec? | Es opcional. Radar ya enseña las detecciones y los bloqueos |
| ¿Tienes Nginx Proxy Manager? | Si lo tienes en este servidor, la carpeta de sus registros |

Si algún puerto está ocupado, propone otro libre.

### Usar un PostgreSQL que ya tengas

:::pestanas
=== En un contenedor
Contesta que no quieres crear una base de datos y escribe el nombre de su contenedor. El instalador se conecta a su red de Docker y, si le dejas, crea en él el usuario y la base de datos `radar`. No toca nada más.
=== En otro equipo
Contesta que no quieres crear una base de datos y escribe su dirección. El instalador te enseña las dos órdenes que tienes que ejecutar allí y espera.

Después de entrar, en **Ajustes, Sistema, Base de datos** puedes activar el cifrado.
:::

:::nota La carpeta de los registros de Nginx Proxy Manager
Es la que contiene ficheros como `proxy-host-1_access.log`. Suele llamarse `log` o `logs` dentro de la carpeta de configuración de ese contenedor. Si no la sabes ahora, contesta que no: se puede [añadir después](/manual/proxy).
:::
