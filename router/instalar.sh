#!/bin/sh
# ------------------------------------------------------------------
# instalar.sh - Pone Radar en este router OpenWrt
#
# Lo envia y lo ejecuta enviar.sh desde el servidor.
#   instalar.sh comprobar   solo mira si el router sirve, sin cambiar nada
#   instalar.sh             lo instala o lo actualiza
# ------------------------------------------------------------------
D=/root/radar
bad=0
no() { echo "FALTA  $*"; bad=1; }
ok() { echo "OK     $*"; }

comprobar() {
    [ "$(id -u)" = 0 ] || no "Entra en el router como root."
    if [ ! -f /etc/openwrt_release ]; then no "Esto no es un OpenWrt."; return; fi
    . /etc/openwrt_release
    ok "OpenWrt $DISTRIB_RELEASE, $(cat /tmp/sysinfo/model 2>/dev/null || echo 'modelo desconocido')"
    if [ -x /sbin/fw4 ] || [ ! -x /sbin/fw3 ]; then
        no "Este OpenWrt usa nftables (22.03 o posterior). Radar solo bloquea en los que usan iptables."
    elif ! iptables -w -t mangle -S PREROUTING >/dev/null 2>&1; then no "iptables no funciona."
    else
        ok "$(iptables -V)"
        iptables -w -S input_wan_rule >/dev/null 2>&1 && iptables -w -S forwarding_wan_rule >/dev/null 2>&1 ||
            no "El cortafuegos no tiene una zona llamada wan. Radar la necesita para saber que viene de Internet."
    fi
    command -v ipset >/dev/null && ok "ipset" || no "Falta ipset. Instalalo con: opkg update && opkg install ipset"
    for c in curl flock logger zcat uci ubus jsonfilter; do
        command -v $c >/dev/null || no "Falta el programa $c. Instalalo con opkg."
    done
    case $(uname -m) in aarch64|armv7l|x86_64) ok "Procesador $(uname -m)" ;; *) no "No hay programa de bloqueo para el procesador $(uname -m)." ;; esac
    free=$(df -Pk /root | awk 'NR == 2 { print int($4 / 1024) }')
    have=$(du -mc $D/crowdsec-firewall-bouncer 2>/dev/null | awk 'END { print $1 + 0 }')
    [ $((free + have)) -ge 20 ] && ok "Espacio: $free MB" || no "Quedan $free MB en /root y hacen falta 20."
    log=$(uci -q get system.@system[0].log_ip)
    [ -n "$log" ] && echo "REGISTROS=$log"
    [ -d $D ] && echo "INSTALADO=si"
    echo "PROCESADOR=$(uname -m)"
}

comprobar
[ $bad = 0 ] || exit 3
[ "$1" = comprobar ] && exit 0

cd $D || exit 1
for f in firewall.radar crowdsec-firewall-bouncer zones.sh exposure.sh ensure.sh ensure.conf bouncer.yaml zones.auth radar-bouncer.init; do
    [ -s $f ] || { echo "Falta el fichero $f. Envialos otra vez con enviar.sh."; exit 1; }
done
chmod 600 bouncer.yaml zones.auth
chmod 755 *.sh firewall.radar crowdsec-firewall-bouncer radar-bouncer.init
./crowdsec-firewall-bouncer -V >/dev/null 2>&1 || { echo "El programa de bloqueo no funciona en este procesador."; exit 1; }

mkdir -p /root/backup-radar; chmod 700 /root/backup-radar
B=/root/backup-radar/antes-de-radar.tar.gz
[ -s $B ] || { sysupgrade -b $B >/dev/null 2>&1 && echo "Copia de la configuracion del router: $B"; } || { echo "No se ha podido guardar una copia de la configuracion. No se cambia nada."; exit 1; }

# Hay OpenWrt que no conservan /root al actualizar el firmware: se le pide que guarde esta carpeta.
sysupgrade -l 2>/dev/null | grep -q "^$D/" || grep -q "^$D/" /etc/sysupgrade.conf 2>/dev/null || echo "$D/" >> /etc/sysupgrade.conf

# Si ya estaba, se para para que coja el programa y la clave nuevos.
[ -x /etc/init.d/radar-bouncer ] && /etc/init.d/radar-bouncer stop 2>/dev/null
mkdir -p /etc/crontabs; touch /etc/crontabs/root
grep -q "$D/ensure.sh" /etc/crontabs/root || echo "*/5 * * * * $D/ensure.sh" >> /etc/crontabs/root
/etc/init.d/cron enable 2>/dev/null; /etc/init.d/cron restart
: > /tmp/radar_ensure.log
cmp -s firewall.radar /etc/firewall.radar && same=1 || same=0
$D/ensure.sh
[ $same = 1 ] || /etc/firewall.radar # reglas nuevas: se ponen aunque ya estuvieran las de antes
$D/zones.sh
cat /tmp/radar_ensure.log
if grep -q ERROR /tmp/radar_ensure.log; then
    echo "Algo no ha quedado bien. Mira las lineas con ERROR."; exit 1
fi
. $D/ensure.conf
code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "@$D/zones.auth" "http://$LOG_IP:${WEB_PORT:-8120}/router/zones?v=")
case $code in
    200|204) echo "Radar contesta en http://$LOG_IP:${WEB_PORT:-8120}" ;;
    403) echo "Radar contesta, pero no acepta la clave de este router."; exit 1 ;;
    *) echo "Desde el router no se llega a http://$LOG_IP:${WEB_PORT:-8120}. Mira la direccion y el cortafuegos del servidor."; exit 1 ;;
esac
echo "HECHO"
