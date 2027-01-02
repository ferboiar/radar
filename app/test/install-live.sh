#!/bin/bash
# Prueba instalar.sh y router/enviar.sh de principio a fin, con contenedores de usar y tirar. No publica puertos, no crea redes de Docker
# y no toca otro Radar que haya en marcha: todo cuelga de la red de un contenedor propio y lleva otros nombres.
#   bash app/test/install-live.sh propia|ajena|remota
# Prueba el código de esta carpeta. Con DESCARGADA=1, la imagen ya publicada de esta versión.
set -u
KIND=${1:?propia, ajena o remota: con su base de datos, con una de otro contenedor o con la de otro equipo}
HERE=$(cd "$(dirname "$0")/../.." && pwd); N=radar-instala-$KIND; T=$(mktemp -d "$HERE/.prueba.XXXXXX")
export COMPOSE_PROJECT_NAME=$N
BUILD=--construir; [ -n "${DESCARGADA:-}" ] && BUILD=''
case $(uname -m) in aarch64|arm64) OWN=arm64; OTHER=amd64; CPU=x86_64 ;; *) OWN=amd64; OTHER=arm64; CPU=aarch64 ;; esac
clean() {
  docker rm -f $N-radar $N-crowdsec $N-db $N-consola $N-ajena $N-router $N-red
  docker run --rm --network none -v "$T":/t node:22-alpine sh -c 'rm -rf /t/* /t/.[!.]*'; rmdir "$T"
}
trap 'clean >/dev/null 2>&1' EXIT
fail() { echo "MAL $*"; tail -30 "$T/salida" 2>/dev/null; for c in radar crowdsec db; do docker logs --tail 8 $N-$c 2>&1 | cut -c1-200; done; exit 1; }
ok() { echo "OK $* (${SECONDS} s)"; }
chmod 755 "$T"
(cd "$HERE" && tar cf - --exclude=node_modules --exclude='.prueba.*' app router crowdsec/{acquis.yaml,simulation.yaml,vigilar.sh,config.yaml.local,scenarios} compose.yml instalar.sh ejemplo.env) | tar xf - -C "$T" && mkdir -p "$T/crowdsec/entradas"
cd "$T" || exit 1
# La misma instalación con otros nombres, sin puertos y en una sola red prestada.
sed -i "/^networks:/,\$d; s/^name: radar$/name: $N/; /^    ports: /d; s/^    networks: \[backend\]/    network_mode: container:$N-red/
  s/container_name: radar-db/container_name: $N-db/; s/container_name: radar$/container_name: $N-radar/; s/container_name: crowdsec$/container_name: $N-crowdsec/; s/container_name: crowdsec-web-ui/container_name: $N-consola/
  /docker.sock/d" compose.yml
grep -Eq '^networks|ports:|backend|container_name: (radar|crowdsec|radar-db|crowdsec-web-ui)$|docker.sock' compose.yml && { echo 'MAL el compose de prueba no está aislado'; exit 1; }
# Una base ajena suele estar en su propia red; aquí todas comparten la prestada.
sed -i 's/^      \[ -n "\$net" \] || stop .*/      :/' instalar.sh
export SSH_CONNECTION='127.0.0.1 1 127.0.0.1 22' # el router de mentira no debe llegar nunca a un Radar de verdad
docker rm -f $N-red >/dev/null 2>&1
docker run -d --name $N-red --network bridge --add-host crowdsec:127.0.0.1 --add-host radar-db:127.0.0.1 --add-host $N-ajena:127.0.0.1 --add-host $N-radar:127.0.0.1 node:22-alpine sleep 1500 >/dev/null || exit 1

if [ "$KIND" = propia ]; then
  sh instalar.sh $BUILD --si > salida 2>&1 || fail la instalación
