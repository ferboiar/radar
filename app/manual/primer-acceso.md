Elegir la contraseña y dejar Radar a tu gusto en cinco minutos.
---
## Entrar

Abre `http://IP_DEL_SERVIDOR:8120`. La primera vez te pide elegir una contraseña, con el código que te dio el instalador. Si lo has perdido, sale también en el registro:

```sh
docker logs --tail 20 radar
```

![La primera vez, Radar pide el código y una contraseña nueva](primera-vez.webp 1440x900)

El código demuestra que quien elige la contraseña tiene acceso al servidor, y no otra persona de tu red. Las siguientes veces solo se pide la contraseña. La sesión dura siete días en cada navegador. Tras diez contraseñas falladas seguidas, Radar deja de aceptar intentos durante unos minutos.

## Lo primero que conviene hacer

1. **Revisa la zona horaria** en Ajustes, Sistema, General. En una instalación nueva Radar toma la de tu navegador.
2. **Descarga la base de geolocalización** ahí mismo, con su botón. Es gratuita y dice de qué país y operador es cada IP. Activa también **Actualizarla sola cada mes**.
3. **Ponle nombre a tu entrada** en Ajustes, Sistema, Entradas: por ejemplo, «Casa». Elige también su color y su icono.
4. **Comprueba «Nunca bloquear»** en Ajustes, Protección, Bloqueo automático. Vienen las redes privadas. Si usas Tailscale, añade `100.64.0.0/10`.
5. **Mira el estado** en Ajustes, Sistema, Estado. CrowdSec ya debe salir conectado.

![El estado de cada entrada y de los contenedores](estado.webp 1440x900)

:::nota El mapa estará vacío
Hasta que conectes una entrada no hay nada que enseñar. Es el siguiente paso: [Router OpenWrt](/manual/router), o [Qué es una entrada](/manual/entradas) si tienes otra cosa.
:::

## El menú

Arriba están las cuatro páginas: **Mapa**, **Análisis**, **Detecciones** y **Bloqueos**, y el buscador de IP. La rueda dentada de arriba a la derecha tiene tres opciones: **Ajustes**, **Manual** (este, en otra pestaña) y **Salir**.

## Si olvidas la contraseña

Desde el servidor puedes pedir un código para elegir otra. Se cierran todas las sesiones:

```sh
docker exec radar node src/reset-password.js
```
