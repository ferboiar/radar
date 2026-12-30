Una entrada es cada sitio por el que Internet llega a tu red: un router, un proxy inverso, un honeypot.
---
De cada una Radar necesita saber dos cosas: **quién llama** (sus registros) y **cómo cortarle** (sus bloqueos).

:::figura entrada Los registros van hacia Radar; los bloqueos vuelven a cada entrada.

## Dos formas de contar

| | Router | Proxy inverso, honeypot |
|---|---|---|
| Quién lee los registros | El colector de Radar | CrowdSec |
| Qué se cuenta | Cada intento de conexión | Cada ataque detectado |
| Quién bloquea | El cortafuegos del router | El filtro de Nginx Proxy Manager |

Un router solo ve que alguien ha probado un puerto. Un proxy ve qué página pedía, así que ahí lo interesante no es cada visita, sino los ataques.

## Añadir o editar una entrada

En **Ajustes, Sistema, Entradas** está la lista. Pulsa **Añadir** o el nombre de una para abrirla.

![La lista de entradas](entradas.webp 1440x900)

Cada entrada tiene tres apartados: **Datos**, **Registros** y **Bloqueos**.

![Los datos de una entrada](entrada-datos.webp 1440x900)

| Dato | Qué poner |
|---|---|
| Nombre | El que reconozcas de un vistazo |
| Programa que escribe el registro | De él depende la receta que Radar te prepara |
| Red o dirección | Opcional: su IP en tu red |
| Su IP pública | Cómo averiguarla, para no bloquearla nunca |
| Color e icono | Cómo se verá en toda la web |
| Registros | La ruta de sus ficheros, tal como la ve CrowdSec. Sirve para saber qué detección es de qué entrada |
| Notas | Lo que quieras recordar. Solo se ven aquí |

## Sus registros

En una entrada de router se elige cómo llegan sus registros: está explicado en [Router OpenWrt](/manual/router#otros-routers). En las demás se elige qué lee CrowdSec:

![Qué lee CrowdSec de una entrada](entrada-registros.webp 1440x900)

- **Leer los registros de esta entrada** lo activa o lo para, sin tocar el programa que los escribe.
- **Carpeta** es una de las que has montado para CrowdSec en `compose.override.yml`. Debajo salen algunos de los ficheros que contiene.
- **Ficheros** admite `*` en lugar de cualquier texto, como `*_access.log`. Radar propone los habituales de cada programa.

Al guardar, CrowdSec lo comprueba antes de usarlo. En «Lo que lee CrowdSec» ves después cuántas líneas ha leído de cada fichero.

## Su IP pública

Casi todas las conexiones domésticas tienen una IP que cambia. Radar la busca sola y la protege, sin que tengas que hacer nada:

- **La que dicen sus registros.** Para el router principal. Se sabe al instante, porque viene en cada intento.
- **La de la conexión de este servidor.** Para una entrada que está en la misma casa que Radar. Se pregunta cada cinco minutos a tres servicios, y tienen que coincidir dos.
- **La de un dominio que la sigue.** Para una entrada en otro lugar que tenga DNS dinámico.
- **No buscarla.** Si no tiene o no te interesa.

Las que encuentra salen en «Nunca bloquear» con el nombre de su entrada.

## Cambiar de entrada en el mapa

Con más de una, junto al total de la página principal hay un botón con el nombre de la que se ve. Púlsalo para pasar a la siguiente. El mapa se abre siempre con la primera de la lista; para que sea otra, pulsa **Mostrar primero** en ella.
