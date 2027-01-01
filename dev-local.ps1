# Web local de desarrollo contra una base de datos de verdad. CrowdSec es simulado: los bloqueos no llegan al router, pero si quedan anotados en el historial. Contrasena, sesiones y ajustes van aparte (DEV_PREFIX).
# La conexion va en .dev.ps1, que no se sube: PGHOST, PGPORT y PGPASSWORD y, si tienes la consola, RADAR_CONSOLE_CHECK.
. "$PSScriptRoot\.dev.ps1"
$env:PGUSER = 'radar'; $env:PGDATABASE = 'radar'
$env:RADAR_PASSWORD = 'prueba-local'; $env:DEV_PREFIX = 'dev_'; $env:ALLOWLIST = '198.51.100.0/24'
$env:CROWDSEC_LOGIN = 'x'; $env:CROWDSEC_PASSWORD = 'x'; $env:CROWDSEC_URL = 'http://127.0.0.1:8121'; $env:CROWDSEC_METRICS = 'http://127.0.0.1:8121/metrics'
if ($env:RADAR_FAKE) { $env:NODE_OPTIONS = "--import $env:RADAR_FAKE" }  # respuestas simuladas para revisar la interfaz
$env:RADAR_TRY_LANG = '1'  # /analysis?lang=en-GB ensena la pagina en otro idioma
$env:PORT = '8120'; $env:HOST = '127.0.0.1'  # solo este equipo
$env:CONFIG_DIR = "$env:TEMP\radar-dev\config"; $env:INPUT_DIR = "$env:TEMP\radar-dev\entrada"
New-Item -ItemType Directory -Force $env:CONFIG_DIR, $env:INPUT_DIR | Out-Null
Set-Location "$PSScriptRoot\app"
$env:RADAR_CROWDSEC = "$env:TEMP\radar-dev\crowdsec"; $env:RADAR_CROWDSEC_DEV = '1'  # el CrowdSec simulado tambien acepta ajustes
$env:GEO_DIR = "$env:TEMP\radar-dev\geo"; $env:RADAR_GEO_URL = 'http://127.0.0.1:8122'  # base de geolocalizacion en miniatura
$env:BACKUP_DIR = "$env:TEMP\radar-dev\backup"; $env:RADAR_RCLONE = 'node ./test/fake-rclone.mjs'; $env:RADAR_FAKE_CLOUD = "$env:TEMP\radar-dev\destino"; $env:RADAR_FAKE_SLOW = '3000'; $env:RADAR_GRAPH = 'http://127.0.0.1:53690'  # destinos de mentira para las copias
New-Item -ItemType Directory -Force $env:BACKUP_DIR, $env:RADAR_FAKE_CLOUD | Out-Null
$env:RADAR_CONTROL_DEV = '1'; $env:RADAR_PARTS = 'web'  # contenedores de mentira, para probar sus botones. El colector de verdad ya guarda los registros
$env:RADAR_NODE_ARGS = '--use-system-ca --import ./test/fake-crowdsec.mjs --import ./test/fake-tune.mjs --import ./test/fake-geo.mjs'
node --import ./test/fake-docker.mjs --import ./test/fake-releases.mjs src/main.js  # versiones nuevas de mentira
