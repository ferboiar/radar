Una orden instala Radar, su base de datos y CrowdSec.
---
## 1. Ejecutar el instalador

En la carpeta de Radar:

```sh
sh instalar.sh
```

En un NAS Synology, o si tu usuario no puede usar Docker, ejecútalo con `sudo`.

Primero comprueba el servidor, luego pregunta y después trabaja solo unos minutos. Al final verás algo así:

```salida
Radar está en marcha: http://192.168.1.20:8120
Ábrelo y elige tu contraseña con este código: XXXX-XXXX
```

Con eso ya puedes [entrar por primera vez](/manual/primer-acceso).

:::consejo Sin preguntas
`sh instalar.sh --si` acepta todo lo que propone. Sirve para probar Radar en un equipo que no tenga nada más.
:::

Radar se descarga ya preparado. Si has cambiado su código, usa `sh instalar.sh --construir` para que se construya en tu servidor.

## 2. Si se detiene

Dice qué falta. Arréglalo y ejecútalo otra vez: conserva las claves y las respuestas, y sigue donde estaba. Repetirlo cuando todo funciona no cambia nada.

Para cambiar una respuesta ya dada, edita su línea en `.env` o bórrala para que vuelva a preguntar.

:::consejo Si algo no arranca
El motivo suele estar en la última línea de su registro: `docker compose logs --tail 20 radar`. En [Solución de problemas](/manual/problemas) están los casos más comunes.
:::

## Qué ha hecho

- Ha creado `.env`, con cinco claves al azar que solo puedes leer tú. No tienes que apuntarlas ni escribirlas en ningún sitio.
- Ha creado las carpetas y ha dado a cada programa permiso solo sobre las suyas.
- Ha descargado las imágenes de Radar y de las demás piezas. Si la de Radar no se puede descargar, la construye.
- Ha dado de alta en CrowdSec a Radar, a la consola y al router, y ha dejado puesta la conexión.
- Si le has dado algo propio de tu servidor, lo ha escrito en `compose.override.yml`.

:::aviso
`.env` contiene todas las claves. No lo subas a un repositorio ni lo compartas al pedir ayuda.
:::

## Lo propio de tu servidor

`compose.yml` no se toca: al actualizar Radar se sustituye por el nuevo. Lo que sea solo de tu servidor va en `compose.override.yml`, que Docker suma a ese. Hay un ejemplo en `ejemplo.override.yml`.

Después de cambiarlo, comprueba que es correcto y aplícalo. La primera orden no debe contestar nada:

```sh
docker compose config -q && docker compose up -d
```