else
  docker run -d --name $N-ajena --network container:$N-red --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=jefe -e POSTGRES_PASSWORD=otra postgres:17.11 >/dev/null
  mkdir -p "$T/npm"; sleep 6
  # Los puertos que ya usa otro Radar de este servidor se preguntan: se acepta el propuesto con una línea vacía.
  PORTS=''; for p in 8120 1514 8088; do docker ps --format '{{.Ports}}' | grep -q ":$p->" && PORTS="$PORTS -"; done
  if [ $KIND = remota ]; then
    # Enseña las órdenes y, si no están hechas, se detiene. Al repetirlo sigue donde estaba.
    printf '%s\n' 127.0.0.1 UTC n 127.0.0.1 5432 n n $PORTS - | sed 's/^-$//' | sh instalar.sh $BUILD > salida 2>&1 && fail sigue sin base de datos
    grep -q 'Radar no puede usar la base de datos' salida || fail no explica qué pasa
    sed -n 's/^  \(create .*\)/\1/p' salida | docker exec -i $N-ajena psql -q -v ON_ERROR_STOP=1 -U jefe -d postgres || fail las órdenes que enseña
    sh instalar.sh $BUILD --si > salida 2>&1 </dev/null || fail la segunda vez
    grep -q 'Radar está en marcha' salida && ok con un PostgreSQL de otro equipo; exit
  fi
  # IP, zona, ¿base propia?, su nombre, puerto, ¿consola?, ¿NPM?, carpeta que no existe, la buena, ¿crear usuario?
  printf '%s\n' no-es-ip 192.168.1.20 America/Mexico_City n $N-ajena 5432 n s /no/existe "$T/npm" $PORTS s | sed 's/^-$//' | sh instalar.sh $BUILD > salida 2>&1 || fail la instalación
fi
grep -q 'Radar está en marcha' salida || fail no termina
grep -Eq "^Radar [0-9.]+ $([ -n "$BUILD" ] && echo construido || echo descargado)" salida || fail la imagen no viene de donde debe
sed 's/\x1b\[[0-9;]*m//g' salida | grep -E '^[0-9]\. |marcha|código' | cut -c1-110
CODE=$(sed -n 's/.*con este código: \([A-Z0-9-]*\).*/\1/p' salida); [ -n "$CODE" ] || fail sin código
ok instalado
[ -z "$(grep -E '^RADAR_([A-Z]+_)?PORT=' .env | cut -d= -f2 | sort | uniq -d)" ] || fail dos piezas con el mismo puerto
[ "$(stat -c %a .env)" = 600 ] || fail permisos de .env
[ "$(docker ps -a --format '{{.Names}}' | grep -c "^$N-consola")" = "$([ "$KIND" = propia ] && echo 1 || echo 0)" ] || fail la consola
[ "$KIND" = ajena ] && { grep -q "$T/npm:/entradas/nginx-pm:ro" compose.override.yml && grep -q '^RADAR_TZ=America/Mexico_City' .env || fail las respuestas; }

rx() { docker exec -i $N-radar "$@"; }
rx node --input-type=module - "$CODE" <<'JS' || fail la web
const u = 'http://127.0.0.1:8120'; const h = { 'content-type': 'application/json' };
const r = await fetch(`${u}/api/first`, { method: 'POST', headers: h, body: JSON.stringify({ code: process.argv[2], next: 'prueba-instala', zone: 'UTC' }) });
const cookie = r.headers.get('set-cookie')?.split(';')[0];
if (!r.ok || !cookie) throw new Error(`primer acceso: ${r.status} ${await r.text()}`);
if ((await r.json()).start !== true || (await fetch(`${u}/start`)).status !== 200) throw new Error('no lleva a la puesta en marcha');
const get = async (p) => (await fetch(u + p, { headers: { cookie } })).json();
let s; for (let i = 0; i < 20; i++) { s = await get('/api/status'); if (JSON.stringify(s).includes('"crowdsec"')) break; await new Promise((ok) => setTimeout(ok, 1000)); }
// Recién arrancado, un disco lento puede tardar más de lo que Radar espera.
let b; for (let i = 0; i < 4 && !b?.ok; i++) b = await fetch(`${u}/api/blocks`, { method: 'POST', headers: { ...h, cookie }, body: JSON.stringify({ value: '203.0.113.9', duration: '4h', reason: 'prueba' }) });
if (!b.ok) throw new Error(`bloquear: ${b.status} ${await b.text()}`);
const start = await get('/api/start');
if (!start.open || !(await get('/api/status')).start) throw new Error(`puesta en marcha: ${JSON.stringify(start)}`);
console.log('OK primer acceso, puesta en marcha abierta, conexión con CrowdSec ya puesta y un bloqueo');
JS
docker exec $N-crowdsec cscli decisions list -o raw </dev/null | grep -q 203.0.113.9 || fail el bloqueo no llega a CrowdSec
K=$(sed -n 's/^BOUNCER_KEY=//p' .env)
rx node -e "fetch('http://crowdsec:8080/v1/decisions/stream?startup=true',{headers:{'x-api-key':process.argv[1]}}).then(r=>r.text()).then(t=>process.exit(t.includes('203.0.113.9')?0:1))" "$K" </dev/null || fail la clave del router no sirve
ok el router recogería ese bloqueo con su clave
docker exec -e RADAR_TIRAR=1 $N-radar node test/auto-live.mjs </dev/null || fail el bloqueo automático
ok el bloqueo automático dura más para quien repite

