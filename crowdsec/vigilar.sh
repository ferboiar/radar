#!/bin/bash
# Aplica en CrowdSec lo que se elige en Radar, sin que Radar mande en CrowdSec ni en Docker.
#
# Radar deja en /radar/orden/orden.json números y nombres, nunca ficheros de configuración. Aquí se revisan uno a
# uno, se escriben los ficheros, se prueban con «crowdsec -t» y solo entonces se recarga. Si algo falla se vuelve a
# lo anterior y se le cuenta a Radar en /radar/estado/estado.json.
#
# Lo que no se haya elegido en Radar sale de los ficheros de siempre: /inicial/radar.yaml, /inicial/config.yaml.local
# y /entradas.d. Por eso este programa arranca antes que CrowdSec, y al final le deja su sitio.
set -u
ORDER=/radar/orden/orden.json
STATE=/radar/estado/estado.json
ETC=/etc/crowdsec
OWN=$ETC/radar # lo aceptado, lo anterior y los ficheros de entradas ya preparados
TMP=$(mktemp -d)
SCAN=radar/escaneo-lento
PRESS=radar/insistencia-puerto
PORTS=radar/puerto-sensible
ERROR=
say() { echo "radar: $*"; }

# --- Leer la orden: nada pasa sin tener la forma esperada ---
get() { yq -r "$2 // \"\"" "$1" 2>/dev/null; }
number() { # fichero, ruta, mínimo, máximo. Vacío vale: no se ha elegido.
  local v; v=$(get "$1" "$2")
  [ -z "$v" ] && return 0
  [[ $v =~ ^[0-9]{1,7}$ ]] && ((10#$v >= $3 && 10#$v <= $4)) && echo "$((10#$v))" && return 0
  return 1
}

rule() { # orden, regla, fichero
  local cap leak ports list=
  cap=$(number "$1" ".rules[\"$2\"].capacity" 1 1000) && leak=$(number "$1" ".rules[\"$2\"].leak" 1 1440) || return 1
  [ -n "$cap" ] && { N=$2 V=$cap yq -i '(select(.name == strenv(N)) | .capacity) = env(V)' "$3" || return 1; }
  [ -n "$leak" ] && { N=$2 V=${leak}m yq -i '(select(.name == strenv(N)) | .leakspeed) = strenv(V)' "$3" || return 1; }
  [ "$2" = $PORTS ] || return 0
  ports=$(get "$1" ".rules[\"$2\"].ports[]")
  [ -z "$ports" ] && return 0
  local p; for p in $ports; do
    [[ $p =~ ^[1-9][0-9]{0,4}$ ]] && ((p < 65536)) || return 1
    list="$list${list:+,}'$p'"
  done
  N=$2 V="dst_port in [$list]" yq -i '(select(.name == strenv(N)) | .filter) |= sub("dst_port in \[[^\]]*\]", strenv(V))' "$3"
}

# Prepara en $2 todos los ficheros que salen de la orden $1 (vacía: los de siempre).
build() {
  local order=$1 out=$2 days items n i name type file f
  rm -rf "$out"; mkdir -p "$out/entradas"
  cp /inicial/radar.yaml "$out/radar.yaml" && cp /inicial/config.yaml.local "$out/config.yaml.local" || return 1
  chmod 644 "$out"/*.*
  D=$OWN/entradas yq -i '.crowdsec_service.acquisition_dir = strenv(D)' "$out/config.yaml.local" || return 1
  for f in /entradas.d/*.yaml /entradas.d/*.yml; do [ -f "$f" ] && cp "$f" "$out/entradas/"; done
  [ -n "$order" ] || return 0
  rule "$order" $SCAN "$out/radar.yaml" && rule "$order" $PRESS "$out/radar.yaml" && rule "$order" $PORTS "$out/radar.yaml" || return 1
  days=$(number "$order" .keep.days 1 3650) && items=$(number "$order" .keep.items 1000 1000000) || return 1
  [ -n "$days" ] && { V=${days}d yq -i '.db_config.flush.max_age = strenv(V)' "$out/config.yaml.local" || return 1; }
  [ -n "$items" ] && { V=$items yq -i '.db_config.flush.max_items = env(V)' "$out/config.yaml.local" || return 1; }
  n=$(yq '.logs // [] | length' "$order") || return 1
  [[ $n =~ ^[0-9]+$ ]] && ((n <= 20)) || return 1
  for ((i = 0; i < n; i++)); do
    name=$(get "$order" ".logs[$i].name"); type=$(get "$order" ".logs[$i].type")
    [[ $name =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,60}$ && $type =~ ^[a-z0-9-]{1,40}$ ]] || return 1
    # El de Radar ocupa el sitio del escrito a mano con el mismo nombre. Sin ficheros, esa carpeta no se lee.
    rm -f "$out/entradas/$name.yaml" "$out/entradas/$name.yml"
    [ "$(yq ".logs[$i].files // [] | length" "$order")" = 0 ] && continue
    f=$out/entradas/$name.yaml
    T=$type yq -n '.filenames = [] | .force_inotify = true | .labels.type = strenv(T)' > "$f" || return 1
    while IFS= read -r file; do
      [[ $file =~ ^[A-Za-z0-9_*][A-Za-z0-9_.*-]*(/[A-Za-z0-9_*][A-Za-z0-9_.*-]*)?$ && ${#file} -le 120 ]] || return 1
      V=/entradas/$name/$file yq -i '.filenames += strenv(V)' "$f" || return 1
    done < <(get "$order" ".logs[$i].files[]")
  done
}
install_files() {
  mkdir -p $ETC/scenarios $OWN/entradas
  cp "$1/radar.yaml" $ETC/scenarios/radar.yaml && cp "$1/config.yaml.local" $ETC/config.yaml.local || return 1
  find $OWN/entradas -type f -delete
  cp -r "$1/entradas/." $OWN/entradas/
}

# --- Colecciones: lo que CrowdSec necesita para entender cada programa ---
installed() { cscli collections list -o json 2>/dev/null | yq -r '.collections[].name'; }
ADDED=()
collections() {
  local c have; have=$(installed)
  while IFS= read -r c; do
    [ -z "$c" ] && continue
    [[ $c =~ ^[A-Za-z0-9_-]{1,40}/[A-Za-z0-9_.-]{1,60}$ ]] || return 1
    grep -qxF "$c" <<< "$have" && continue
    say "instalo la colección $c"
    cscli collections install "$c" >/dev/null 2>&1 || { timeout 40 cscli hub update >/dev/null 2>&1; timeout 40 cscli collections install "$c" >/dev/null 2>&1; }
    # cscli da por bueno lo que no ha podido instalar: se mira.
    installed | grep -qxF "$c" || { ERROR="No se ha podido instalar la colección $c, que hace falta para leer esos registros. Comprueba que CrowdSec tiene salida a Internet."; return 1; }
    ADDED+=("$c")
  done < <(get "$1" '.collections[]')
}

# --- Aplicar ---
alive() { wget -qO /dev/null -T 3 http://127.0.0.1:8080/health 2>/dev/null; }
undo() {
  local c; for c in "${ADDED[@]}"; do cscli collections remove "$c" --force >/dev/null 2>&1; done
  build "$([ -f $OWN/orden.json ] && echo $OWN/orden.json)" "$TMP/antes" && install_files "$TMP/antes"
}
apply() {
  local new=$TMP/orden.json out i
  ERROR=; ADDED=()
  [ -f $ORDER ] && [ ! -L $ORDER ] || return 1
  head -c 65536 $ORDER > "$new"
  ID=$(get "$new" .id)
  [[ $ID =~ ^[a-z0-9]{1,40}$ ]] || { ID=; ERROR='La orden de Radar no se entiende.'; return 1; }
  [ "$ID" = "$(cat $OWN/visto 2>/dev/null)" ] && return 0
  echo "$ID" > $OWN/visto
  if [ "$(yq -o=json -I0 'del(.id)' "$new" 2>/dev/null)" = "$(yq -o=json -I0 'del(.id)' $OWN/orden.json 2>/dev/null || echo '{}')" ]; then
    return 0 # es lo que ya hay puesto
  fi
  build "$new" "$TMP/nuevo" || { ERROR='CrowdSec no ha aceptado el cambio: hay un valor que no vale.'; return 1; }
  collections "$new" || { ERROR=${ERROR:-Esa colección no vale.}; undo; return 1; }
  install_files "$TMP/nuevo" || { ERROR='No se han podido escribir los ficheros de CrowdSec.'; undo; return 1; }
  if ! out=$(crowdsec -c $ETC/config.yaml -t 2>&1); then
    out=$(grep -E 'level=(fatal|error)' <<< "$out" | tail -n 1 | sed -E 's/.*msg="(.*)"( [a-z_]+=.*)?$/\1/; s/[^[:print:]]//g' | cut -c1-200)
    ERROR="CrowdSec no ha aceptado el cambio: ${out:-no pasa su comprobación}"
    undo; return 1
  fi
  # Si al recargar se cae, el contenedor arranca de nuevo: entonces se vuelve a lo anterior (más abajo).
  if [ -f $OWN/orden.json ]; then cp $OWN/orden.json $OWN/anterior.json; else rm -f $OWN/anterior.json; fi
  touch $OWN/en-curso
  cp "$new" $OWN/orden.json
  sync
  kill -HUP 1
  sleep 3
  for ((i = 0; i < 40; i++)); do alive && break; sleep 1; done
  if ((i == 40)); then
    say 'no responde tras recargar: vuelvo a lo anterior'
    kill -TERM 1 # el contenedor arranca otra vez
    sleep 60
  fi
  rm -f $OWN/en-curso
  say "aplicado lo elegido en Radar ($ID)"
}

# --- Contarle a Radar cómo está ---
folders() { # «d carpeta» y «f carpeta/fichero» de lo que hay para leer
  cd /entradas 2>/dev/null || return 0
  find . -mindepth 1 -maxdepth 2 -type d 2>/dev/null | sed 's|^\./|d |' | head -n 200
  find . -mindepth 2 -maxdepth 3 -type f 2>/dev/null | sed 's|^\./|f |' | head -n 800
}
report() {
  AT=$(date +%s) I=$(cat $OWN/visto 2>/dev/null) E=$(cat $OWN/error 2>/dev/null) FILES=$(folders) \
    HAVE=$HAVE yq -n -o=json '.at = env(AT) | .id = strenv(I) | .error = strenv(E) | .files = (strenv(FILES) | split("\n")) | .collections = (strenv(HAVE) | split("\n"))
      | .rules = load("'"$TMP"'/reglas.json") | .keep = load("'"$TMP"'/guardar.json") | .logs = load("'"$TMP"'/entradas.json")' > "$STATE.tmp" 2>"$TMP/fallo" \
    && chmod 644 "$STATE.tmp" && mv "$STATE.tmp" "$STATE" || say "no puedo escribir en ${STATE%/*}: $(head -n 1 "$TMP/fallo")"
}
# Lo de los ficheros de siempre: es lo que vale mientras no se elija otra cosa.
base() {
  yq ea -o=json '[.]' /inicial/radar.yaml > "$TMP/reglas.json"
  yq -o=json '.db_config.flush // {}' /inicial/config.yaml.local > "$TMP/guardar.json"
  echo '[]' > "$TMP/entradas.json"
  local f; for f in /entradas.d/*.yaml /entradas.d/*.yml; do
    [ -f "$f" ] && F=$(basename "$f") yq ea -o=json '[{"file": strenv(F), "type": .labels.type, "files": .filenames}]' "$f" > "$TMP/uno.json" 2>/dev/null &&
      yq -i -o=json '. += load("'"$TMP"'/uno.json")' "$TMP/entradas.json"
  done
}

watch() {
  until [ "$(cat /proc/1/comm)" = crowdsec ] && alive; do sleep 2; done
  local n=0
  base
  HAVE=$(installed)
  report
  while sleep 3; do
    if [ $ORDER -nt "$TMP/mirado" ] || [ ! -e "$TMP/mirado" ] && [ -e $ORDER ]; then
      touch -r $ORDER "$TMP/mirado"
      if apply; then rm -f $OWN/error; else
        echo "$ERROR" > $OWN/error
        say "$ERROR"
      fi
      HAVE=$(installed)
      n=0
      report
    fi
    ((++n % 7)) || report
  done
}

# --- Arranque ---
mkdir -p $OWN
if [ -e $OWN/en-curso ]; then
  say 'el último cambio hizo caer a CrowdSec: vuelvo a lo anterior'
  if [ -f $OWN/anterior.json ]; then mv $OWN/anterior.json $OWN/orden.json; else rm -f $OWN/orden.json; fi
  echo 'CrowdSec dejó de funcionar con ese cambio. Se ha vuelto a lo anterior.' > $OWN/error
  rm -f $OWN/en-curso
fi
if build "$([ -f $OWN/orden.json ] && echo $OWN/orden.json)" "$TMP/nuevo" || { say 'lo elegido en Radar no se entiende: uso los ficheros de siempre'; build '' "$TMP/nuevo"; }; then
  install_files "$TMP/nuevo"
else
  say 'faltan los ficheros iniciales de CrowdSec: sigo con los que hay'
fi
watch &
exec /bin/bash /docker_start.sh
