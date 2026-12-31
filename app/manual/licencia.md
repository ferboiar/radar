Qué puedes hacer con Radar, y qué lleva dentro que no es suyo.
---
## La licencia de Radar

Radar es software libre, con licencia [AGPL-3.0](/licencia.txt), versión 3 o posterior. En pocas palabras:

- **Puedes** usarlo donde quieras, también en una empresa, mirar cómo está hecho, cambiarlo y repartirlo.
- **Si repartes una versión cambiada**, o dejas que otros la usen por la red, tienes que darles su código con esta misma licencia.
- **No tiene garantía.** Radar ayuda a proteger tu red, pero no puede asegurar que nadie entre.

Esto es un resumen: lo que vale es el texto completo.

El código está en [github.com/ferboiar/radar](https://github.com/ferboiar/radar). También lo enlaza **Ajustes, Acerca de**. Si publicas tu propia versión, cambia ese enlace en `app/public/components.js` para que lleve a tu código.

## Lo que no es de Radar

Las tipografías, los iconos y las bibliotecas que usa son de otras personas, y cada una conserva su licencia. Están todas, con su texto, en los [avisos de terceros](/avisos.txt).

CrowdSec, su consola, PostgreSQL y el programa que bloquea en el router no van dentro de Radar: se descargan de sus autores y son programas aparte.

## Si lo usas en una empresa

La licencia de Radar lo permite, pero algunos de los servicios que consulta solo son gratis para uso no comercial. Mira antes las condiciones de estos:

| Servicio | Para qué lo usa Radar | Cómo dejar de usarlo |
|---|---|---|
| [Turris Sentinel](https://view.sentinel.turris.cz) | Lista pública | Desactívala en Bloqueos, Listas |
| [AbuseIPDB](https://www.abuseipdb.com/legal) | Lista pública y, con tu clave, la página de cada IP | Desactiva la lista en Bloqueos, Listas, y quita la clave en Ajustes, Protección, Reputación |
| [FireHOL, nivel 1](https://iplists.firehol.org) | Lista pública. Junta las de varios autores | Desactívala en Bloqueos, Listas |
| [Shodan InternetDB](https://internetdb.shodan.io) | Página de cada IP | No se puede apagar: se consulta al abrir esa página |
| [SANS ISC](https://isc.sans.edu/api/) | Página de cada IP. Vale para proteger la red de tu empresa, pero no para revender sus datos | No se puede apagar |
| [VirusTotal](https://www.virustotal.com) | Página de cada IP, solo con tu clave | Quita la clave en Ajustes, Protección, Reputación |

Las listas empiezan apagadas: no se descarga ninguna hasta que la actives.

## Mapas y ubicaciones

- La ubicación de cada IP sale de [DB-IP](https://db-ip.com), con licencia CC BY 4.0. Si publicas una captura o un informe con esos datos, cita su origen.
- El mapa de calles y el buscador de direcciones son de [OpenStreetMap](https://www.openstreetmap.org/copyright). Los mantienen voluntarios: Radar solo los usa cuando sitúas una entrada, y busca una dirección cada vez. Si vas a buscar muchas, [pon tu propio servidor](/manual/ajustes#quien-busca-las-direcciones).