# Otra vez encima: ni cambia claves ni pregunta.
A=$(sha256sum .env); sh instalar.sh $BUILD --si > salida 2>&1 </dev/null || fail la segunda vez; [ "$A" = "$(sha256sum .env)" ] || fail ha cambiado .env
grep -q 'con este código' salida && fail enseña un código que ya no hace falta
ok se puede repetir sin cambiar nada
[ "$KIND" = ajena ] && exit 0

# --- El router: uno de mentira, con las órdenes de OpenWrt que hacen falta y el ssh cambiado por docker exec ---
docker run -d --name $N-router --network container:$N-red --tmpfs /tmp node:22-alpine sleep 1500 >/dev/null
docker exec -i $N-router sh -s <<'R'
mkdir -p /etc/init.d /etc/crontabs /sbin /var/fake /usr/local/bin; echo "DISTRIB_RELEASE='21.02'" > /etc/openwrt_release; echo x > /sbin/fw3; chmod +x /sbin/fw3; echo config > /etc/config.fake
B=/usr/local/bin
cat > $B/iptables <<'F'
#!/bin/sh
f=/var/fake/reglas; touch $f; a=$(echo "$*" | sed 's/^-w //;s/ -w / /g'); case "$a" in "-V") echo "iptables v1.8.7 (legacy)"; exit ;; esac
t=filter; case "$a" in "-t "*) t=$(echo "$a" | cut -d' ' -f2); a=$(echo "$a" | cut -d' ' -f3-) ;; esac
op=$(echo "$a" | cut -d' ' -f1); r=$(echo "$a" | cut -d' ' -f2-)
case $op in -S) case "$r" in input_wan_rule|forwarding_wan_rule|PREROUTING|RADAR_BLOCK|"-S") ;; esac; grep "^$t -A $r" $f | cut -d' ' -f2-; exit 0 ;;
 -N) exit 0 ;; -C) grep -qxF -- "$t -A $r" $f ;; -A) echo "$t -A $r" >> $f ;; -I) echo "$t -A $(echo "$r" | sed 's/ 1 / /')" >> $f ;; -D) exit 1 ;; esac
