Todo lo que se sabe de una IP, para decidir si merece un bloqueo.
---
Pulsa una IP en cualquier lista o escríbela en el buscador de arriba. También puedes buscar una red entera, como `203.0.113.0/24`.

![La página de una IP](ficha-ip.webp 1440x900)

## Qué mirar primero

Arriba, una frase dice si conviene bloquearla y por qué. Sale de lo que publican otros sobre ella y de cuánto insiste. Es un consejo: quien decide eres tú. Para comprobarlo, mira:

1. **Reputación**: cuántas listas públicas de atacantes la señalan.
2. **Puertos que ha probado**: muchos distintos es un barrido; el mismo muchas veces es que busca algo concreto.
3. **Qué ha detectado CrowdSec**: el tipo de ataque, si lo hay.
4. **Operador**: un proveedor de alojamiento es más sospechoso que una conexión doméstica.

| Lo que ves | Qué suele ser | Qué hacer |
|---|---|---|
| Un intento, un puerto | Ruido de Internet | Nada |
| Muchos puertos en poco tiempo | Un barrido | Bloquear unos días |
| Insiste en SSH, RDP o bases de datos | Busca contraseñas débiles | Bloquear y comprobar que ese puerto está cerrado |
| Shodan, Censys o una universidad | Investigación | Nada, o bloquear si te molesta |
| Pide páginas como `/.env` a tu proxy | Busca fallos | Bloquear |

## Notas

Escribe lo que averigües en **Notas**. Se conserva siempre, aunque se borre el detalle de los intentos, y la verás si vuelve.

## Bloquear desde aquí

El botón **Bloquear** deja elegir entre la IP, su red o su operador entero. Se explica en [Bloquear y desbloquear](/manual/bloqueos).

Si la bloquea una lista pública, la página dice cuál y en qué entrada. Se puede bloquear también a mano: así sigue bloqueada aunque un día salga de la lista.
