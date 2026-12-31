Elegir la contraseña y dejar Radar a tu gusto en cinco minutos.
---
## Entrar

Abre `http://IP_DEL_SERVIDOR:8120`. La primera vez te pide elegir una contraseña, con el código que te dio el instalador. Si lo has perdido, sale también en el registro:

```sh
docker logs --tail 20 radar
```

![La primera vez, Radar pide el código y una contraseña nueva](primera-vez.webp 1440x900)

El código demuestra que quien elige la contraseña tiene acceso al servidor, y no otra persona de tu red. Las siguientes veces solo se pide la contraseña. La sesión dura siete días en cada navegador. Tras diez contraseñas falladas seguidas, Radar deja de aceptar intentos durante unos minutos.

## La puesta en marcha

En una instalación nueva, lo siguiente que sale es una guía. Primero pregunta qué tienes:

- **Tu router**: uno con OpenWrt, otro que pueda enviar sus registros, o ninguno que puedas conectar.
- **Algo más**: un proxy inverso, un honeypot o los dos.

Con eso enseña solo los pasos que te hacen falta, con las órdenes ya escritas para copiarlas. Donde haga falta un dato, como la dirección del router, lo escribes y la orden cambia sola.

![Los pasos de la puesta en marcha, con las órdenes ya escritas](puesta-en-marcha.webp 1440x900)

No hay que decirle que has acabado un paso: Radar lo comprueba cada pocos segundos y lo marca cuando funciona de verdad. Los opcionales se pueden dejar para otro día.

:::consejo Se puede dejar a medias
Con **Seguir más tarde** vas al mapa, donde un aviso te lleva de vuelta. Después la tienes siempre en **Ajustes, Sistema, Estado**, al final. Si más adelante montas un proxy, vuelve ahí, pulsa **Cambiarlo** y márcalo.
:::

Los detalles de cada parte están en [Router OpenWrt](/manual/router), [Nginx Proxy Manager](/manual/proxy) y [Otros programas](/manual/otras-entradas).

## Lo que no está en la guía

1. **Revisa la zona horaria** en Ajustes, Sistema, General. En una instalación nueva Radar toma la de tu navegador.
2. **Ponle nombre a tu entrada** en Ajustes, Sistema, Entradas: por ejemplo, «Casa». Elige también su color y su icono.
3. **Comprueba «Nunca bloquear»** en Ajustes, Protección, Bloqueo automático. Vienen las redes privadas. Si usas Tailscale, añade `100.64.0.0/10`.
4. **Mira el estado** en Ajustes, Sistema, Estado. Ahí se ve de un vistazo si algo falla.

![El estado de cada entrada y de los contenedores](estado.webp 1440x900)

## El menú

Arriba están las cuatro páginas: **Mapa**, **Análisis**, **Detecciones** y **Bloqueos**, y el buscador de IP. La rueda dentada de arriba a la derecha tiene tres opciones: **Ajustes**, **Manual** (este, en otra pestaña) y **Salir**.

## Si olvidas la contraseña

Desde el servidor puedes pedir un código para elegir otra. Se cierran todas las sesiones:

```sh
docker exec radar node src/reset-password.js
```