F
cat > $B/ipset <<'F'
#!/bin/sh
touch /var/fake/ipset; [ "$1" = -v ] && exit; case "$*" in *"create"*) echo "$*" | sed 's/.*create \([^ ]*\).*/\1/' >> /var/fake/ipset ;; *"list -n"*) grep -qx "$(echo "$*" | awk '{print $NF}')" /var/fake/ipset ;; *restore*) cat > /dev/null ;; *"list -t"*) echo "Number of entries: 0" ;; esac
F
cat > $B/uci <<'F'
#!/bin/sh
[ "$1" = -q ] && shift; f=/var/fake/uci; touch $f; case $1 in get) awk -v k="$2=" 'index($0, k) == 1 { v = substr($0, length(k) + 1) } END { if (v) print v }' $f ;; set) echo "$2" >> $f ;; esac
F
for c in ubus jsonfilter dmesg; do printf '#!/bin/sh\nexit 0\n' > $B/$c; done
printf '#!/bin/sh\necho "$*" >> /var/fake/log\n' > $B/logger
printf '#!/bin/sh\necho copia > "$2"\n' > $B/sysupgrade
# Alpine no trae curl: este hace lo que piden los guiones.
cat > $B/curl <<'F'
#!/bin/sh
out=/dev/null; while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift ;; -H) h=$(cat "${2#@}"); shift ;; -m|-w|--max-filesize) shift ;; http*) u=$1 ;; esac; shift; done
node -e 'fetch(process.argv[1],{headers:{authorization:process.argv[2].replace(/^Authorization: /,"").trim()}}).then(async r=>{require("fs").writeFileSync(process.argv[3],Buffer.from(await r.arrayBuffer()));process.stdout.write(String(r.status))},()=>process.stdout.write("000"))' "$u" "$h" "$out"
F
for s in cron log firewall; do printf '#!/bin/sh\nexit 0\n' > /etc/init.d/$s; done
cat > /etc/rc.common <<'F'
. "$1"
procd_open_instance() { :; }; procd_close_instance() { :; }
# El de mentira es un guion: se arranca otra cosa con su nombre, que es lo que busca ensure.sh.
procd_set_param() { [ "$1" = command ] && { (exec -a "$2" /usr/local/bin/node -e 'setTimeout(() => {}, 1e6)' > /dev/null 2>&1 &); }; }
case $2 in enabled) test -e /var/fake/on ;; enable) touch /var/fake/on ;; start) start_service ;; stop) pkill -f ^/root/radar/crowdsec; true ;; esac
F
chmod +x $B/* /etc/init.d/*
R
mkdir bin; cat > bin/ssh <<F
#!/bin/sh
while [ \$# -gt 0 ]; do case \$1 in -o) shift 2 ;; -O) exit 0 ;; *) break ;; esac; done
shift; exec docker exec -i $N-router sh -c "\$*"
F
chmod +x bin/ssh; export PATH="$T/bin:$PATH"
sed -i 's/^RADAR_PORT=.*/RADAR_PORT=8120/' .env # dentro de su red
# Un bouncer de mentira, y un curl que lo «descarga». La primera vez llega otro fichero: no se debe instalar.
V=crowdsec-firewall-bouncer-v0.0.38; mkdir $V
printf '#!/bin/sh\n[ "$1" = -V ] && exit 0\nsleep 1000\n' > $V/crowdsec-firewall-bouncer; chmod +x $V/crowdsec-firewall-bouncer; tar czf bueno.tgz $V
printf '#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done; cat "$FALSO" > "$2"\n' > bin/curl; chmod +x bin/curl
sed -i "/A=$OWN;/s/H=[0-9a-f]*/H=$(sha256sum bueno.tgz | cut -d' ' -f1)/" router/enviar.sh
sh router/enviar.sh root@router --comprobar > salida 2>&1 </dev/null || fail comprobar el router
grep -q 'Este router sirve' salida || fail comprobar
[ "$(docker exec $N-router sh -c 'ls /root/radar 2>/dev/null | wc -l; wc -l < /etc/crontabs/root 2>/dev/null || echo 0' </dev/null | head -1)" = 0 ] || fail la comprobación ha escrito algo
ok comprobar el router no cambia nada
echo n | sh router/enviar.sh root@router 2>&1 | grep -q 'No se ha cambiado nada' || fail preguntar antes
docker exec $N-router sh -c 'mv /sbin/fw3 /sbin/fw4' </dev/null; sh router/enviar.sh root@router > salida 2>&1 </dev/null; grep -q nftables salida && grep -q 'no sirve' salida || fail rechazar nftables
docker exec $N-router sh -c 'mv /sbin/fw4 /sbin/fw3' </dev/null
ok con nftables se detiene y lo dice
echo s | FALSO=.env sh router/enviar.sh root@router 2>&1 | grep -q 'su huella no coincide' || fail aceptar un programa que no es
docker exec $N-router test -e /root/radar </dev/null && fail ha copiado algo sin tener el programa
ok un programa con otra huella no se instala
# La descarga de verdad: el oficial para el otro procesador llega entero y se acepta, pero aquí no se puede ejecutar.
docker exec -e CPU=$CPU $N-router sh -c 'printf "#!/bin/sh\necho $CPU\n" > /usr/local/bin/uname; chmod +x /usr/local/bin/uname' </dev/null
mv bin/curl bin/curl.no; echo s | sh router/enviar.sh root@router > salida 2>&1; mv bin/curl.no bin/curl
grep -q 'no funciona en este procesador' salida && [ -s router/descargas/crowdsec-firewall-bouncer-v0.0.38-linux-$OTHER.tgz ] || fail la descarga de verdad
ok el bouncer oficial se descarga y su huella coincide
docker exec $N-router sh -c 'rm -r /usr/local/bin/uname /root/radar; grep -c radar /etc/crontabs/root' </dev/null | grep -qx 0 || fail un programa que no funciona deja cosas puestas
export FALSO=$T/bueno.tgz
echo s | sh router/enviar.sh root@router > salida 2>&1; R=$?
sed 's/\x1b\[[0-9;]*m//g' salida | tail -14
docker exec $N-router sh -c 'cd /root/radar && ls -l ensure.conf bouncer.yaml zones.auth | cut -c1-10; sed "s/api_key: ./api_key: x/;/api_key/s/x.*/(clave)/" bouncer.yaml | grep api_; cat ensure.conf; cat /etc/crontabs/root; ls /root/backup-radar' </dev/null
[ $R = 0 ] || fail instalar en el router
docker exec $N-router sh -c 'grep -c RADAR /var/fake/reglas; cat /var/fake/uci' </dev/null | tr '\n' ' '; echo
ok el router queda instalado y conectado
docker exec $N-router sh -c 'sed -i "s/^origins:.*/origins: [cscli, crowdsec]/" /root/radar/bouncer.yaml' </dev/null
echo s | sh router/enviar.sh router > salida 2>&1 || fail repetir en el router
[ "$(docker exec $N-router sh -c 'grep -c "origins: .cscli, crowdsec" /root/radar/bouncer.yaml; grep -c radar/ensure.sh /etc/crontabs/root; ls -d /root/radar.nuevo 2>/dev/null' </dev/null | tr '\n' ' ')" = '1 1 ' ] || fail repetir duplica o pierde algo
ok se puede repetir en el router

