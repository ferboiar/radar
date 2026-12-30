Las palabras que salen en Radar y en este manual.
---
## Red

- **IP pública**: la dirección con la que tu red sale a Internet. En casa suele cambiar de vez en cuando.
- **Red privada**: direcciones que solo valen dentro de casa, como `192.168.1.20`.
- **Rango o CIDR**: un grupo de direcciones. `203.0.113.0/24` son las 256 que empiezan por `203.0.113`.
- **Puerto**: un número que identifica un servicio. El 443 es la web cifrada; el 22, SSH.
- **Operador o ASN**: la empresa dueña de una red. Puede ser un proveedor de Internet o uno de servidores.
- **DNS dinámico**: un nombre que apunta siempre a tu IP pública aunque cambie.
- **UPnP**: permite a los aparatos abrir puertos en el router sin preguntar.

## Piezas

- **Punto de entrada**: cada equipo o programa que recibe conexiones de Internet.
- **Proxy inverso**: recibe todas las visitas y las reparte entre tus sitios.
- **Honeypot**: un servicio falso que solo sirve para que piquen los atacantes.
- **Bouncer**: el programa que aplica los bloqueos de CrowdSec. En el router es `radar-bouncer`.
- **Filtro**: lo que hace de bouncer dentro de Nginx Proxy Manager.
- **Syslog**: la forma habitual de enviar registros de un equipo a otro.

## En Radar

- **Intento**: una conexión nueva que alguien ha probado contra tu router.
- **Detección**: un comportamiento que CrowdSec reconoce como ataque.
- **Simulación**: CrowdSec detecta, pero deja que Radar decida si bloquear.
- **Regla**: la descripción de un comportamiento sospechoso. Sus límites dicen cuánto hace falta para que salte.
- **Colección**: el paquete con el que CrowdSec aprende a leer un programa y reconocer sus ataques. Radar las instala por ti.
- **Base de geolocalización**: el fichero que dice de qué país, ciudad y operador es cada IP.
- **Exposición**: los puertos que tu router acepta desde Internet.
- **Reputación**: lo que dicen de una IP las listas públicas de atacantes.
