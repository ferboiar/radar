#!/bin/bash
# Prueba crowdsec/vigilar.sh con un CrowdSec de usar y tirar, sin puertos publicados. No toca el de Radar: del suyo solo copia el
# catálogo (hub), para no descargarlo.   bash app/test/crowdsec-live.sh /opt/radar/crowdsec/config
HUB=${1:?falta la carpeta de configuración de la que copiar el catálogo}
HERE=$(cd "$(dirname "$0")/../.." && pwd)
IMAGE=$(sed -n 's/.*image: \(crowdsecurity\/crowdsec:.*\)/\1/p' "$HERE/compose.yml"); N=radar-prueba-cs${2:+-web}
clean() { docker rm -f $N $N-pg $N-radar; docker volume rm $N-etc $N-data $N-orden $N-estado $N-logs; }
clean >/dev/null 2>&1; trap 'clean >/dev/null 2>&1' EXIT
cx() { docker exec -i $N "$@"; }
fail() { echo "MAL $*"; docker logs $N 2>&1 | grep -v module=lapi | tail -25; cx cscli metrics show acquisition parsers scenarios </dev/null; exit 1; }
ok() { echo "OK $* (${SECONDS} s)"; }
docker run --rm --network none -v "$HUB":/a:ro -v $N-etc:/b -v $N-logs:/logs --entrypoint /bin/bash $IMAGE -c '
  cd /a && tar -cf - hub collections contexts parsers patterns postoverflows scenarios 2>/dev/null | tar -xf - -C /b; rm -f /b/scenarios/radar.yaml
  mkdir -p /logs/traefik /logs/nginx-pm; touch /logs/router.log /logs/traefik/access.log /logs/nginx-pm/proxy-host-1_access.log'
start() { docker run -d --name $N --network bridge --memory 512m --restart unless-stopped --security-opt no-new-privileges:true --entrypoint /bin/bash \
  -e DISABLE_ONLINE_API=true -e NO_HUB_UPGRADE=true -e "COLLECTIONS=crowdsecurity/linux crowdsecurity/iptables crowdsecurity/nginx-proxy-manager" \
  -v $N-etc:/etc/crowdsec -v $N-data:/var/lib/crowdsec/data -v $N-orden:/radar/orden -v $N-estado:/radar/estado -v $N-logs:/entradas -v $N-logs:/logs \
  -v "$HERE/crowdsec/acquis.yaml":/etc/crowdsec/acquis.yaml:ro -v "$HERE/crowdsec/simulation.yaml":/etc/crowdsec/simulation.yaml:ro \
  -v "$HERE/crowdsec/vigilar.sh":/radar/vigilar.sh:ro -v "$HERE/crowdsec/scenarios/radar.yaml":/inicial/radar.yaml:ro -v "$HERE/crowdsec/config.yaml.local":/inicial/config.yaml.local:ro \
  -v "$HERE/app/test/entradas":/entradas.d:ro $IMAGE /radar/vigilar.sh >/dev/null; }
state() { cx cat /radar/estado/estado.json 2>/dev/null </dev/null; }
wait_for() { local i=0; until state | grep -q "$1"; do i=$((i+1)); [ $i -gt 70 ] && fail "esperando $1: $(state | head -c 600)"; sleep 1; done; }
order() { echo "$1" | cx sh -c 'cat > /radar/orden/o.tmp && mv /radar/orden/o.tmp /radar/orden/orden.json'; }
val() { cx yq -r "$1" "$2" </dev/null; }
SCEN=/etc/crowdsec/scenarios/radar.yaml; LOCAL=/etc/crowdsec/config.yaml.local

# Con una imagen de Radar: los dos de verdad, hablando entre ellos. Radar no llega a ninguna red.
if [ -n "$2" ]; then
  docker run --rm --network none -v $N-orden:/o --entrypoint chown $IMAGE 1000:1000 /o
  start
  docker run -d --name $N-pg --network none --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=radar -e POSTGRES_PASSWORD=prueba postgres:17.11 >/dev/null
  i=0; until docker exec $N-pg psql -h 127.0.0.1 -U radar -qc 'select 1' </dev/null >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 40 ] && fail PostgreSQL no arranca; sleep 1; done
  docker run -d --name $N-radar --network container:$N-pg --user 0:0 --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL -v $N-orden:/crowdsec/orden -v $N-estado:/crowdsec/estado:ro --tmpfs /config:mode=1777 \
    -e PGHOST=127.0.0.1 -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar -e RADAR_CROWDSEC=/crowdsec -e RADAR_JOBS=on -e RADAR_PASSWORD=prueba-local "$2" >/dev/null
  wait_for '"at"'
  docker exec $N-radar node test/tune-live.mjs </dev/null || { docker logs --tail 20 $N-radar; fail Radar y CrowdSec no se entienden; }
  [ "$(val 'select(.name=="radar/escaneo-lento").capacity' $SCEN)" = 5 ] && [ "$(val .db_config.flush.max_age $LOCAL)" = 90d ] || fail lo elegido no ha llegado
  ok Radar y CrowdSec, los dos de verdad
  exit
fi

start; wait_for '"at"'; ok arranca con los ficheros de siempre
[ "$(val 'select(.name=="radar/escaneo-lento").capacity' $SCEN)" = 8 ] && [ "$(val .db_config.flush.max_age $LOCAL)" = 400d ] || fail valores iniciales
cx ls /etc/crowdsec/radar/entradas/nginx-pm.yaml >/dev/null </dev/null || fail entradas iniciales
[ -n "$SHOW" ] && state