# --- La copia de seguridad, como dice el manual: otro servidor, vacío, con las mismas claves ---
docker exec $N-db pg_dump -U radar -Fc radar </dev/null > copia.dump && docker run --rm --network none -v "$T":/t node:22-alpine tar czf /t/copia.tgz -C /t .env config crowdsec/config crowdsec/data crowdsec/radar || fail copiar
docker compose down >/dev/null 2>&1 </dev/null
docker run --rm --network none -v "$T":/t node:22-alpine sh -c 'cd /t && rm -rf .env config postgresql logs geo web-ui crowdsec/config crowdsec/data crowdsec/radar && tar xzpf copia.tgz && chown '"$(id -u):$(id -g)"' .env' </dev/null
sh instalar.sh $BUILD --si > salida 2>&1 </dev/null || fail instalar sobre la copia
docker compose stop radar >/dev/null 2>&1 </dev/null
docker exec -i $N-db pg_restore -U radar -d radar --clean --if-exists < copia.dump || fail recuperar la base de datos
docker compose start radar >/dev/null 2>&1 </dev/null
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do docker exec $N-radar wget -qO- http://127.0.0.1:8120/healthz >/dev/null 2>&1 </dev/null && break; sleep 3; done
rx node --input-type=module - <<'JS' || fail entrar tras recuperar
const u = 'http://127.0.0.1:8120';
const r = await fetch(`${u}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'prueba-instala' }) });
const cookie = r.headers.get('set-cookie')?.split(';')[0];
if (!r.ok || !cookie) throw new Error(`entrar: ${r.status} ${await r.text()}`);
const s = await (await fetch(`${u}/api/status`, { headers: { cookie } })).json();
if (!s.crowdsec.ok || !s.blocks) throw new Error(JSON.stringify(s).slice(0, 300));
JS
ok una copia se recupera: misma contraseña, misma conexión y mismos bloqueos
