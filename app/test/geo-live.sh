#!/bin/bash
# La web y el colector de verdad, sin base de geolocalización, y un DB-IP simulado que sirve copias de la que ya hay
# puesta: descargarla con el botón, que el colector la coja sin reiniciarse y que se preparen las redes de cada país.
# Contenedores y volúmenes propios que se borran al acabar; sin red. Uso: bash test/geo-live.sh IMAGEN CARPETA_GEO
set -e
IMAGE=$1 GEO=$2 N=radar-prueba-geo
clean() { docker rm -f $N-web $N-col $N-pg >/dev/null 2>&1 || true; docker volume rm $N $N-config >/dev/null 2>&1 || true; }
trap clean EXIT; clean
docker volume create $N >/dev/null; docker volume create $N-config >/dev/null
docker run --rm --network none -u 0 -v $N:/geo -v $N-config:/config --entrypoint chown $IMAGE 1000:1000 /geo /config
docker run -d --name $N-pg --network none --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=radar -e POSTGRES_PASSWORD=prueba postgres:17.11 >/dev/null
for i in $(seq 40); do docker exec $N-pg psql -h 127.0.0.1 -U radar -qc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
E="-e PGHOST=127.0.0.1 -e PGUSER=radar -e PGPASSWORD=prueba -e PGDATABASE=radar --cap-drop ALL --network container:$N-pg"
docker run -d --name $N-web $E -m 640m -v $N:/geo -v $N-config:/config -v "$GEO:/copia:ro" -e RADAR_JOBS=on -e RADAR_PASSWORD=prueba-local -e RADAR_GEO_URL=http://127.0.0.1:8122 $IMAGE >/dev/null
docker run -d --name $N-col $E -m 512m -v $N:/geo:ro -v $N-config:/config --tmpfs /logs:mode=1777 $IMAGE node src/collector.js >/dev/null
docker exec $N-web node test/geo-live.mjs || { docker logs --tail 20 $N-web; docker logs --tail 20 $N-col; exit 1; }
docker logs $N-col 2>&1 | grep -i geoloc
for c in web col; do echo "$c: $(docker stats --no-stream --format '{{.MemUsage}}' $N-$c), máximo $(( $(docker exec $N-$c sh -c 'cat /sys/fs/cgroup/memory.peak 2>/dev/null || cat /sys/fs/cgroup/memory/memory.max_usage_in_bytes') / 1048576 )) MB"; docker inspect -f '{{.State.OOMKilled}} reinicios {{.RestartCount}}' $N-$c; docker exec $N-$c sh -c 'grep oom /sys/fs/cgroup/memory/memory.oom_control /sys/fs/cgroup/memory.events 2>/dev/null' | tail -2; done
