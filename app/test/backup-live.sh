#!/bin/sh
# Copias de seguridad con todo de verdad: PostgreSQL, CrowdSec, una carpeta compartida (Samba), un servidor WebDAV (Apache) y rclone.
# Solo toca los contenedores que crea, y los borra al terminar. Solo se puede entrar desde este equipo, por el 18120.
#   sh app/test/backup-live.sh radar:0.34.0
IMAGE=${1:?falta la imagen}; N=radar-prueba-copias; FAIL=0
HERE=$(cd "$(dirname "$0")/../.." && pwd); DIR=$(mktemp -d)
CROWDSEC=$(sed -n 's/.*image: \(crowdsecurity\/crowdsec:.*\)/\1/p' "$HERE/compose.yml")
clean() { docker rm -fv $N $N-pg $N-cs $N-smb $N-dav $N-pasos; docker volume rm $N-config; docker run --rm --network none -v "$DIR":/d "$IMAGE" sh -c 'rm -rf /d/*'; rm -rf "$DIR"; }
trap 'clean >/dev/null 2>&1' EXIT
ok() { echo "OK $*"; }
bad() { echo "FALLO $*"; FAIL=1; }
waits() { i=0; until eval "$1"; do i=$((i+1)); [ $i -gt "$2" ] && return 1; sleep 1; done; }

docker run -d --name $N-pg --network bridge --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=radar -e POSTGRES_PASSWORD=prueba postgres:17.11 >/dev/null
docker run -d --name $N-cs --network bridge --tmpfs /var/lib/crowdsec/data -e CROWDSEC_BYPASS_DB_VOLUME_CHECK=true -e DISABLE_AGENT=true -e DISABLE_ONLINE_API=true -e NO_HUB_UPGRADE=true "$CROWDSEC" >/dev/null
docker run -d --name $N-smb --network bridge alpine:3 sh -c '
  apk add -q --no-cache samba && adduser -D ana && printf "clave de ana\nclave de ana\n" | smbpasswd -s -a ana >/dev/null && mkdir -p /copias /lectura && chown ana /copias
  printf "[global]\nserver min protocol = SMB2\nmap to guest = never\nload printers = no\n[copias]\npath = /copias\nwritable = yes\n[lectura]\npath = /lectura\nread only = yes\n" > /etc/samba/smb.conf
  exec smbd -F --no-process-group --debug-stdout' >/dev/null
docker run -d --name $N-dav --network bridge httpd:2.4 sh -c '
  mkdir -p /dav /lock && chown www-data /dav /lock && htpasswd -bc /claves ana "clave de ana" 2>/dev/null
  printf "Listen 8088\nLoadModule dav_module modules/mod_dav.so\nLoadModule dav_fs_module modules/mod_dav_fs.so\nDAVLockDB /lock/db\nAlias /dav /dav\n<Directory /dav>\nDav On\nAuthType Basic\nAuthName x\nAuthUserFile /claves\nRequire valid-user\n</Directory>\n" >> conf/httpd.conf
  exec httpd-foreground' >/dev/null

# La carpeta es de quien instala, como queda al actualizar desde una versión sin copias: Radar tiene que arreglárselas.
mkdir "$DIR/backup" && chmod 755 "$DIR/backup"
docker run --rm --user 0 --network none -v $N-config:/config "$IMAGE" sh -c 'chown node:node /config && chmod 700 /config'
waits 'docker exec $N-cs cscli machines add radar-web -p prueba-local -f /dev/null --force >/dev/null 2>&1' 60 || bad 'CrowdSec no arranca'
# Los mismos permisos y la misma memoria que en compose.yml.
ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $N-$1; }
docker run -d --name $N --network bridge -p 127.0.0.1:18120:8120 --add-host pg:$(ip pg) --add-host cs:$(ip cs) --add-host nas:$(ip smb) --add-host dav:$(ip dav) --user 0:0 --read-only --tmpfs /tmp --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL --security-opt no-new-privileges:true --memory 1152m --memory-swap 1152m \
  -v /var/run/docker.sock:/var/run/docker.sock -v $N-config:/config -v "$DIR/backup":/backup --tmpfs /logs:mode=1777 -e PGHOST=pg -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar \
  -e RADAR_JOBS=on -e RADAR_PASSWORD=prueba-local -e CROWDSEC_URL=http://cs:8080 -e CROWDSEC_PASSWORD=prueba-local -e ROUTER_KEY=clave-del-router-de-prueba "$IMAGE" >/dev/null
waits 'docker exec $N wget -qO /dev/null http://127.0.0.1:8120/login 2>/dev/null' 60 || bad 'la web no arranca'
docker exec $N rclone version | head -1
[ "$(stat -c '%u %g %a' "$DIR/backup")" = "$(id -u) 1000 770" ] && ok 'la carpeta sigue siendo de quien instaló y Radar puede escribir' || bad "permisos de la carpeta: $(stat -c '%u %g %a' "$DIR/backup"). $(docker logs $N 2>&1 | grep copias:)"
waits 'docker logs $N-smb 2>&1 | grep -qi "daemon_ready\|ready to serve"' 40; waits 'docker logs $N-dav 2>&1 | grep -q "resuming normal"' 20

docker run --name $N-pasos --network host -e PG=$(ip pg) -e FOLDER="$DIR/backup" "$IMAGE" node test/backup-live.mjs </dev/null &
waits 'docker logs $N-pasos 2>/dev/null | grep -q PARA-SAMBA || ! kill -0 $! 2>/dev/null' 400; docker stop -t 2 $N-smb >/dev/null
wait $! || FAIL=1
[ "$(docker inspect -f '{{.State.OOMKilled}}' $N)" = false ] && ok "memoria: $(docker stats --no-stream --format '{{.MemUsage}}' $N)" || bad 'sin memoria'
docker exec $N sh -c 'stat -c "%U %a" /config/rclone.conf; ls -A /backup/.tmp 2>/dev/null; ls -A /config' | tr '\n' ' '; echo
[ "$(docker exec $N stat -c '%U %a' /config/rclone.conf)" = 'node 600' ] && ok 'solo Radar lee la conexión' || bad 'permisos de rclone.conf'
docker exec $N sh -c 'ls -A /config | grep -E "nuevo|prueba|vacio"' && bad 'quedan restos en /config'
docker exec $N ps -o args | grep -q '[r]clone' && bad 'queda un rclone en marcha'
[ $FAIL = 0 ] || { docker logs --tail 60 $N; docker logs --tail 25 $N-cs; docker logs --tail 10 $N-smb; docker logs --tail 10 $N-dav; }
exit $FAIL