order '{"id":"a1","rules":{"radar/escaneo-lento":{"capacity":3,"leak":10},"radar/puerto-sensible":{"capacity":2,"leak":60,"ports":[22,8022]}},"keep":{"days":90,"items":20000},"logs":[{"name":"traefik","type":"traefik","files":["*.log"]},{"name":"nginx-pm","type":"nginx-proxy-manager","files":["*_access.log"]}],"collections":["crowdsecurity/traefik"]}'
PEAK=0; for i in $(seq 60); do M=$(docker stats --no-stream --format '{{.MemUsage}}' $N | sed 's/MiB.*//;s/\..*//'); [ "$M" -gt $PEAK ] 2>/dev/null && PEAK=$M; state | grep -q '"id": "a1"' && break; done
wait_for '"id": "a1"'; state | grep -q '"error": ""' || fail "rechazado: $(state | grep '"error"')"
[ "$(val 'select(.name=="radar/escaneo-lento").capacity' $SCEN)" = 3 ] && [ "$(val 'select(.name=="radar/escaneo-lento").leakspeed' $SCEN)" = 10m ] || fail umbrales
val 'select(.name=="radar/puerto-sensible").filter' $SCEN | grep -q "dst_port in \['22','8022'\]" || fail puertos
[ "$(val 'select(.name=="radar/insistencia-puerto").capacity' $SCEN)" = 15 ] || fail lo no elegido no cambia
[ "$(val .db_config.flush.max_age $LOCAL)" = 90d ] && [ "$(val .db_config.flush.max_items $LOCAL)" = 20000 ] || fail conservación
[ "$(val '.filenames | length' /etc/crowdsec/radar/entradas/nginx-pm.yaml)" = 1 ] || fail el de Radar ocupa el sitio del escrito a mano
cx cscli collections list -o raw </dev/null | grep -q crowdsecurity/traefik || fail colección
[ "$(docker inspect -f '{{.RestartCount}}' $N)" = 0 ] || fail "se ha reiniciado"
ok "aplica umbrales, puertos, registros, colección y conservación sin reiniciar; memoria máxima $PEAK MB de 512"

# Con «más de 3 puertos» bastan 4 distintos.
sleep 5 # recién recargado aún está abriendo los ficheros
for p in 1001 1002 1003 1004 1005; do echo "$(date '+%b %e %T') r kernel: [1.$p] RADAR-IN IN=wan OUT= SRC=45.10.10.1 DST=198.51.100.2 LEN=40 PROTO=TCP SPT=4000 DPT=$p"; done | cx sh -c 'cat >> /logs/router.log'
i=0; until cx cscli alerts list -o json </dev/null | grep -q radar/escaneo-lento; do i=$((i+1)); [ $i -gt 15 ] && fail la regla cambiada no salta; sleep 1; done
cx kill -HUP 1 </dev/null; sleep 8; echo "líneas contadas tras otra recarga: $(cx sh -c 'wget -qO- http://127.0.0.1:6060/metrics | grep ^cs_filesource_hits' </dev/null)"
ok la regla cambiada salta tras recargar

for bad in '{"id":"b1","rules":{"radar/escaneo-lento":{"capacity":"8; rm -rf /"}}}' '{"id":"b2","logs":[{"name":"../../etc","type":"syslog","files":["x"]}]}' '{"id":"b3","logs":[{"name":"traefik","type":"traefik","files":["../../../etc/shadow"]}]}' \
  '{"id":"b4","rules":{"radar/puerto-sensible":{"ports":["22'"'"'] || true"]}}}' '{"id":"b5","keep":{"days":0}}' '{"id":"b6","collections":["crowdsecurity/no-existe-nada"]}' 'esto no es json {{'; do
  order "$bad"; ID=$(sed -n 's/.*"id":"\(b.\)".*/\1/p' <<< "$bad"); [ -n "$ID" ] && wait_for "\"id\": \"$ID\"" || sleep 5
  state | grep -q '"error": ""' && fail "aceptado: $bad"
  [ "$(val 'select(.name=="radar/escaneo-lento").capacity' $SCEN)" = 3 ] || fail "ha cambiado algo con: $bad"
done
ok rechaza lo que no tiene la forma esperada y no cambia nada

order '{"id":"c1"}'; wait_for '"id": "c1"'
[ "$(val 'select(.name=="radar/escaneo-lento").capacity' $SCEN)" = 8 ] && [ "$(val '.filenames | length' /etc/crowdsec/radar/entradas/nginx-pm.yaml)" = 2 ] || fail volver a lo inicial
ok vuelve a los valores iniciales

# Se cae al recargar: al arrancar de nuevo vuelve a lo anterior y lo cuenta.
order '{"id":"d1","keep":{"days":30}}'; wait_for '"id": "d1"'
cx touch /etc/crowdsec/radar/en-curso </dev/null; docker restart -t 5 $N >/dev/null; sleep 5; wait_for 'dejó de funcionar'
[ "$(val .db_config.flush.max_age $LOCAL)" = 400d ] || fail no ha vuelto a lo anterior
ok si se cae al recargar, vuelve a lo anterior
