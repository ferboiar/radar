#!/bin/sh
# Conecta un router OpenWrt con Radar. Se ejecuta en el servidor, después de instalar.sh:
#
#   sh router/enviar.sh root@192.168.1.1              comprueba, pregunta e instala
#   sh router/enviar.sh root@192.168.1.1 --comprobar  solo comprueba, sin cambiar nada
#
# Se puede repetir para actualizar los programas del router o para darle otra dirección del servidor.
set -u
cd "$(dirname "$0")/.." || exit 1
umask 077
PATH=$PATH:/usr/local/bin
TO=${1:-}; MODE=${2:-}
stop() { printf '\n\033[31mNo se puede seguir.\033[0m %s\n' "$*" >&2; exit 1; }
case $TO in ''|-*) stop 'Di qué router es: sh router/enviar.sh root@192.168.1.1' ;; *@*) ;; *) TO=root@$TO ;; esac
command -v ssh >/dev/null || stop 'Falta el programa ssh en este servidor.'
get() { sed -n "s/^$1=//p" .env | tail -n 1; }

T=$(mktemp -d) || exit 1
# Una sola conexión para todo: la contraseña del router se pide una vez.
S="-o ControlMaster=auto -o ControlPath=$T/c -o ControlPersist=120 -o ConnectTimeout=10"
trap 'ssh $S -O exit "$TO" 2>/dev/null; rm -rf "$T"' EXIT
trap 'exit 1' INT TERM

printf '\033[1m1. Comprobar el router\033[0m (no cambia nada)\n'
ssh $S "$TO" 'sh -s comprobar' < router/instalar.sh > "$T/r"; code=$?
grep -Ev '^[A-Z]+=' "$T/r"
[ $code = 3 ] && stop 'Este router no sirve tal como está. Mira lo que falta.'
[ $code = 0 ] || stop "No se ha podido entrar en $TO por SSH."
said() { sed -n "s/^$1=//p" "$T/r"; }
[ "$MODE" = --comprobar ] && { echo; echo 'Este router sirve.'; exit 0; }

[ -r .env ] || stop 'Falta .env. Instala antes Radar en este servidor: sh instalar.sh'
IP=$(get RADAR_IP); BOUNCER=$(get BOUNCER_KEY)
[ -n "$IP" ] || stop 'Falta en .env la dirección de este servidor. Añade una línea como RADAR_IP=192.168.1.20'
[ -n "$BOUNCER" ] || stop 'Falta BOUNCER_KEY en .env.'
WEB=$(get RADAR_PORT); LOG=$(get RADAR_SYSLOG_PORT); BLOCKS=$(get RADAR_BLOCKS_PORT)
# La clave de la lista de países se pregunta a Radar: se puede haber cambiado en Ajustes.
KEY=$(docker compose exec -T radar node src/router-key.js </dev/null 2>/dev/null | tr -d '\r')
echo "$KEY" | grep -Eq '^[0-9a-zA-Z]{20,}$' || stop 'Radar no contesta. Tiene que estar en marcha: docker compose up -d'

echo
echo "Se va a instalar en $TO:"
echo '  - Dos reglas en su cortafuegos: anotar los intentos que llegan de Internet y descartar a los bloqueados.'
echo "  - El envío de sus registros a este servidor, $IP."
old=$(said REGISTROS)
[ -n "$old" ] && [ "$old" != "$IP" ] && echo "    Ahora los envía a $old: dejará de hacerlo."
echo '  - Un programa que recoge los bloqueos y una tarea que repone lo que falte cada 5 minutos.'
echo 'Antes se guarda una copia de su configuración en /root/backup-radar.'
printf '¿Seguir? (s/n) [n]: '; read -r a || a=n
case $a in s|S|si|sí|SI|Sí) ;; *) echo 'No se ha cambiado nada.'; exit 0 ;; esac

