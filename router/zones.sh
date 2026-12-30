#!/bin/sh
# ------------------------------------------------------------------
# zones.sh - Lista de paises y operadores bloqueados (cron, cada minuto)
#
# Pregunta a Radar si hay una lista nueva y la cambia de una sola vez, sin
# dejar el router desprotegido entre medias. Guarda una copia en /root/radar
# para despues de un reinicio, aunque el servidor no responda.
#   zones.sh informe   solo comunica a la web lo que hay puesto
# ------------------------------------------------------------------
set -f # el contenido descargado nunca se expande como nombres de fichero
umask 077
D=/root/radar
SET=radar-zones
NEW=radar-zones-new
COPY=$D/zones.gz
NOW=/tmp/radar_zones.now
T=/tmp/radar_zones.tmp
. $D/ensure.conf

count() { ipset list -t $SET 2>/dev/null | sed -n 's/^Number of entries: //p'; }
version() { [ -s $NOW ] && read -r v n < $NOW && [ "$n" = "$(count)" ] && echo "$v"; }
report() { logger -t radar "zonas version=$(version | grep . || echo ninguna) redes=$(count | grep . || echo 0)"; }
[ "$1" = informe ] && { report; exit 0; }

exec 8>/tmp/radar_zones.lock; flock -n 8 || exit 0
trap 'rm -f $T.gz $T.txt' EXIT

# Solo se usa una lista entera y bien formada: cabecera "# version total", redes y "# fin".
load() {
    zcat "$1" 2>/dev/null | head -c 12000000 > $T.txt || return 1
    set -- $(head -n 1 $T.txt)
    [ "$1" = "#" ] && [ -n "$3" ] && [ "$(tail -n 1 $T.txt)" = "# fin" ] || return 1
    [ "$(grep -cE '^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$' $T.txt)" = "$3" ] || return 1
    [ "$(wc -l < $T.txt)" = "$(($3 + 2))" ] || return 1
    ipset -q destroy $NEW
    { echo "create $NEW hash:net family inet hashsize $(($3 / 4 + 1024)) maxelem 500000"
      sed -nE "s#^([0-9]{1,3}(\.[0-9]{1,3}){3}/([89]|[12][0-9]|3[0-2]))\$#add $NEW \1#p" $T.txt; } | ipset restore && ipset swap $NEW $SET || { ipset -q destroy $NEW; return 1; }
    ipset destroy $NEW
    echo "$2 $3" > $NOW
}

ipset -q list -n $SET >/dev/null || exit 0   # sin reglas todavia: las repone ensure.sh
have=$(version)
[ -z "$have" ] && [ -s $COPY ] && load $COPY && { have=$(version); report; }

case "$have" in *[!0-9a-z]*) have= ;; esac
code=$(curl -g -s -m 25 --max-filesize 8000000 -o $T.gz -w '%{http_code}' -H "@$D/zones.auth" "http://$LOG_IP:${WEB_PORT:-8120}/router/zones?v=$have")
[ "$code" = 200 ] || exit 0
if load $T.gz; then cp $T.gz $COPY; report; else logger -t radar "reparacion: lista de paises no valida, se mantiene la anterior"; fi
