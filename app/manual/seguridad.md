Radar sabe mucho de tu red. Unas pocas medidas para que solo lo sepas tú.
---
## Lo imprescindible

- No abras a Internet ninguno de sus puertos.
- Usa una contraseña única y larga.
- Mantén `.env` con permisos `600`.
- Actualiza Docker, el sistema y las imágenes.

## Entrar desde fuera de casa

:::pestanas
=== Con una VPN
Es lo recomendable. Con WireGuard o Tailscale entras como si estuvieras en casa y Radar no se publica. Tu móvil usará la misma dirección de siempre, o el nombre `.ts.net` de Tailscale, que Radar ya admite.
=== Con un proxy inverso
Solo dentro de tu red o con una lista de acceso delante. Escribe antes el nombre por el que vas a entrar en **Ajustes, Sistema, General**. Sin eso contesta «Radar no conoce este nombre». Es una protección contra páginas que intentan llegar a Radar desde tu propio navegador.
:::

## HTTPS

Dentro de tu red, `http://` funciona, pero la contraseña viaja sin cifrar. Si tienes un proxy inverso con un certificado, ponle a Radar un nombre y pásalo por él:

| En el proxy | Valor |
|---|---|
| Dominio | `radar.ejemplo.net` |
| Destino | `http://IP_DEL_SERVIDOR:8120` |
| Lista de acceso | Solo tus redes privadas |
| Forzar SSL | Sí |

:::consejo Un certificado sin publicar nada
Con Let's Encrypt y la validación por DNS puedes tener un certificado de verdad para un nombre que solo existe en tu red.
:::

## Aceptar registros solo del router

Cualquier equipo de tu red podría enviar registros falsos al puerto 1514. Para admitir solo los de tu router, abre su entrada en **Ajustes, Sistema, Entradas**, apartado **Registros**, y pulsa **Admitir** junto a la dirección que está enviando. Con Docker puede ser una interna, como `172.20.0.1`.

## Con quién habla Radar en Internet

Radar no publica ni comparte tus registros. Solo sale fuera para esto:

- Preguntar a GitHub, una vez al día, si hay una versión nueva, y descargarla si pides actualizar. No envía nada tuyo, y se puede [apagar](/manual/ajustes#version-zona-horaria-nombres-y-geolocalizacion).
- Descargar la base de geolocalización, cuando la actualizas.
- Saber cuál es la IP pública de cada entrada. Pregunta a Cloudflare, Amazon o ipify, que solo ven esa IP.
- Descargar las [listas públicas](/manual/bloqueos#listas-publicas) que actives. Las baja enteras: su autor no sabe qué IP te interesan.
- Mirar la reputación y el operador de una IP cuando abres su página. Esos servicios sí ven por qué IP preguntas.
- Enviarte los avisos por Telegram, si los activas. Llevan IP y puertos.
- Llevar las [copias de seguridad](/manual/copias) a la nube, si eliges OneDrive, Google Drive, Box o un WebDAV de fuera. Con contraseña, ese servicio no puede leerlas.
- Buscar una dirección en OpenStreetMap, si sitúas una entrada en el mapa. Puedes [cambiar de buscador o apagarlo](/manual/ajustes#quien-busca-las-direcciones).

## Qué puede hacer cada pieza

- La web y el colector funcionan sin privilegios y sin acceso a Docker.
- El proceso principal de `radar` es el único que habla con Docker, porque quien manda en Docker manda en el servidor. No abre puertos. Sabe arrancar, parar y reiniciar los contenedores que usa Radar, y ponerse la última versión.
- Para actualizar, la web solo le puede pedir «actualiza». Qué versión es lo decide el proceso principal: siempre la publicada en `ferboiar/radar` y siempre más nueva. Ni otra imagen ni una versión anterior.
- Mientras dura el cambio hay un contenedor más, `radar-actualizador`, con acceso a Docker y a la carpeta de Radar, y sin red. Usa las herramientas oficiales de Docker y se borra al acabar.
- El programa es de solo lectura: ni la web ni el colector pueden cambiarlo.
- Quien entre en Radar con tu contraseña podrá parar contenedores de tu servidor y actualizar Radar. Si prefieres que nadie pueda, quita de `compose.yml` la línea de `/var/run/docker.sock` y ejecuta `docker compose up -d radar`: lo demás funciona igual.
- A CrowdSec, Radar solo le puede pedir números y nombres. CrowdSec los revisa antes de usarlos.
- Las claves que escribes en Ajustes se guardan en `config/`, que solo puede leer Radar, y nunca se vuelven a enseñar.
- El router solo puede **leer** la lista de bloqueos: su clave no sirve para añadir ni quitar.
- El manual se puede leer sin contraseña, porque no contiene ningún dato tuyo.
