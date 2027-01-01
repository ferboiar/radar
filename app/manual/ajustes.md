Todo lo demás que se puede cambiar desde la web, y dónde está.
---
## Cómo se guarda

- Los **interruptores** que van solos, como los de los avisos, se guardan al tocarlos. Al lado sale «Guardado», con **Deshacer**, durante cuatro segundos. Después, para volver atrás, toca otra vez el interruptor.
- Los **formularios**, con varios datos que van juntos, se guardan con su botón. Mientras no lo pulses, dice «Cambios sin guardar», y el navegador te avisa si vas a salir.

## Aspecto

- **Tema**: cuatro temas, y los colores de cada uno a tu gusto. La vista previa cambia al momento, pero no se guarda hasta que pulsas Guardar.
- **Ubicación**: dónde está cada entrada en el mapa. Búscala por su dirección, pulsa en el mapa o escribe las coordenadas. Sin elegirla, se usa la aproximada de tu IP pública.
- **Puertos**: nombres para tus servicios, como `51820 WireGuard`.

![Los temas y sus colores](tema.webp 1440x900)

### Quién busca las direcciones

Las busca el servicio gratuito de OpenStreetMap, que mantienen voluntarios. Si prefieres otro, abre **Cambiar el buscador de direcciones** al final de Ubicación:

- **Otro servidor**: uno con Nominatim, el programa que usa OpenStreetMap. Puede estar en tu red. Al guardarlo, Radar comprueba que responde y te pide la contraseña.
- **Nadie**: el buscador desaparece. Sitúas las entradas en el mapa o con sus coordenadas, y el dibujo de las calles se sigue descargando de OpenStreetMap.

## Sistema

- **Estado**: si llegan los registros, si se aplican los bloqueos y si funcionan los contenedores, con botones para reiniciarlos, pararlos y arrancarlos. Abajo está la [puesta en marcha](/manual/primer-acceso#la-puesta-en-marcha), por si añades algo más.
- **General**: versión de Radar, zona horaria, nombres por los que se entra y base de geolocalización.
- **Retención**: cuánto guardan Radar y CrowdSec.
- **Backup**: [copias de seguridad](/manual/copias), y descargas para Excel.
- **Entradas**: se explican en [Qué es una entrada](/manual/entradas).
- **CrowdSec**: conexión con CrowdSec y enlace a su consola.
- **Base de datos**: conexión con PostgreSQL.

Los límites de las detecciones, los avisos y las claves de reputación están en **Protección**: míralos en [Bloqueo automático](/manual/proteccion) y [Avisos por Telegram](/manual/avisos).

### Ver los contenedores

En **Estado**, dentro de «Común a todas», la línea **Contenedores** dice si funcionan todos. Púlsala para ver cada uno, cuánto lleva encendido y sus botones:

- **Reiniciar**: lo para y lo vuelve a arrancar.
- **Parar**: se queda parado hasta que lo arranques. Ni `radar` ni la base de datos lo tienen: sin ellos no podrías volver a entrar para arrancarlos.
- **Arrancar**: solo sale si está parado.

Antes de reiniciar o parar, un aviso explica qué dejará de funcionar. Hasta que no pulsas **Aceptar** no se hace nada.

:::aviso Si la base de datos se para por su cuenta
Nadie puede entrar en Radar mientras esté parada. El navegador que ya tenía la sesión abierta puede levantarla desde Ajustes, con **Reiniciar**.
:::

Para los demás contenedores, Radar necesita acceso a Docker. Es opcional: sin él, Estado dice igualmente si cada pieza responde. Cómo se quita está en [Seguridad](/manual/seguridad#que-puede-hacer-cada-pieza).

Radar sabe cuál es cada contenedor por las conexiones que ya usa: no hay que decirle ningún nombre. Si no puede saberlo, en ese contenedor sale **Decir qué contenedor es**. Pasa cuando la conexión va por una IP que no es de ninguno. Eliges cuál es, o que no está en este servidor, y no lo vuelve a preguntar.

### Versión, zona horaria, nombres y geolocalización

![Los ajustes generales](general.webp 1440x900)

- **Versión de Radar**: cuál tienes y si hay otra. **Comprobar ahora** la busca en el momento, y si apagas **Buscar versiones nuevas cada día** solo se busca ahí. Los pasos están en [Actualizar](/manual/actualizar#desde-radar).
- **Zona horaria**: con ella se cuentan los días y se escriben las horas, también en los avisos.
- **Nombres para entrar**: solo hacen falta si abres Radar con un nombre completo, como `radar.ejemplo.net`. Por la IP y por nombres de la red local se entra siempre.
- **Base de geolocalización**: dice de qué país, ciudad y operador es cada IP. Actívale **Actualizarla sola cada mes** y olvídate de ella. Los detalles están en [Actualizar](/manual/actualizar#base-de-geolocalizacion).

### Cuánto se guarda

![Lo que guardan Radar y CrowdSec](retencion.webp 1440x900)

| Qué | Por defecto | Se puede elegir |
|---|---|---|
| Detalle de cada intento | 90 días | 30 días, 90 días, 6 meses o 1 año |
| Totales por día, IP y puerto | 1 año | 1, 2 o 5 años, o siempre |
| Alertas de CrowdSec | 13 meses y 50.000 como mucho | De 30 días a 13 meses, y 10.000, 50.000 o 200.000 |
| Notas y lista de IP | Siempre | |

Los periodos largos del mapa usan los totales, así que puedes guardar poco detalle sin perder la vista general. Debajo sale cuánto ocupa todo.

:::aviso Guardar menos borra
Al elegir un tiempo más corto se borra lo que quede fuera, y no se puede recuperar. Radar te pregunta antes.
:::

### Exportar a Excel

En **Backup**, **Exportar a CSV** descarga cada intento o la lista de IP del periodo que elijas. Es para consultarlo: para poder volver atrás, haz una [copia de seguridad](/manual/copias).

### Conexión con CrowdSec

Radar entra en CrowdSec con el usuario que le creaste al instalarlo. Si cambias su contraseña o su dirección, dilo aquí: **Comprobar** prueba los datos sin guardarlos. En **Dar de alta a Radar en CrowdSec** está la orden para crear el usuario otra vez.

Más abajo eliges si Radar enlaza la consola de CrowdSec y dónde está.

### Cambiar de base de datos

1. Crea antes la base de datos y su usuario en el servidor nuevo.
2. Escribe los datos y pulsa **Comprobar**. No cambia nada todavía.
3. Pulsa **Guardar y conectar**.

:::aviso El historial no se copia
Se queda en la base de datos de antes. Para llevártelo, haz una [copia](/manual/copias) antes de cambiar y recupera el historial después.
:::

## Cuenta

Cambiar la contraseña, ver los navegadores que tienen la sesión abierta y cerrarlos.

## Acerca de

La versión que tienes, qué ha cambiado en cada una y los programas en los que se apoya Radar.
