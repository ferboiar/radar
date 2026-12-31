#!/bin/bash
# Actualizar Radar desde Radar, con un Docker de verdad: una versión que va bien, otra rota que tiene que volver sola a la de antes y un
# compose.yml cambiado a mano, que no se debe perder. Las versiones son de mentira y salen de un registro propio, no de Internet.
# Solo toca los contenedores que crea, y los borra al terminar. Solo publica dos puertos, para este mismo equipo.
#   bash app/test/update-live.sh
set -u
HERE=$(cd "$(dirname "$0")/../.." && pwd); N=radar-prueba-act; T=$(mktemp -d "$HERE/.prueba.XXXXXX"); PORT=${PUERTO:-5057}; WEB=$((PORT + 1))
IMAGE=127.0.0.1:$PORT/radar; TOOLS=$(sed -n "s/^const TOOLS = \['docker', '\(sha256:[0-9a-f]*\)'.*/docker@\1/p" "$HERE/app/src/updater.js")
A=$(printf 'a%.0s' {1..40}); B=${A//a/b}; C=${A//a/c}; D=${A//a/d}
clean() {
  docker rm -fv $N $N-actualizador $N-db $N-red $N-registro
  docker image ls "$IMAGE" --format '{{.Repository}}:{{.Tag}}' | xargs -r docker image rm -f
  docker run --rm --network none -v "$T":/t node:22-alpine sh -c 'rm -rf /t/* /t/.[!.]*'; rmdir "$T"
}
trap 'clean >/dev/null 2>&1' EXIT
fail() { echo "MAL $*"; docker ps -a --filter name=$N --format '{{.Names}} {{.Image}} {{.Status}}'; for c in $N-actualizador $N; do echo "== $c"; docker logs --tail 25 $c 2>&1 | cut -c1-220; done; exit 1; }
ok() { echo "OK $* (${SECONDS} s)"; }
[ -n "$TOOLS" ] || fail no encuentro las herramientas de Docker en updater.js
docker rm -f $N $N-actualizador $N-db $N-red $N-registro >/dev/null 2>&1
chmod 755 "$T"; mkdir -p "$T/web" "$T/casa"

# --- Los ficheros de cada versión, como los da GitHub: una carpeta con el nombre del cambio ---
tree() { # cambio, versión
  local d=$T/web/radar-$1; mkdir -p "$d"
  (cd "$HERE" && tar cf - --exclude=node_modules --exclude='.prueba.*' app crowdsec/{acquis.yaml,simulation.yaml,vigilar.sh,config.yaml.local,scenarios} router compose.yml instalar.sh ejemplo.env README.md) | tar xf - -C "$d"
  mkdir -p "$d/crowdsec/entradas"; touch "$d/crowdsec/entradas/.gitkeep"
  sed -i "/^networks:/,\$d; s/^name: radar$/name: $N/; /^    ports: /d; s/^    networks: \[backend\]/    network_mode: bridge/
    s/container_name: radar$/container_name: $N/; s/container_name: radar-db/container_name: $N-db/; s/container_name: crowdsec/container_name: $N-otro/; s#ghcr.io/ferboiar/radar:[0-9.]*#$IMAGE:$2#" "$d/compose.yml"
  sed -i "0,/\"version\": \"[0-9.]*\"/s//\"version\": \"$2\"/" "$d/app/package.json"
}
tree $A 99.0.0; tree $B 99.1.0; tree $C 99.2.0; tree $D 99.3.0
grep -Eq 'ports:|backend|container_name: (radar|crowdsec|radar-db)$' "$T/web/radar-$A/compose.yml" && { echo 'MAL el compose de prueba no está aislado'; exit 1; }
for r in $B $C $D; do echo '# cambio de la versión nueva' >> "$T/web/radar-$r/crowdsec/acquis.yaml"; echo nuevo > "$T/web/radar-$r/router/nuevo.sh"; rm "$T/web/radar-$r/router/prueba-expuesto.txt" 2>/dev/null; done
grep -q prueba-expuesto <(cd "$T/web/radar-$A" && find router) || echo viejo > "$T/web/radar-$A/router/prueba-expuesto.txt"
echo 'throw new Error("rota a propósito");' > "$T/web/radar-$C/app/src/web.js"
for r in $A $B $C $D; do tar czf "$T/web/$r" -C "$T/web" "radar-$r"; done

# --- Sus imágenes ---
docker run -d --name $N-registro -p 127.0.0.1:$PORT:5000 registry:2 >/dev/null || fail el registro
image() { # cambio, versión, desde cuál
  if [ -z "${3:-}" ]; then docker build -q --label org.opencontainers.image.revision=$1 -t "$IMAGE:$2" "$T/web/radar-$1/app"
  else printf 'FROM %s\nCOPY package.json ./\nCOPY src ./src\nRUN chmod -R u=rwX,go=rX package.json src\n' "$IMAGE:$3" | docker build -q --label org.opencontainers.image.revision=$1 -t "$IMAGE:$2" -f - "$T/web/radar-$1/app"; fi >/dev/null || fail construir la $2
}
image $A 99.0.0; for x in "$B 99.1.0" "$C 99.2.0" "$D 99.3.0"; do image $x 99.0.0; done
for v in 99.1.0 99.2.0 99.3.0; do docker push -q "$IMAGE:$v" >/dev/null || fail subir la $v; docker image rm "$IMAGE:$v" >/dev/null; done
ok cuatro versiones preparadas

# --- Una instalación con la primera ---
cat > "$T/web/servidor.mjs" <<'JS'
import http from 'node:http'; import fs from 'node:fs';
http.createServer((q, r) => { try { r.end(fs.readFileSync(`/web${new URL(q.url, 'http://x').pathname}`)); } catch { r.writeHead(404).end(); } }).listen(9000);
JS
docker run -d --name $N-red --network bridge -v "$T/web":/web:ro node:22-alpine node /web/servidor.mjs >/dev/null || fail la web de las versiones
ip() { docker inspect -f '{{.NetworkSettings.Networks.bridge.IPAddress}}' $1; }
publish() { node -e '
  const list = process.argv.slice(1).map((v) => ({ tag_name: `v${v}`, published_at: "2027-01-01T00:00:00Z", body: `**La ${v}**\n\n- Un cambio.` }));
  process.stdout.write(JSON.stringify(list));' "$@" > "$T/web/releases"; }
cp -a "$T/web/radar-$A/." "$T/casa/"; cd "$T/casa" || exit 1
mkdir -p config logs geo entrada puerta/lista puerta/estado postgresql crowdsec/radar/orden crowdsec/radar/estado
printf 'RADAR_DB_PASSWORD=prueba\nCOMPOSE_PROFILES=postgresql\n' > .env; chmod 600 .env
docker compose up -d radar-db >/dev/null 2>&1 </dev/null || fail la base de datos
echo "RADAR_DB_HOST=$(ip $N-db)" >> .env # sin red propia no hay nombres: por su dirección
cat > compose.override.yml <<YML
services:
  radar:
    ports: ["127.0.0.1:$WEB:8120"]
    environment: { RADAR_IMAGE: "$IMAGE", RADAR_RELEASES: "http://$(ip $N-red):9000/releases", RADAR_FILES: "http://$(ip $N-red):9000/", RADAR_PLAZO: "45", MIO: "si" }
YML
echo '# mío' >> crowdsec/simulation.yaml; echo '# mío' >> crowdsec/acquis.yaml # uno que la nueva no cambia y otro que sí
docker run --rm --network none -v "$PWD":/r node:22-alpine sh -c 'cd /r && chown 1000:1000 config logs geo crowdsec/radar/orden puerta/lista && chmod 700 config'
publish 99.0.0
docker compose up -d --no-deps radar >/dev/null 2>&1 </dev/null || fail arrancar
CODE=; for _ in $(seq 60); do CODE=$(docker logs $N 2>&1 | sed -n 's/.*con este código: //p' | tail -n 1); [ -n "$CODE" ] && break; sleep 1; done
[ -n "$CODE" ] || fail la web no arranca
ok una instalación con la 99.0.0

# --- La web de cada paso, desde fuera de Radar: lo que se para es Radar ---
cat > "$T/web/pedir.mjs" <<'JS'
const [code, want] = process.argv.slice(2);
const u = `http://127.0.0.1:${process.env.WEB}/api`; const h = { 'content-type': 'application/json' }; let cookie;
const go = async (p, body) => { const r = await fetch(u + p, body ? { method: 'POST', headers: { ...h, cookie }, body: JSON.stringify(body) } : { headers: { cookie } }); return { r, j: await r.json() }; };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const enter = code === '-' ? await go('/login', { password: 'prueba-actualiza' }) : await go('/first', { code, next: 'prueba-actualiza', zone: 'UTC' });
cookie = enter.r.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error(`entrar: ${JSON.stringify(enter.j)}`);
let { j } = await go('/update/check', {});
for (let i = 0; i < 25 && !j.can; i++) { await wait(1000); ({ j } = await go('/update')); }
if (want === 'nada') { if (j.list.length || !j.can) throw new Error(JSON.stringify(j)); if ((await go('/update', { current: 'prueba-actualiza' })).r.status !== 400) throw new Error('se actualiza sin haber otra'); process.exit(); }
if (j.list[0]?.v !== want || !j.can) throw new Error(JSON.stringify(j));
if ((await go('/update', { current: 'otra' })).j.field !== 'current') throw new Error('acepta otra contraseña');
const { j: { id }, r } = await go('/update', { current: 'prueba-actualiza' });
if (!id) throw new Error(`no empieza: ${r.status}`);
const steps = []; const from = Date.now(); let down = 0;
for (;;) {
  if (Date.now() - from > 240e3) throw new Error(`no acaba: ${steps}`);
  try { ({ j } = await go('/update')); if (j.last?.id === id) break; if (j.job && steps.at(-1) !== j.job.step) steps.push(j.job.step); } catch { down++; }
  await wait(500);
}
console.log(JSON.stringify({ now: j.now, ok: j.last.ok, back: j.last.back ?? null, more: j.last.more ?? null, yours: j.last.yours ?? null, error: j.last.error ?? null, steps, s: Math.round((Date.now() - from) / 1000), down: Math.round(down / 2) }));
JS
ask() { docker run --rm --network host -e WEB=$WEB -v "$T/web":/web:ro node:22-alpine node /web/pedir.mjs "$@" </dev/null; }
says() { echo "$OUT" | grep -qF "$1" || fail "se esperaba $1 en $OUT"; }
state() { docker inspect -f '{{.State.StartedAt}}' $N-db; sha256sum .env compose.override.yml crowdsec/simulation.yaml; }
settled() { for _ in $(seq 20); do docker inspect $N-actualizador >/dev/null 2>&1 || return 0; sleep 1; done; fail queda el contenedor temporal; }

ask "$CODE" nada || fail sin versiones nuevas no debe ofrecer nada
ok sin otra versión no hay nada que actualizar
HAD=$(docker image inspect "$TOOLS" >/dev/null 2>&1 && echo si); BEFORE=$(state)
publish 99.1.0 99.0.0; OUT=$(ask - 99.1.0) || fail actualizar
echo "  $OUT"; says '"now":"99.1.0","ok":true'; says '"more":["crowdsec"]'; says '"yours":["crowdsec/acquis.yaml"]'; settled
[ "$(docker inspect -f '{{.Config.Image}}' $N)" = "$IMAGE:99.1.0" ] && cmp -s compose.yml "$T/web/radar-$B/compose.yml" && cmp -s app/package.json "$T/web/radar-$B/app/package.json" || fail no están los ficheros nuevos
[ -e router/nuevo.sh ] && [ ! -e router/prueba-expuesto.txt ] && [ ! -e .github ] || fail ficheros que sobran o faltan
[ "$BEFORE" = "$(state)" ] || fail ha tocado lo que no debía
grep -q '# mío' copias/antes-de-99.1.0/crowdsec/acquis.yaml && grep -q ':99.0.0' copias/antes-de-99.1.0/compose.yml || fail la copia
docker inspect -f '{{.Config.Env}}' $N | grep -q MIO=si || fail ha perdido compose.override.yml
[ -n "$HAD" ] || ! docker image inspect "$TOOLS" >/dev/null 2>&1 || fail quedan las herramientas
[ "$(stat -c %u:%g compose.yml copias router/nuevo.sh | sort -u)" = "$(id -u):$(id -g)" ] || fail los ficheros tienen otro dueño
docker compose up -d --no-deps radar >/dev/null 2>&1 </dev/null; [ "$(docker inspect -f '{{.Config.Image}}' $N)" = "$IMAGE:99.1.0" ] || fail Docker Compose no la reconoce
for _ in $(seq 60); do docker exec $N wget -qO- http://127.0.0.1:8120/healthz >/dev/null 2>&1 </dev/null && break; sleep 1; done
ok una versión que va bien: ficheros, imagen y copia, sin tocar la base de datos ni lo mío

publish 99.2.0 99.1.0; OUT=$(ask - 99.2.0) || fail la que está rota
echo "  $OUT"; says '"now":"99.1.0","ok":false,"back":true'; says 'no respond'; settled
cmp -s compose.yml "$T/web/radar-$B/compose.yml" && cmp -s app/src/web.js "$T/web/radar-$B/app/src/web.js" || fail no ha recuperado los ficheros
[ "$BEFORE" = "$(state)" ] && [ "$(docker inspect -f '{{.Config.Image}}' $N)" = "$IMAGE:99.1.0" ] || fail no ha vuelto
ok una versión rota: vuelve sola a la de antes

echo '# mío' >> compose.yml; SUM=$(sha256sum compose.yml)
publish 99.3.0 99.1.0; OUT=$(ask - 99.3.0) || fail con compose.yml cambiado
echo "  $OUT"; says '"now":"99.1.0","ok":false,"back":false'; says 'compose.override.yml'; settled
[ "$SUM" = "$(sha256sum compose.yml)" ] || fail ha pisado compose.yml
ok con cambios en compose.yml no toca nada y dice por qué
