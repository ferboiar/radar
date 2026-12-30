#!/bin/sh
# ------------------------------------------------------------------
# ensure.sh - Mantiene Radar en el router (cron, cada 5 minutos)
#
# /root y /etc/crontabs se conservan al actualizar el firmware; el resto no
# siempre. Este script repone lo que falte y comunica el estado a la web.
# No hace cambios si todo esta en su sitio.
#
# Para desactivar Radar, quitar PRIMERO su linea de /etc/crontabs/root.
# ------------------------------------------------------------------
D=/root/radar
INIT=/etc/init.d/radar-bouncer
LOG=/tmp/radar_ensure.log
say() { echo "$(date +'%F %T') $*" >> $LOG; logger -t radar "reparacion: $*"; }
exec 9>/tmp/radar_ensure.lock; flock -n 9 || exit 0
touch $LOG; [ "$(wc -c < $LOG)" -gt 65536 ] && : > $LOG

chmod 600 $D/bouncer.yaml $D/zones.auth 2>/dev/null

# --- 1) Reglas y su enganche al firewall ---
cmp -s $D/firewall.radar /etc/firewall.radar || {
    cp $D/firewall.radar /etc/firewall.radar && chmod 755 /etc/firewall.radar && say "repuesto /etc/firewall.radar"
}
grep -q '^/etc/firewall.radar$' /etc/sysupgrade.conf 2>/dev/null || {
    echo /etc/firewall.radar >> /etc/sysupgrade.conf; say "repuesta la linea de sysupgrade.conf"
}
[ "$(uci -q get firewall.radar.path)" = /etc/firewall.radar ] || {
    uci set firewall.radar=include
    uci set firewall.radar.type=script
    uci set firewall.radar.path=/etc/firewall.radar
    uci set firewall.radar.reload=1
    uci set firewall.radar.enabled=1
    uci commit firewall; say "repuesto el include del firewall"
}
rules_ok() {
    ipset -q list -n radar-block >/dev/null &&
    iptables -w -S input_wan_rule 2>/dev/null | grep -q RADAR-IN &&
    iptables -w -t mangle -S RADAR_BLOCK 2>/dev/null | grep -q -- '-j DROP' &&
    iptables -w -t mangle -S PREROUTING 2>/dev/null | grep -q radar-block &&
    ipset -q list -n radar-zones >/dev/null &&
    iptables -w -t mangle -S PREROUTING 2>/dev/null | grep -q radar-zones
}
rules_ok || { /etc/firewall.radar; rules_ok && say "repuestas las reglas" || say "ERROR: no se pueden poner las reglas (firmware sin iptables o ipset?)"; }

# --- 2) Envio de registros al servidor ---
. $D/ensure.conf
[ "$(uci -q get system.@system[0].log_ip):$(uci -q get system.@system[0].log_port)" = "$LOG_IP:$LOG_PORT" ] || {
    uci set system.@system[0].log_ip="$LOG_IP"
    uci set system.@system[0].log_port="$LOG_PORT"
    uci set system.@system[0].log_proto=tcp
    uci set system.@system[0].log_size=2048
    uci set system.@system[0].conloglevel=7
    uci commit system; /etc/init.d/log restart; dmesg -n 7; say "repuesto el envio de registros"
}

# --- 3) Servicio del bouncer ---
running() { pgrep -f "^$D/crowdsec-firewall-bouncer" >/dev/null; }
cmp -s $D/radar-bouncer.init $INIT || {
    cp $D/radar-bouncer.init $INIT && chmod 755 $INIT && say "repuesto el servicio"
}
$INIT enabled || { $INIT enable; say "servicio habilitado"; }
running || { $INIT start; sleep 5; running && say "bouncer arrancado" || say "ERROR: el bouncer no arranca"; }
# ipset admite 24 dias como maximo: reiniciar cada semana renueva los bloqueos mas largos.
now=$(cut -d. -f1 /proc/uptime); last=$(cat /tmp/radar_renew 2>/dev/null || echo 0)
if [ "$last" = 0 ]; then echo "$now" > /tmp/radar_renew
elif [ $((now - last)) -gt 604800 ]; then echo "$now" > /tmp/radar_renew; $INIT restart; sleep 5; fi

# --- 4) Lista de paises y operadores ---
grep -q 'radar/zones.sh' /etc/crontabs/root || {
    echo '* * * * * /root/radar/zones.sh' >> /etc/crontabs/root; /etc/init.d/cron restart; say "repuesta la tarea de paises"
}

# --- 5) Estado para la web ---
b=0; running && b=1
r=0; rules_ok && r=1
n=$(ipset list radar-block 2>/dev/null | sed '1,/^Members:/d' | grep -c .)
logger -t radar "estado bouncer=$b regla=$r lista=$n"
$D/zones.sh informe
e=$($D/exposure.sh) && [ -n "$e" ] && logger -t radar "expuesto $e"