printf '\n\033[1m2. Preparar los programas\033[0m\n'
# El bouncer de CrowdSec, de sus publicaciones oficiales. La huella dice que es justo ese fichero.
N=v0.0.38
case $(said PROCESADOR) in
  aarch64) A=arm64; H=5da2f17c05d042748fbc8eed9b8c3dfaeeac571c81b087a600fa2ba226c2116c ;;
  armv7l) A=armv7; H=455bb6f1febf851cc552485a1a70a7f38aa6d5534c10895a26ab63983ad61be1 ;;
  x86_64) A=amd64; H=3cb7ca302438ede690849218d585dee6cbba7915982f79f3dd45024a9eced31e ;;
  *) stop 'No hay programa de bloqueo para ese procesador.' ;;
esac
mkdir -p router/descargas
F=router/descargas/crowdsec-firewall-bouncer-$N-linux-$A.tgz
good() { [ -f "$F" ] && [ "$(sha256sum "$F" | cut -d' ' -f1)" = $H ]; }
if ! good; then
  U=https://github.com/crowdsecurity/cs-firewall-bouncer/releases/download/$N/crowdsec-firewall-bouncer-linux-$A.tgz
  { curl -fsSL -m 300 -o "$F" "$U" 2>/dev/null || wget -q -O "$F" "$U"; } || stop "No se ha podido descargar $U"
  good || { rm -f "$F"; stop 'El programa descargado no es el esperado: su huella no coincide. Se ha borrado.'; }
fi
mkdir "$T/radar" && tar xzf "$F" -C "$T" "crowdsec-firewall-bouncer-$N/crowdsec-firewall-bouncer" && mv "$T/crowdsec-firewall-bouncer-$N/crowdsec-firewall-bouncer" "$T/radar/" || stop 'No se ha podido abrir el programa descargado.'
cp router/firewall.radar router/zones.sh router/exposure.sh router/ensure.sh router/instalar.sh router/radar-bouncer.init "$T/radar/"
printf 'LOG_IP=%s\nLOG_PORT=%s\nWEB_PORT=%s\n' "$IP" "${LOG:-1514}" "${WEB:-8120}" > "$T/radar/ensure.conf"
sed "s#^api_url:.*#api_url: http://$IP:${BLOCKS:-8088}/#;s#^api_key:.*#api_key: $BOUNCER#" router/bouncer.yaml.ejemplo > "$T/radar/bouncer.yaml"
printf 'Authorization: Bearer %s\n' "$KEY" > "$T/radar/zones.auth"
echo 'Listos.'

printf '\n\033[1m3. Instalar en el router\033[0m\n'
# De lo que hubiera en bouncer.yaml se conserva qué decisiones aplica (origins). Se dejan aparte y se cambian de golpe: un corte a medias no deja el router con ficheros de dos versiones.
tar czf - -C "$T" radar | ssh $S "$TO" 'rm -rf /root/radar.nuevo && mkdir -p /root/radar.nuevo /root/radar && tar xzf - -C /root/radar.nuevo && { o=$(grep "^origins:" /root/radar/bouncer.yaml 2>/dev/null); [ -z "$o" ] || sed -i "s/^origins:.*/$o/" /root/radar.nuevo/radar/bouncer.yaml; } && rm -f /root/radar/crowdsec-firewall-bouncer && mv -f /root/radar.nuevo/radar/* /root/radar/ && rm -rf /root/radar.nuevo' || stop 'No se han podido copiar los ficheros al router.'
ssh $S "$TO" 'sh /root/radar/instalar.sh' </dev/null | tee "$T/r" | grep -Ev '^([A-Z]+=|HECHO|OK  )'
grep -q '^HECHO' "$T/r" || stop 'El router no ha quedado bien. Se puede repetir: no hace falta deshacer nada.'
printf '\n\033[1mEl router ya está conectado.\033[0m En unos segundos verás los primeros intentos en http://%s:%s\n' "$IP" "${WEB:-8120}"
