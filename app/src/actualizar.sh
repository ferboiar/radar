# Cambia la versión de Radar. Lo ejecuta un contenedor temporal, porque Radar no puede sustituirse a sí mismo mientras funciona.
# Lo prepara updater.js: le da la carpeta de Radar, donde empieza, y deja en /srv los ficheros de la versión nueva y los de la de antes.
# Cuenta por dónde va con líneas «PASO …», y «TUYO …» si sustituye un fichero que habías cambiado. Termina con «FIN bien|vuelta|mal …».
set -u
umask 022
paso() { echo "PASO $1"; }
fin() { echo "FIN $*"; exit 0; }
dc() { docker compose "$@" </dev/null; }
# Lo demás que hay en compose.yml, para saber si la versión nueva también lo cambia.
otros() { dc config --hash '*' 2>/dev/null | grep -v '^radar ' | sort; }
# Responde tres veces seguidas y es la imagen que tiene que ser.
esperar() { # segundos, imagen
  hasta=$(($(date +%s) + $1)); bien=0
  while [ "$(date +%s)" -lt $hasta ]; do
    id=$(dc ps -q radar 2>/dev/null)
    if [ -n "$id" ] && [ "$(docker inspect -f '{{.Config.Image}}' "$id" 2>/dev/null)" = "$2" ] && docker exec "$id" wget -qO- http://127.0.0.1:8120/healthz >/dev/null 2>&1 </dev/null; then
      bien=$((bien + 1)); [ $bien -ge 3 ] && return 0
    else bien=0; fi
    sleep 3
  done
  return 1
}
# Se escribe al lado y se cambia de una vez: así quien esté usando el fichero, como CrowdSec, sigue con el suyo hasta que se reinicie.
poner() { # carpeta de donde sale, fichero
  d=$(dirname "$2")
  [ -d "$d" ] || { mkdir -p "$d" && chown "$DUENO" "$d"; } || return 1
  m=644; [ -x "$1/$2" ] && m=755; [ -e "$2" ] && m=$(stat -c %a "$2")
  cp "$1/$2" "$2.radar-nuevo" && chmod "$m" "$2.radar-nuevo" && chown "$DUENO" "$2.radar-nuevo" && mv -f "$2.radar-nuevo" "$2"
}
deshacer() {
  while IFS= read -r f; do poner "$COPIA" "$f"; done < /tmp/cambian
  while IFS= read -r f; do rm -f "$f"; done < /tmp/nuevos
}
vuelta() { # motivo
  paso volver
  docker logs --tail 15 "$(dc ps -aq radar 2>/dev/null)" 2>&1 | cut -c1-200 | sed 's/^/| /'
  deshacer
  dc up -d --no-deps radar 2>&1 | tail -n 5 | sed 's/^/| /'
  esperar 240 "$IMAGEN:$ANTES" && fin vuelta "$1"
  fin mal parado
}

N=/srv/$FICHEROS; V=/srv/$FICHEROS_ANTES; COPIA=copias/antes-de-$NUEVA
[ -f compose.yml ] && [ -f "$N/compose.yml" ] && [ -f "$V/compose.yml" ] || fin mal carpeta
cmp -s compose.yml "$V/compose.yml" || fin mal compose
grep -qx "    image: $IMAGEN:$NUEVA" "$N/compose.yml" || fin mal paquete
DUENO=$(stat -c %u:%g compose.yml)
OTROS=$(otros)

paso copiar
rm -rf "$COPIA"; mkdir -p "$COPIA" && chown "$DUENO" copias "$COPIA" || fin mal escribir
: > /tmp/cambian; : > /tmp/nuevos; : > /tmp/sobran
guardar() { mkdir -p "$COPIA/$(dirname "$1")" && cp -p "$1" "$COPIA/$1" && echo "$1" >> /tmp/cambian; }
# Los de GitHub no hacen falta en el servidor.
lista() { (cd "$1" && find . -type f ! -path './.git*' | sort); }
lista "$N" > /tmp/todos
while IFS= read -r f; do
  if [ ! -e "$f" ]; then echo "$f" >> /tmp/nuevos; continue; fi
  cmp -s "$N/$f" "$f" && continue
  if ! cmp -s "$V/$f" "$f"; then
    cmp -s "$V/$f" "$N/$f" && continue # lo cambiaste y la versión nueva no lo toca: se queda el tuyo
    echo "TUYO ${f#./}"
  fi
  guardar "$f" || fin mal escribir
done < /tmp/todos
cp /tmp/cambian /tmp/poner
# Los que ya no existen en la versión nueva, si siguen como venían.
lista "$V" > /tmp/antes
while IFS= read -r f; do
  [ -e "$N/$f" ] || ! cmp -s "$V/$f" "$f" && continue
  guardar "$f" && echo "$f" >> /tmp/sobran || fin mal escribir
done < /tmp/antes
chown -R "$DUENO" "$COPIA"
cat /tmp/poner /tmp/nuevos > /tmp/tocar
while IFS= read -r f; do poner "$N" "$f" || { deshacer; fin mal escribir; }; done < /tmp/tocar
while IFS= read -r f; do rm -f "$f"; done < /tmp/sobran
dc config -q 2>/tmp/salida || { sed 's/^/| /' /tmp/salida; deshacer; fin mal config; }

paso cambiar
dc up -d --no-deps radar >/tmp/salida 2>&1 || { tail -n 5 /tmp/salida | sed 's/^/| /'; vuelta arranque; }
paso comprobar
esperar "${PLAZO:-240}" "$IMAGEN:$NUEVA" || vuelta respuesta

# Lo que cambia además de Radar se dice, y lo aplica quien manda en el servidor.
MAS=$( { printf '%s\n' "$OTROS" > /tmp/a; otros | grep -vxFf /tmp/a | cut -d' ' -f1; grep -q '^\./crowdsec/' /tmp/tocar /tmp/sobran && echo crowdsec; } | sort -u | tr '\n' ' ')
# De Radar se quedan dos versiones, esta y la de antes, y solo la última copia de los ficheros. Lo demás solo ocupa sitio.
docker image ls "$IMAGEN" --format '{{.Tag}}' | grep -vxF -e "$NUEVA" -e "$ANTES" | while read -r t; do docker image rm "$IMAGEN:$t" >/dev/null 2>&1; done
for d in copias/antes-de-*; do [ "$d" = "$COPIA" ] || rm -rf "$d"; done
fin bien $MAS
