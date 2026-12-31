Las piezas de Radar, qué hace cada una y por dónde pasan los datos. Entenderlo ayuda mucho cuando algo no va.
---
:::figura arquitectura Las piezas y por qué puerto habla cada una. En rojo, el camino de los bloqueos.

## Las piezas

| Contenedor | Qué hace | Si se para |
|---|---|---|
| `radar` | La página, los avisos, el bloqueo automático, la base de geolocalización y el colector, que recibe los registros del router y los guarda | No puedes entrar y se pierden los intentos de ese rato; los bloqueos siguen puestos |
| `crowdsec` | Analiza los registros y guarda la lista de bloqueos | No hay detecciones nuevas; los bloqueos siguen en el router |
| `crowdsec-web-ui` | Consola de CrowdSec, para mirar el detalle. Es opcional | Nada más deja de funcionar |
| `radar-db`, o tu PostgreSQL | Base de datos: historial, notas y ajustes | Radar no puede guardar ni enseñar nada |

Dentro de `radar`, la web y el colector son procesos separados: si uno falla, el otro sigue. Un tercero, muy pequeño, los arranca y los levanta si se caen.

En el router trabajan además tres programas pequeños: uno aplica los bloqueos, otro la lista de países y otro repara lo que falte. Se explican en [Router OpenWrt](/manual/router).

## El camino de un intento

1. Alguien prueba un puerto de tu IP pública.
2. El router lo rechaza, como siempre, y anota una línea en su registro.
3. Esa línea viaja por tu red local hasta `radar`, al puerto 1514.
4. El colector averigua el país y el operador, y guarda el intento en PostgreSQL.
5. También lo escribe en `logs/router.log`, que CrowdSec lee.
6. Unos segundos después aparece en el mapa.

Un proxy inverso es distinto: escribe sus propios ficheros de registro y CrowdSec los lee directamente.

## El camino de un bloqueo

1. Tú bloqueas una IP, o lo hace el bloqueo automático.
2. Radar lo apunta en CrowdSec, que guarda la lista.
3. El router pregunta por la lista cada 10 segundos y descarta lo que venga de esa IP.
4. Si has instalado el filtro del proxy, Radar le deja la misma lista y también corta ahí.

Los países y operadores enteros son miles de redes, así que van por otro camino: Radar prepara la lista y el router la recoge cada minuto.

:::nota Por qué CrowdSec está en «simulación»
CrowdSec detecta y anota, pero no bloquea por su cuenta. Quien decide es Radar: así puedes activar, ajustar o parar el bloqueo al momento y siempre se respeta lo que has puesto en «Nunca bloquear». No cambies ese ajuste.
:::

## Cómo cambia Radar los ajustes de CrowdSec

Bloquear y desbloquear se pide a CrowdSec por la red, con un usuario propio. Los límites de las reglas, los registros que lee y cuánto guarda van por otro lado: una carpeta que comparten los dos, `crowdsec/radar`.

1. Radar deja ahí lo que has elegido, solo números y nombres.
2. Un programa dentro del contenedor de CrowdSec lo revisa y lo prueba.
3. Si vale, CrowdSec se recarga con ello. Si no, sigue como estaba y Radar te dice por qué.

Así la web no necesita acceso a Docker ni a los ficheros de configuración de CrowdSec. Cómo se arrancan y paran contenedores está en [Seguridad](/manual/seguridad#que-puede-hacer-cada-pieza).

## Qué sale de tu red

Todo se guarda en tu servidor. Radar solo pregunta fuera en estos casos:

- Al abrir la página de una IP, a servicios públicos de reputación. Reciben esa IP, nunca datos tuyos.
- Al actualizar la base de geolocalización, a DB-IP. Se descarga entera: DB-IP no sabe qué IP miras.
- Al usar el mapa de calles de Ajustes, a OpenStreetMap. El buscador de direcciones se puede cambiar por otro o apagar.
- Cada cinco minutos, a tres servicios que contestan cuál es tu IP pública, para no bloquearla nunca.
- Una vez al día, a GitHub, para saber si hay una versión nueva. No envía nada, y se puede apagar.
- Al enviar un aviso, a Telegram, si lo has configurado.
- Al hacer una [copia de seguridad](/manual/copias), al destino que hayas elegido.

CrowdSec está configurado sin conexión con su servicio central: ni envía tus detecciones ni recibe listas de otros. Solo sale a Internet para descargar reglas de su catálogo, al arrancar y cuando añades una entrada de un programa nuevo.
