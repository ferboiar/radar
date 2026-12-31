#!/bin/sh
# Instala Radar en este servidor. Pregunta lo mínimo, crea las claves y lo deja en marcha.
#
#   sh instalar.sh        pregunta, proponiendo una respuesta
#   sh instalar.sh --si   acepta lo que propone, sin preguntar
#   sh instalar.sh --construir   construye Radar aquí en vez de descargarlo, por si has cambiado el código
#
# Si algo falla, arréglalo y vuelve a ejecutarlo: conserva las claves y las respuestas y sigue donde estaba.
# No sirve para actualizar: eso está en el manual, en «Actualizar».
set -u
cd "$(dirname "$0")" || exit 1
umask 077
PATH=$PATH:/usr/local/bin
MARK='# Creado por instalar.sh'
YES=''; BUILD=''
for a in "$@"; do
  case $a in --si) YES=1 ;; --construir) BUILD=1 ;; *) echo "No conozco «$a». Se puede usar --si y --construir." >&2; exit 1 ;; esac
done

say() { printf '%s\n' "$*"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31mNo se puede seguir.\033[0m %s\n' "$*" >&2; exit 1; }
# ask «pregunta» «propuesta» → en $A
ask() {
  A=$2; [ -n "$YES" ] && return
  printf '%s [%s]: ' "$1" "$2"; read -r A || stop 'No se puede leer tu respuesta. Para no contestar nada, usa «sh instalar.sh --si».'
  A=${A:-$2}
}
yes() { ask "$1 (s/n)" "$2"; case $A in s|S|si|sí|SI|Sí) return 0 ;; *) return 1 ;; esac; }
get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1; }
# Cada respuesta se guarda en cuanto se sabe: si se corta a medias, no se pierde.
put() {
  grep -v "^$1=" .env > .env.tmp; printf '%s=%s\n' "$1" "$2" >> .env.tmp && mv .env.tmp .env || stop 'No se puede escribir .env en esta carpeta.'
}
key() { [ -n "$(get "$1")" ] || put "$1" "$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"; }
dc() { docker compose "$@" </dev/null; }
up() { out=$(dc up -d "$@" 2>&1) || { echo "$out" | tail -n 15; return 1; }; }
wait_for() { # segundos, orden…
  left=$1; shift
  until "$@" >/dev/null 2>&1 </dev/null; do left=$((left - 3)); [ $left -le 0 ] && return 1; printf .; sleep 3; done
}

# --- 1. ¿Se puede? ---
step '1. Comprobar este servidor'
command -v docker >/dev/null || stop 'No está Docker. Instálalo y vuelve a empezar.'
docker info >/dev/null 2>&1 </dev/null || stop 'Tu usuario no puede usar Docker, o está parado. Prueba con «sudo sh instalar.sh».'
docker compose version >/dev/null 2>&1 </dev/null || stop 'Falta Docker Compose, versión 2 («docker compose version»).'
case $(uname -m) in x86_64|amd64|aarch64|arm64) ;; *) stop "Radar necesita un procesador de 64 bits, y este es $(uname -m)." ;; esac
[ -f compose.yml ] && [ -d app ] || stop 'Ejecútalo dentro de la carpeta de Radar, con todos sus ficheros.'
if [ -f .env ] && ! grep -q "^$MARK" .env; then
  stop 'Aquí ya hay un Radar instalado a mano (existe .env). Para pasar a otra versión mira «Actualizar» en el manual.'
fi
for c in $(sed -n 's/^ *container_name: *//p' compose.yml); do
  from=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c" 2>/dev/null </dev/null) || continue
  [ "$from" = "$(pwd -P)" ] || [ "$from" = "$PWD" ] || stop "Ya hay un contenedor llamado «$c»${from:+, de $from}. Quítalo o cámbiale el nombre antes."
done
free=$(df -Pk . | awk 'NR == 2 { print int($4 / 1048576) }')
[ "${free:-9}" -ge 5 ] || stop "Quedan $free GB libres en esta carpeta y hacen falta 5."
mem=$(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null)
[ "${mem:-2000}" -ge 900 ] || say "Aviso: quedan $mem MB de memoria libre y lo recomendable es 1 GB."
say "Docker $(docker version -f '{{.Server.Version}}' </dev/null), $free GB libres. Todo bien."
[ -f .env ] || { printf '%s\n# Contiene claves: no lo compartas. Qué es cada cosa: ejemplo.env\n' "$MARK" > .env || stop 'No se puede escribir en esta carpeta.'; }

# --- 2. Preguntas ---
step '2. Preguntas'
[ -n "$YES" ] || say 'Entre corchetes va lo que se propone: pulsa Intro para aceptarlo.'

