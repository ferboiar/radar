Qué guardar para volver a tener Radar igual en otro equipo.
---
:::figura copias Con esto se recupera todo. Lo demás se descarga o se vuelve a construir.

## Hacer una copia

```sh
mkdir -p copias && chmod 700 copias
docker exec postgresql pg_dump -U postgres -Fc radar > copias/radar-$(date +%F).dump
sudo tar czf copias/ficheros-$(date +%F).tar.gz .env compose*.yml config crowdsec
ls -lh copias
```

:::aviso
La copia de los ficheros contiene todas tus claves. Guárdala cifrada y fuera del servidor.
:::

Con esto lo programas cada noche a las 4:30, y borra las de hace más de 30 días. Añádelo con `crontab -e`:

```sh Tarea programada
30 4 * * * cd /opt/radar && docker exec postgresql pg_dump -U postgres -Fc radar > copias/radar-$(date +\%F).dump && find copias -name '*.dump' -mtime +30 -delete
```

Las bases de geolocalización no hacen falta: se descargan otra vez con un botón.

## Recuperar

1. Prepara el servidor nuevo hasta el paso 4 de [Preparar el servidor](/manual/preparar).
2. Recupera los ficheros:

   ```sh
   sudo tar xzpf copias/ficheros-FECHA.tar.gz
   ```

3. Recupera la base de datos:

   ```sh
   docker exec -i postgresql pg_restore -U postgres -d radar --clean --if-exists < copias/radar-FECHA.dump
   ```

4. Sigue con [Desplegar los contenedores](/manual/instalacion). Sáltate el alta de usuarios: ya están en la copia de `crowdsec`.

5. Entra en Radar con tu contraseña de siempre y, en **Ajustes, Sistema, General**, pulsa **Descargar** en la base de geolocalización.

Si el servidor nuevo tiene otra IP, cámbiala en el router, en `ensure.conf` y en `bouncer.yaml`.

:::consejo Una copia sin probar no es una copia
Recupera la base de datos una vez en otra, por ejemplo `radar_prueba`, y mira que tenga tablas. Después bórrala.
:::

## El router

Una vez al año, o antes de actualizar su firmware, guarda su configuración desde su propia página. Los ficheros de `/root/radar` van dentro.
