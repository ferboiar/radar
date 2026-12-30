#!/bin/sh
# Radar en un solo contenedor, con un Docker de verdad: procesos, permisos y botones. Solo toca los contenedores que crea, y los
# borra al terminar. En un servidor lento tarda unos minutos.
#   sh app/test/control-live.sh radar:0.25.2
IMAGE=${1:?falta la imagen}; N=radar-prueba; FAIL=0
clean() { docker rm -fv $N $N-pg $N-otro $N-pasos; docker volume rm $N-config; }
clean >/dev/null 2>&1; trap 'clean >/dev/null 2>&1' EXIT
ok() { echo "OK $*"; }
bad() { echo "FALLO $*"; FAIL=1; }
waits() { i=0; until eval "$1"; do i=$((i+1)); [ $i -gt "$2" ] && return 1; sleep 1; done; }
docker run --rm --user 0 --network none -v $N-config:/config $IMAGE sh -c 'chown node:node /config && chmod 700 /config'
docker run -d --name $N-otro --network none $IMAGE sleep 900 >/dev/null
# Sin red: PostgreSQL entra en la del propio Radar. Los permisos son los de compose.yml.
docker run -d --name $N --network none --add-host $N-pg:127.0.0.1 --user 0:0 --read-only --tmpfs /tmp --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL --security-opt no-new-privileges:true \
  -v /var/run/docker.sock:/var/run/docker.sock -v $N-config:/config --tmpfs /logs:mode=1777 -e PGHOST=$N-pg -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar $IMAGE >/dev/null
docker run -d --name $N-pg --network container:$N -e POSTGRES_PASSWORD=prueba -e POSTGRES_USER=radar postgres:17.11 >/dev/null
CODE=; waits 'CODE=$(docker logs $N 2>&1 | sed -n "s/.*con este código: //p" | tail -n 1); [ -n "$CODE" ]' 60 || bad 'la web no arranca'

docker exec $N ps -o user,pid,args | grep -q '^node .*web.js' && docker exec $N ps -o user,pid,args | grep -q '^node .*collector.js' && ok 'la web y el colector van sin privilegios' || bad "procesos: $(docker exec $N ps -o user,args)"
TRY='const h=require("http");h.get({socketPath:"/var/run/docker.sock",path:"/version"},()=>{console.log("llega");process.exit()}).on("error",(e)=>console.log(e.code))'
[ "$(docker exec -u node $N node -e "$TRY")" = EACCES ] && ok 'la web no llega a Docker' || bad 'la web llega a Docker'

# El contenedor es de solo lectura, pero los permisos de la imagen tienen que bastar por sí solos.
W=$(docker run --rm --network none $IMAGE find /app '(' -perm -002 -o -user 1000 ')' ! -type l | head -3)
[ -z "$W" ] && ok 'la web no puede cambiar el programa' || bad "la web puede cambiar $W"

docker run --name $N-pasos --network container:$N -e N=$N -e CODE="$CODE" $IMAGE node test/control-live.mjs </dev/null &
waits 'docker logs $N-pasos 2>/dev/null | grep -q PARA-LA-BASE || ! kill -0 $! 2>/dev/null' 200; docker stop $N-pg >/dev/null
wait $! || FAIL=1

for part in web collector; do
  old=$(docker exec $N pgrep -f "src/$part.js"); docker exec $N kill -9 $old
  waits "new=\$(docker exec $N pgrep -f 'src/$part.js'); [ -n \"\$new\" ] && [ \"\$new\" != $old ]" 15 && ok "$part se levanta sola" || bad "$part no se levanta"
done
docker exec $N node src/reset-password.js | grep -q 'con este código' && ok 'elegir otra contraseña con docker exec' || bad 'reset-password'
[ "$(docker exec $N stat -c %U /config/config.json 2>&1)" != root ] && ok 'nada queda a nombre del administrador' || bad 'config.json es de root'
t=$(date +%s); docker stop $N >/dev/null; code=$(docker inspect -f '{{.State.ExitCode}}' $N)
[ "$code" = 0 ] && ok "se para limpio en $(($(date +%s)-t)) s" || bad "al parar sale con $code"
[ $FAIL = 0 ] || docker logs --tail 40 $N
exit $FAIL
