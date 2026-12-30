#!/bin/sh
# Las listas públicas de verdad, contra un PostgreSQL de usar y tirar. No toca nada de la instalación.
#   sh app/test/lists-live.sh radar:0.26.0
# PRUEBA=carpeta usa esas pruebas en vez de las de la imagen.
IMAGE=${1:?falta la imagen}; N=radar-listas
trap 'docker rm -fv $N-pg >/dev/null 2>&1' EXIT
docker rm -fv $N-pg >/dev/null 2>&1
docker run -d --name $N-pg -e POSTGRES_PASSWORD=prueba -e POSTGRES_USER=radar postgres:17.11 >/dev/null
docker run --rm --network container:$N-pg --user 1000 --read-only --tmpfs /tmp --memory 700m -e PGHOST=127.0.0.1 -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar -e CONFIG_DIR=/tmp -e RADAR_GATE=/tmp/puerta -e CROWDSEC_URL=http://127.0.0.1:8121 -e CROWDSEC_LOGIN=x -e CROWDSEC_PASSWORD=x ${PRUEBA:+-v $PRUEBA:/app/test:ro} $IMAGE node --import ./test/fake-crowdsec.mjs test/lists-live.mjs </dev/null
