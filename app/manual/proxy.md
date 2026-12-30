Ver quién ataca a tus sitios publicados con Nginx Proxy Manager y cortarle antes de que llegue a ellos.
---
Son dos partes independientes. Con la primera, CrowdSec lee sus registros y Radar enseña los ataques. Con la segunda, el proxy corta a los bloqueados.

:::nota Imagen compatible
El filtro está probado con `jlesage/nginx-proxy-manager`, donde la carpeta de configuración es `/config`. Con otras imágenes puedes hacer la primera parte, pero no la segunda.
:::

## Parte 1: leer sus registros

1. En `compose.override.yml`, monta la carpeta de registros con tu ruta. Si no tienes ese fichero, copia `ejemplo.override.yml`:

   ```yaml compose.override.yml
   services:
     crowdsec:
       volumes:
         - /ruta/de/nginx-pm/config/log:/entradas/nginx-pm:ro
   ```

2. Recrea CrowdSec:

   ```sh
   docker compose up -d --no-deps crowdsec
   ```

3. En Radar, **Ajustes, Sistema, Entradas**, pulsa **Añadir**. Elige «Nginx Proxy Manager», escribe en Registros `/entradas/nginx-pm/*` y guarda.

4. Abre su apartado **Registros**. **Leer los registros de esta entrada** debe estar activado, con la carpeta `nginx-pm` y los ficheros `*_access.log` y `*_error.log`. Si no, elígelos y guarda.

Visita uno de tus sitios y vuelve a **Registros**: en «Lo que lee CrowdSec», el número de líneas debe subir.

## Parte 2: cortar a los bloqueados

:::figura proxy El filtro va dentro del proxy, delante de tus sitios.

Radar escribe la lista en una carpeta que comparte con el proxy. Un pequeño programa dentro de nginx la mira cada pocos segundos y cierra la conexión a quien esté en ella. No cambia puertos, no toca los certificados y no hay que reiniciar el proxy.

Radar prepara las órdenes con tus rutas:

1. Abre tu entrada, **Bloqueos**, y despliega **Ajustes del filtro**.
2. Escribe la carpeta de configuración del proxy en el servidor y el nombre de su contenedor. Guarda.
3. Despliega **Instalar el filtro** y sigue las órdenes por orden.

![Los bloqueos de una entrada, con lo que falta por hacer](entrada-bloqueos.webp 1440x900)

La lista de comprobación de arriba se actualiza sola: cada paso se marca cuando está hecho.

:::aviso Haz la copia de seguridad
Es la primera orden de la lista. Si algo sale mal, con ella vuelves atrás en un minuto.
:::

:::consejo Comprueba desde fuera
Después de instalarlo, abre tus sitios con el móvil sin wifi. Desde dentro de casa la conexión puede ir por otro camino y no probaría nada.
:::

## Pausar el filtro

En **Ajustes del filtro**, apaga **Aplicar los bloqueos**. En unos segundos deja pasar a todos, sin reiniciar nada.

## Cortar antes del cifrado

Es una opción avanzada. Normalmente, un bloqueado que ya conoce tu dominio llega a ver el certificado antes de que se le corte. Con esta opción no ve nada.

A cambio hay que mover un puerto interno del proxy y recrear su contenedor. Los puertos del router y los publicados en Docker no cambian.

:::aviso
Al cambiar ese puerto, el proxy vuelve a escribir la configuración de cada sitio. Lo que hayas editado a mano en sus ficheros se pierde; lo escrito en la pestaña «Advanced» se conserva.
:::

## Quitar el filtro

Las órdenes para deshacerlo están al final de **Instalar el filtro**. Hazlo antes de actualizar a una imagen del proxy que no conozcas, o actualiza a mano y repite la comprobación con `nginx -t`.