# La dirección por la que se ha entrado por SSH suele ser la buena.
if [ -z "$(get RADAR_IP)" ]; then
  ip=$(echo "${SSH_CONNECTION:-}" | cut -d' ' -f3)
  case $ip in *.*.*.*) ;; *) ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1) ;; esac
  while :; do
    ask 'Dirección de este servidor en tu red' "${ip:-192.168.1.20}"
    echo "$A" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' && break
    say 'Escribe una dirección como 192.168.1.20.'
  done
  put RADAR_IP "$A"
fi

if [ -z "$(get RADAR_TZ)" ]; then
  tz=$(cat /etc/timezone 2>/dev/null || readlink /etc/localtime | sed 's#.*/zoneinfo/##')
  case $tz in */*|UTC) ;; *) tz=$(readlink -f /etc/localtime 2>/dev/null | sed 's#.*/zoneinfo/##;s#^\(posix\|right\)/##') ;; esac
  case $tz in /*|'') tz=UTC ;; esac
  while :; do
    ask 'Zona horaria, como Europe/Madrid' "$tz"
    echo "$A" | grep -Eq '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' && break
    say 'Escríbela con el continente y la ciudad, como America/Mexico_City.'
  done
  put RADAR_TZ "$A"
fi

if [ -z "$(get COMPOSE_PROFILES)$(get RADAR_DB_HOST)" ]; then
  parts=''
  if yes '¿Crear una base de datos PostgreSQL solo para Radar? Di que no si ya tienes una y quieres usarla' s; then
    parts=postgresql
  else
    ask 'Nombre de su contenedor, o su dirección si está en otro equipo' postgresql; host=$A
    ask 'Puerto' 5432; put RADAR_DB_PORT "$A"
    if nets=$(docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' "$host" 2>/dev/null </dev/null); then
      net=''; for n in $nets; do case $n in bridge|host|none) ;; *) net=$n; break ;; esac; done
      [ -n "$net" ] || stop "El contenedor $host está en la red general de Docker, donde los contenedores no se encuentran por su nombre. Conéctalo a una propia: docker network create datos && docker network connect datos $host"
      put RADAR_NETWORK "$net"
      say "Está en la red «$net»: Radar se conectará a ella."
    fi
    put RADAR_DB_HOST "$host"
  fi
  if yes '¿Instalar la consola de CrowdSec? Es opcional, para ver más detalle' s; then parts="${parts:+$parts,}consola"; else put RADAR_CONSOLE_URL no; fi
  put COMPOSE_PROFILES "$parts"
fi

if [ ! -f compose.override.yml ] && [ -z "$(get RADAR_UID)" ]; then
  npm=''
  if yes '¿Tienes en este servidor Nginx Proxy Manager y quieres ver quién ataca a tus sitios?' n; then
    while :; do
      ask 'Carpeta de sus registros, donde están los ficheros *_access.log («no» para dejarlo)' no
      [ "$A" = no ] && break
      case $A in *[!A-Za-z0-9/._@+-]*|[!/]*) say 'Escribe la ruta completa, desde /, sin espacios.'; continue ;; esac
      [ -d "$A" ] && { npm=${A%/}; break; }
      say 'Esa carpeta no existe, o tu usuario no puede verla.'
    done
  fi
  net=$(get RADAR_NETWORK)
  if [ -n "$npm$net" ]; then
    {
      echo '# Lo propio de este servidor. Docker lo suma a compose.yml y al actualizar no se pierde.'
      [ -n "$npm" ] && printf 'services:\n  crowdsec:\n    volumes:\n      - %s:/entradas/nginx-pm:ro\n' "$npm"
      [ -n "$net" ] && printf 'networks:\n  backend:\n    external: true\n'
    } > compose.override.yml
  fi
fi

# Un puerto que ya usa otro programa, u otra pieza de Radar, se cambia por uno libre.
busy() { grep -Eq "^RADAR_([A-Z]+_)?PORT=$1$" .env || { ss -lntu 2>/dev/null || netstat -lntu 2>/dev/null; } | grep -Eq "[:.]$1[[:space:]]" || docker ps --format '{{.Ports}}' </dev/null | grep -q ":$1->"; }
port() { # variable, puerto habitual, para qué
  [ -z "$(get "$1")" ] || return 0
  p=$2
  if busy "$p"; then
    while busy "$p"; do p=$((p + 1)); done
    say "El puerto $2 ($3) ya lo usa otro programa."
    while :; do ask "Otro puerto para $3" "$p"; case $A in ''|*[!0-9]*) ;; *) [ "$A" -ge 1024 ] && [ "$A" -le 65535 ] && ! busy "$A" && break ;; esac; say 'Tiene que estar libre y entre 1024 y 65535.'; done
    p=$A
  fi
  put "$1" "$p"
}
running=$(dc ps -q 2>/dev/null)
if [ -z "$running" ]; then
  port RADAR_PORT 8120 'la web de Radar'
  port RADAR_SYSLOG_PORT 1514 'los registros del router'
  port RADAR_BLOCKS_PORT 8088 'los bloqueos para el router'
  case $(get COMPOSE_PROFILES) in *consola*) port RADAR_CONSOLE_PORT 8121 'la consola de CrowdSec' ;; esac
fi

# --- 3. Claves y carpetas ---
step '3. Claves y carpetas'
for k in RADAR_DB_PASSWORD CROWDSEC_PASSWORD CROWDSEC_UI_PASSWORD BOUNCER_KEY ROUTER_KEY; do key $k; done
uid=${SUDO_UID:-$(id -u)}; gid=${SUDO_GID:-$(id -g)}; [ "$uid" = 0 ] && uid=1000 gid=1000
[ -n "$(get RADAR_UID)" ] || { put RADAR_UID "$uid"; put RADAR_GID "$gid"; }
chmod 600 .env; [ -n "${SUDO_UID:-}" ] && chown "$SUDO_UID:$SUDO_GID" .env
mkdir -p config logs geo backup entrada web-ui postgresql crowdsec/config crowdsec/data crowdsec/radar/orden crowdsec/radar/estado puerta/lista puerta/estado || stop 'No se pueden crear las carpetas.'
say 'Guardadas en .env, que solo puedes leer tú.'

# --- 4. La imagen ---
step '4. Preparar los programas (unos minutos la primera vez)'
V=$(sed -n 's/^ *image: *\(ghcr.io\/ferboiar\/radar:[0-9.]*\)$/\1/p' compose.yml)
[ -n "$V" ] || stop 'compose.yml no dice qué versión de Radar usar. Vuelve a copiar el original.'
chmod -R u+rwX,go+rX app crowdsec/acquis.yaml crowdsec/simulation.yaml crowdsec/vigilar.sh crowdsec/config.yaml.local crowdsec/scenarios crowdsec/entradas 2>/dev/null
if [ -z "$BUILD" ] && docker pull -q "$V" >/dev/null 2>&1 </dev/null; then
  say "Radar ${V##*:} descargado."
elif [ -z "$BUILD" ] && docker image inspect "$V" >/dev/null 2>&1 </dev/null; then
  say "Radar ${V##*:} ya estaba aquí."
else
  [ -n "$BUILD" ] || say 'No se puede descargar ya preparado: se construye aquí, que tarda algo más.'
  out=$(docker build -q -t "$V" app </dev/null 2>&1) || { echo "$out" | tail -n 15; stop 'No se ha podido construir la imagen de Radar. Mira el error de arriba: casi siempre es que no hay Internet.'; }
  say "Radar ${V##*:} construido."
fi
dc pull -q --ignore-buildable crowdsec 2>/dev/null || dc pull -q crowdsec || stop 'No se ha podido descargar CrowdSec. ¿Hay Internet?'
# La web y el colector van con el usuario 1000 y la consola, con el tuyo. Se hace con Docker para no pedir permisos de administrador.
docker run --rm --network none -v "$PWD":/r "$V" sh -c "cd /r && chown 1000:1000 config logs geo crowdsec/radar/orden puerta/lista && chown $(get RADAR_UID):1000 backup && chmod 770 backup && chmod 700 config && chmod 755 logs geo entrada puerta puerta/lista puerta/estado crowdsec crowdsec/radar crowdsec/radar/orden crowdsec/radar/estado && chown $(get RADAR_UID):$(get RADAR_GID) web-ui && chmod 700 web-ui" </dev/null || stop 'No se han podido dar permisos a las carpetas.'
dc config -q || stop 'compose.yml o compose.override.yml tienen un error.'

# --- 5. Base de datos ---
step '5. Base de datos'
pass=$(get RADAR_DB_PASSWORD)
case $(get COMPOSE_PROFILES) in
  *postgresql*)
    up radar-db || stop 'La base de datos no arranca.'
    wait_for 90 docker compose exec -T radar-db pg_isready -q -h 127.0.0.1 -U radar -d radar || stop 'La base de datos no responde. Mira «docker compose logs radar-db».' ;;
  *)
    host=$(get RADAR_DB_HOST)
    works() { dc run --rm --no-deps -T radar node -e 'import("pg").then(async ({ default: pg }) => { const c = new pg.Client({ connectionTimeoutMillis: 8000 }); await c.connect(); await c.query("create table radar_prueba(); drop table radar_prueba"); await c.end(); }).catch((e) => { console.error(e.message); process.exit(1); })' 2>&1; }
    if ! works >/dev/null; then
      sql="create user radar password '$pass'; create database radar owner radar;"
      admin=$(docker exec "$host" printenv POSTGRES_USER 2>/dev/null </dev/null); admin=${admin:-postgres}
      if docker inspect "$host" >/dev/null 2>&1 </dev/null && yes "¿Crear en $host el usuario y la base de datos «radar»?" s; then
        used=$(docker exec "$host" psql -U "$admin" -d postgres -Atc "select 'el usuario' from pg_roles where rolname='radar' union all select 'la base de datos' from pg_database where datname='radar'" </dev/null | paste -sd, -)
        [ -z "$used" ] || stop "En $host ya existe $(echo "$used" | sed 's/,/ y /') «radar», con otra clave. Si es de un Radar anterior, pon su clave en .env, en RADAR_DB_PASSWORD, y vuelve a ejecutar esto."
        echo "$sql" | tr ';' '\n' | sed '/./s/$/;/' | docker exec -i "$host" psql -q -v ON_ERROR_STOP=1 -U "$admin" -d postgres || stop 'PostgreSQL no ha aceptado las órdenes.'
      else
        say 'Ejecuta esto en tu PostgreSQL, como administrador:'; say; say "  $sql" | sed 's/; create/;\n  create/'; say
        [ -n "$YES" ] && stop 'Hazlo y vuelve a ejecutar esto.'
        printf 'Cuando esté hecho, pulsa Intro. '; read -r _
      fi
      works >/dev/null || stop "Radar no puede usar la base de datos: $(works | tail -n 1)"
    fi ;;
esac
say 'Lista.'

# --- 6. CrowdSec ---
step '6. CrowdSec (descarga sus reglas, uno o dos minutos)'
up crowdsec || stop 'CrowdSec no arranca.'
cs() { dc exec -T crowdsec cscli "$@"; }
wait_for 300 docker compose exec -T crowdsec cscli lapi status || stop 'CrowdSec no responde. Mira «docker compose logs crowdsec».'
# Con «-f /dev/null» no guarda la clave en su propio fichero de acceso, que dejaría de funcionar.
cs machines add radar-web --password "$(get CROWDSEC_PASSWORD)" -f /dev/null --force >/dev/null 2>&1 || stop 'CrowdSec no ha aceptado el usuario de Radar.'
case $(get COMPOSE_PROFILES) in *consola*) cs machines add radar-web-ui --password "$(get CROWDSEC_UI_PASSWORD)" -f /dev/null --force >/dev/null 2>&1 || stop 'CrowdSec no ha aceptado el usuario de la consola.' ;; esac
cs bouncers list -o raw 2>/dev/null | grep -q '^radar-router,' || cs bouncers add radar-router --key "$(get BOUNCER_KEY)" >/dev/null 2>&1 || stop 'CrowdSec no ha aceptado la clave del router.'
say; say 'En marcha, con sus usuarios.'

# --- 7. Radar ---
step '7. Radar'
up || stop 'Radar no arranca.'
wait_for 90 docker compose exec -T radar wget -qO- http://127.0.0.1:8120/healthz || stop 'Radar no responde. Mira «docker compose logs radar».'
at="http://$(get RADAR_IP):$(get RADAR_PORT)"
printf '\n\033[1mRadar está en marcha: %s\033[0m\n' "$at"
left=8; code=''
# Con la contraseña ya elegida no hace falta ningún código.
dc exec -T radar wget -qO- http://127.0.0.1:8120/api/login 2>/dev/null | grep -q '"first":true' || left=0
while [ -z "$code" ] && [ $left -gt 0 ]; do code=$(dc logs --no-log-prefix radar 2>&1 | sed -n 's/.*elígela con este código: *\([A-Z0-9-]*\).*/\1/p' | tail -n 1); [ -n "$code" ] || sleep 2; left=$((left - 1)); done
[ -n "$code" ] && say "Ábrelo y elige tu contraseña con este código: $code"
case $(get COMPOSE_PROFILES) in *consola*) say "Consola de CrowdSec: http://$(get RADAR_IP):$(get RADAR_CONSOLE_PORT)" ;; esac
cat <<FIN

Al entrar, Radar te dice qué montar según lo que tengas, con las órdenes ya escritas.
Si lo tuyo es un router OpenWrt, se conecta con esta, que pregunta antes de cambiar nada:

  sh router/enviar.sh root@IP_DEL_ROUTER

Manual: $at/manual
FIN
