Guardar lo que sabe Radar, solo y donde tú digas, y volver a ello cuando haga falta.
---
Está en **Ajustes, Sistema, Backup**.

![El destino, lo que se guarda y las copias que hay](backup.webp 1440x900)

## Empezar

1. Elige [dónde guardarlas](#donde-se-guardan). Radar escribe un fichero de prueba, lo lee y lo borra: si algo no va, lo dice en el momento.
2. Elige qué se guarda. Lo normal es dejarlo todo.
3. Activa **Hacer copias automáticamente** y marca los días de la semana, o un día del mes, y la hora.
4. Elige cuántas se conservan, de 1 a 5, y pulsa **Guardar**.
5. Pulsa **Hacer copia ahora** para tener ya la primera.

Si el servidor estaba apagado a esa hora, la copia se hace al encenderlo. Si falla, se intenta dos veces más, cada media hora. Después avisa [por Telegram](/manual/avisos), si lo tienes.

## Qué se guarda

| Parte | Qué lleva | Al recuperarla |
|---|---|---|
| Configuración | Lo que eliges en Ajustes: entradas, avisos, listas, «Nunca bloquear», tema | Sustituye a la de ahora |
| Bloqueos | IP, redes, países y operadores bloqueados | Añade los que falten y sigan vigentes. No quita ninguno |
| Historial | La base de datos: intentos, totales, detecciones, notas e historial de bloqueos | Sustituye al de ahora |

No van en la copia tu contraseña de Radar, las conexiones con CrowdSec y la base de datos, los datos del propio destino ni los ficheros de la instalación. La base de geolocalización tampoco: se descarga otra vez con un botón.

### Con contraseña

En **Contraseña de las copias** puedes poner una. Con ella:

- Las copias van cifradas: nadie puede leerlas sin la contraseña, tampoco el servicio que las guarda.
- La configuración lleva además las claves de Telegram, del router y de los servicios de reputación.

:::aviso Apúntala fuera de Radar
Si pierdes la contraseña, esas copias no se pueden abrir. Al cambiarla, las que ya había siguen con la de antes.
:::

## Cuántas se conservan

Las más recientes. Después de cada copia nueva, y solo si ha llegado entera, Radar borra sin preguntar las más antiguas que sobren. Las que haces a mano también cuentan.

Radar solo borra sus propias copias. Lo demás que haya en esa carpeta, y las copias de otro Radar, no las toca.

## Dónde se guardan

### En la carpeta de Radar

No hay que configurar nada: es `backup`, dentro de la carpeta de Radar. En un NAS Synology suele ser `/volume1/docker/radar/backup`.

:::aviso Está en el mismo disco
Si se estropea, se pierden Radar y sus copias. Incluye la carpeta en la copia de tu servidor o elige otro destino.
:::

### Otra carpeta del servidor

Escríbela en `.env` y vuelve a crear el contenedor. La carpeta tiene que existir y Radar tiene que poder escribir en ella:

```sh
echo 'RADAR_BACKUP_DIR=/ruta/de/las/copias' >> .env
sudo chown "$(id -u):1000" /ruta/de/las/copias && sudo chmod 770 /ruta/de/las/copias
docker compose up -d --no-deps radar
```

### En una carpeta compartida

Sirve cualquier equipo que comparta carpetas por SMB, que es como las comparten Windows, macOS y todos los NAS. A veces lo llaman CIFS, su nombre antiguo.

1. En ese equipo, crea una carpeta compartida y un usuario que solo pueda escribir en ella.
2. En Radar, escribe la IP o el nombre del equipo, la carpeta compartida, el usuario y su contraseña. También puedes pegar la dirección entera, como `\\nas\copias\radar`.

La primera versión de SMB no se admite: es insegura y los equipos actuales ya no la usan.

### En WebDAV

Es lo que usan Nextcloud, ownCloud y muchos NAS. En Nextcloud, la dirección está en **Archivos**, dentro de **Configuración de archivos**. Es mejor crear una contraseña de aplicación que usar la de tu cuenta.

### En OneDrive o Box

1. Elige el servicio y pulsa **Continuar**.
2. Abre el enlace, entra con tu cuenta y acepta el permiso. Lo pide rclone, el programa libre con el que Radar lleva las copias.
3. Al acabar sale una página que no se puede abrir. Es lo normal: copia su dirección, que empieza por `http://localhost:53682/`.
4. Pégala en Radar y pulsa **Comprobar y guardar**.

Tu contraseña no pasa por Radar. El permiso se retira cuando quieras desde la página de tu cuenta.

### En Google Drive

Google pide que cada instalación tenga su propio acceso. Se crea una vez, es gratis y Radar solo podrá ver los ficheros que él mismo guarde:

1. Entra en [Google Cloud](https://console.cloud.google.com/), crea un proyecto y activa en él la **API de Google Drive**.
2. En **Google Auth Platform**, pulsa **Empezar**. Ponle un nombre, tu correo y el público **Externo**.
3. En **Público**, pulsa **Publicar aplicación**. Si la dejas en pruebas, el permiso caduca a los siete días.
4. En **Clientes**, crea uno de tipo **Aplicación de escritorio**.
5. Copia el ID y el secreto en Radar, pulsa **Continuar** y sigue los pasos de [OneDrive o Box](#en-onedrive-o-box).

## Recuperar

1. En **Copias guardadas**, pulsa el reloj de la copia que quieras. Radar la trae, la comprueba entera y dice qué lleva.
2. Marca qué partes quieres recuperar.
3. Pulsa **Recuperar** y escribe tu contraseña de Radar. Si has marcado la configuración o el historial, Radar se reinicia al terminar.

Antes de cambiar nada, Radar guarda lo que hay en esas partes. Sale en la lista como **Antes de la última recuperación**: si te arrepientes, recupérala igual. Solo se conserva una, siempre en la carpeta de Radar.

:::consejo Una copia sin probar no es una copia
Radar vuelve a leer cada una al hacerla. Aun así, abre alguna de vez en cuando: ver lo que lleva no cambia nada.
:::

### En un servidor nuevo

1. [Instala Radar](/manual/instalacion) y entra por primera vez.
2. En **Backup**, elige el mismo destino que tenías. Si las copias estaban en la carpeta de Radar, mételas antes en la nueva.
3. Recupera la copia. Si tiene contraseña, te la pide.
4. En **General**, descarga la base de geolocalización.
5. [Conecta el router](/manual/router) otra vez, para que use la dirección y las claves del servidor nuevo.

## Copia completa, a mano

La sección Backup guarda lo que es de Radar. Si además quieres dejar el servidor nuevo idéntico, con CrowdSec y todas las claves, copia también los ficheros. Así el router no nota el cambio.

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

:::figura copias Con esto se recupera todo. Lo demás se descarga o se vuelve a construir.

:::aviso
Esta copia lleva todas tus claves y no va cifrada. Guárdala en un sitio seguro, fuera del servidor.
:::

Para recuperarla:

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

## El router

Una vez al año, o antes de actualizar su firmware, guarda su configuración desde su propia página. Los ficheros de `/root/radar` van dentro.

## Si algo falla

| Qué dice | Qué hacer |
|---|---|
| Radar no puede escribir en su carpeta «backup» | En la carpeta de Radar, ejecuta la orden de abajo |
| No se encuentra ese equipo en la red | El contenedor no conoce el nombre: escribe la IP |
| El usuario o la contraseña no son correctos | En Windows, usa el usuario y la contraseña de la cuenta, no el PIN |
| Se entra, pero no se puede escribir en esa carpeta | Da permiso de escritura a ese usuario, en la carpeta y en el recurso compartido |
| El permiso de la cuenta ha caducado | Pulsa **Cambiar**, elige el mismo servicio y **Conectar otra** |
| Va sin los bloqueos | CrowdSec no respondía. Lo demás se ha guardado bien |

```sh
mkdir -p backup && sudo chown "$(id -u):1000" backup && sudo chmod 770 backup
```
