#!/bin/sh
# Prueba de los cambios de conexión con contenedores propios, que se borran al terminar. No toca los de Radar.
#   sh app/test/setup-live.sh radar:0.8.0
IMAGE=${1:?falta la imagen}; N=radar-prueba
clean() { docker rm -f $N-pg $N-colector $N-web; docker volume rm $N-config $N-entrada; }
clean >/dev/null 2>&1; trap 'clean >/dev/null 2>&1' EXIT
# Sin red: los tres comparten la de la base de datos, que solo tiene la interna.
docker run -d --name $N-pg --network none --add-host $N-pg:127.0.0.1 --add-host $N-colector:127.0.0.1 --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=prueba -e POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 postgres:17.11 >/dev/null
i=0; until docker exec -e PGPASSWORD=prueba $N-pg psql -h 127.0.0.1 -U postgres -qc 'select 1' >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 40 ] && { echo 'PostgreSQL no arranca'; exit 1; }; sleep 1; done
docker exec $N-pg psql -U postgres -qc "create role radar login password 'prueba'" -c "create role lector login password 'prueba'" \
    -c 'create database radar1 owner radar' -c 'create database radar2 owner radar' -c 'create database ajena owner radar' </dev/null 2>/dev/null
docker exec $N-pg psql -U postgres -d ajena -qc 'create table events(x int)' </dev/null 2>/dev/null
run() { name=$1; shift; docker run -d --name $N-$name --network container:$N-pg --cap-drop ALL -v $N-config:/config -v $N-entrada:/entrada --tmpfs /logs:mode=1777 \
    -e PGHOST=$N-pg -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar1 \
    -e CROWDSEC_URL=http://127.0.0.1:8121 -e CROWDSEC_LOGIN=x -e CROWDSEC_PASSWORD=x -e CROWDSEC_METRICS=http://127.0.0.1:8121/metrics -e ROUTER_KEY=clave-vieja -e SYSLOG_ALLOW=127.0.0.0/8 -v /opt/radar/geo:/geo:ro $IMAGE "$@" >/dev/null; }
run web node --import ./test/fake-crowdsec.mjs src/web.js
run colector node src/collector.js
i=0; until CODE=$(docker logs $N-web 2>&1 | sed -n "s/.*con este código: //p" | tail -n 1) && [ -n "$CODE" ]; do i=$((i+1)); [ $i -gt 40 ] && break; sleep 1; done
docker exec -e CODE="$CODE" $N-web node test/setup-live.mjs </dev/null; code=$?
[ $code = 0 ] || { docker logs --tail 15 $N-web; docker logs --tail 15 $N-colector; }
exit $code
