Qué guardar para volver a tener Radar igual en otro equipo.
---
:::figura copias Con esto se recupera todo. Lo demás se descarga o se vuelve a construir.

## Hacer una copia

:::pestanas
=== La base de datos la creó el instalador
```sh
mkdir -p copias && chmod 700 copias
docker exec radar-db pg_dump -U radar -Fc radar > copias/radar-$(date +%F).dump
sudo tar czf copias/ficheros-$(date +%F).tar.gz .env compose*.yml config crowdsec
ls -lh copias
```
=== Usas un PostgreSQL tuyo
Cambia `postgresql` por el nombre de su contenedor, aquí y en el resto de la página:

```sh
mkdir -p copias && chmod 700 copias
docker exec postgresql pg_dump -U postgres -Fc radar > copias/radar-$(date +%F).dump
sudo tar czf copias/ficheros-$(date +%F).tar.gz .env compose*.yml config crowdsec
ls -lh copias
```
:::

:::aviso
La copia de los ficheros contiene todas tus claves. Guárdala cifrada y fuera del servidor.
:::

Con esto lo programas cada noche a las 4:30, y borra las de hace más de 30 días. Añádelo con `crontab -e`:

```sh Tarea programada
30 4 * * * cd /opt/radar && docker exec radar-db pg_dump -U radar -Fc radar > copias/radar-$(date +\%F).dump && find copias -name '*.dump' -mtime +30 -delete
```

Las bases de geolocalización no hacen falta: se descargan otra vez con un botón.

## Recuperar

1. Copia los ficheros de Radar al servidor nuevo, como en [Preparar el servidor](/manual/preparar), y encima los de tu copia:

   ```sh
   sudo tar xzpf copias/ficheros-FECHA.tar.gz
   ```

2. Si el servidor nuevo tiene otra IP, cámbiala en `.env`, en `RADAR_IP`.

3. Ejecuta el instalador. Usa las claves de la copia, así que no hay que dar de alta nada:

   ```sh
   sh instalar.sh
   ```

4. Recupera la base de datos con Radar parado:

   ```sh
   docker compose stop radar
   docker exec -i radar-db pg_restore -U radar -d radar --clean --if-exists < copias/radar-FECHA.dump
   docker compose start radar
   ```

5. Entra con tu contraseña de siempre y, en **Ajustes, Sistema, General**, pulsa **Descargar** en la base de geolocalización.

6. Si ha cambiado la IP, dísela al router con `sh router/enviar.sh root@IP_DEL_ROUTER`.

:::consejo Una copia sin probar no es una copia
Recupera la base de datos una vez en otra, por ejemplo `radar_prueba`, y mira que tenga tablas. Después bórrala.
:::

## El router

Una vez al año, o antes de actualizar su firmware, guarda su configuración desde su propia página. Los ficheros de `/root/radar` van dentro.
