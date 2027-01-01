Cerrar la puerta a una IP, una red, un país o un operador, y volver a abrirla.
---
![Los bloqueos activos y el formulario para añadir uno](bloqueos.webp 1440x900)

Los bloqueos están reunidos por tipo: países, operadores, listas públicas, e IP y redes. Pulsa un grupo para ver lo que tiene dentro. El buscador busca en todos a la vez.

## Qué se puede bloquear

| Tipo | Hasta dónde llega |
|---|---|
| IP | Una dirección |
| Red | Un rango, como `203.0.113.0/24`. El máximo es `/16` |
| Varias IP | Las que marques en la lista |
| País | Todas sus redes |
| Operador | Todas las redes de una empresa |

En cada uno eliges cuánto dura, de 4 horas a 1 año, y puedes escribir el motivo. Los países y operadores se pueden bloquear también hasta que lo quites.

:::aviso Cuidado con países y operadores
Bloquear un operador grande puede dejar fuera a visitas legítimas y a ti mismo con los datos del móvil. Antes de confirmar, Radar te dice cuántas redes y direcciones son.
:::

## Cuánto tarda

| Dónde | IP y redes | Países, operadores y listas |
|---|---|---|
| Router | Unos 10 segundos | Hasta un minuto |
| Filtro del proxy | Unos segundos | Unos segundos |

Arriba de la página, Radar dice lo que **confirma** cada punto de entrada, no solo lo que ha pedido. Si falta algo por aplicar, lo verás ahí.

## Qué nota el bloqueado

Nada. No recibe un rechazo: sus conexiones se quedan esperando hasta que se cansan. Tampoco sabe que existe Radar.

## Bloquear casi todos los países

Si bloqueas casi todos, Bloqueos dice cuáles quedan abiertos en vez de enseñar una lista interminable. Con **Cambiar las excepciones** marcas los países que pueden entrar, y los demás siguen bloqueados. El tuyo no se puede quitar.

Lo que bloquees una a una sigue sin entrar, sea de donde sea.

## Desbloquear

Abre el grupo y pulsa **Desbloquear**. Para varias a la vez, márcalas. Con el buscador encuentras también la red que contiene a una IP.

Al hacerlo sale un aviso con **Deshacer**: el bloqueo vuelve con su motivo y el tiempo que le quedaba. Si el aviso ya se ha ido, puedes volver a bloquear desde el historial.

Una lista pública que bloquea cuenta como un solo bloqueo, tenga las redes que tenga. Si la desbloqueas, deja de bloquear en todas partes y sigue en observación.

## Listas públicas

Varios proyectos publican cada día las IP que están atacando en Internet. En **Bloqueos**, abajo, el apartado **Avanzado: listas públicas** deja observarlas y, si merecen la pena, bloquear con ellas:

1. Activa una lista. Radar la descarga y la actualiza dos veces al día. **Activarla no bloquea nada**: solo cuenta.
2. Déjala una semana. Radar cuenta cuántos de tus intentos venían de una IP de esa lista.
3. Mira a quién habría bloqueado. Si te convence, elige en **Bloquear en** el router, el proxy o los dos.

| Lo que ves | Qué significa |
|---|---|
| El porcentaje | Intentos que venían de esa lista en los últimos 7 días. Solo desde que la activaste |
| «En los 7 días de antes» | Un cálculo hacia atrás, mientras no hay dos días de medida. Suele salir alto, porque muchas IP entran en las listas después de atacar |
| «Solo están en esta lista» | Lo que se perdería si la quitases y dejases las demás |
| «A tus puertos abiertos» | Los que de verdad importan: a los demás el router ya no les abre |

En las entradas que no son el router se cuentan detecciones de CrowdSec, porque de ellas no hay intentos sueltos. Lo que ya bloquea el proxy no llega a CrowdSec, así que ahí el porcentaje baja al empezar a bloquear.

### Antes de bloquear

Las listas se equivocan a veces: una IP de móvil o de una oficina la usa mucha gente, y basta con que uno ataque. En **¿Está una IP en alguna?** comprueba la de tu móvil fuera de casa y la de tu trabajo. Si sale, añádela a «Nunca bloquear», que manda siempre sobre las listas.

:::aviso Si entras en casa desde fuera
Lo que se bloquea en el router tampoco puede entrar por tu VPN. La IP del móvil cambia, así que una lista grande puede dejarte sin entrar algún día. Desde casa siempre podrás quitarla.
:::

El router tarda hasta un minuto en aplicarlo y el proxy, unos segundos. Solo se bloquean las conexiones que empiezan fuera: tú puedes seguir abriendo cualquier web.

### Mantenerlas al día

Radar descarga cada lista activa cada 12 horas. En **Ajustes, Protección, Listas** se ve cómo está cada una:

| El punto | Qué significa |
|---|---|
| Verde | Está al día |
| Rojo | No se ha podido actualizar, y al lado dice por qué. Se sigue usando la anterior y se reintenta cada hora |
| Un aro gris | Está apagada, o se está descargando |

- **Actualizar ahora** descarga todas las activas. Se salta las de hace menos de 10 minutos, para no abusar de quien las publica.
- La que ha fallado tiene además su propio botón para reintentarlo.
- **Actualizarlas solas** se puede apagar. Hazlo solo por un motivo: una lista vieja bloquea a quien ya no ataca y deja pasar a quien ataca hoy.

Si la que falla está bloqueando, Radar avisa también por [Telegram](/manual/avisos) cuando pasa el plazo que elijas.

### Si una lista deja de existir

Ahí mismo puedes cambiar su dirección con el lápiz o quitarla con la papelera. Si quitas una de las que trae Radar, abajo queda un botón para recuperarla. Si solo la has cambiado, la flecha hacia atrás recupera la original.

### Añadir otra lista

En ese mismo apartado, escribe un nombre y su dirección. Radar la descarga en el momento: si no es una lista de IP, lo dice y no la guarda. Si lo es, queda en observación.

- La dirección tiene que empezar por `https://` y llevar a un servidor de Internet. Una de tu red no vale.
- Tiene que ser un fichero de texto, sin comprimir, de 25 MB y 250.000 redes como mucho.
- Cada línea empieza por una IP, una red (`203.0.113.0/24`) o un tramo (`203.0.113.1-203.0.113.9`). También valen las JSON con una red por línea. Las IPv6 se saltan.
- Puedes añadir hasta 20. Mira antes si su autor permite usarla y cada cuánto deja descargarla.

## Historial

**Historial** guarda quién bloqueó qué, cuándo y por qué, incluido lo que hizo el bloqueo automático. Está ordenado por días, y lo que se hizo a la vez ocupa una sola línea: púlsala para ver cada IP.

En lo que se desbloqueó y sigue sin bloquear, **Volver a bloquear** te deja elegir otra vez cuánto dura.

:::consejo Si te has bloqueado a ti
Entra en Radar desde tu red local, que está en «Nunca bloquear», y desbloquea tu IP. Si no puedes abrir la web, hazlo en el servidor:

```sh
docker exec crowdsec cscli decisions delete --ip TU_IP
```
:::
