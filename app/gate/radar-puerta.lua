-- Puerta de entrada de Radar: decide si una dirección está bloqueada.
-- La lista la escribe Radar en radar/lista/lista.bin: tramos ordenados y sin solapes de direcciones IPv4.
-- El parte de vuelta va en otra carpeta, radar/estado, donde Radar solo puede leer.
-- Cada proceso la relee cuando cambia, sin recargar nginx: no se corta ninguna descarga en curso.
local ffi = require "ffi"
local bit = require "bit"

local DIR = "/config/nginx/custom/radar/"
local CADA = 5 -- segundos entre comprobaciones
local MAX = 2000000 -- tramos

local M = { version = "ninguna", n = 0 }
local datos, tramos -- «datos» mantiene viva la memoria a la que apunta «tramos»

local function numero(a, b, c, d) return a * 16777216 + b * 65536 + c * 256 + d end

-- Busca por mitades: 20 comparaciones para un millón de tramos.
local function dentro(ip)
  local lo, hi = 0, M.n - 1
  while lo <= hi do
    local m = bit.rshift(lo + hi, 1)
    if ip < tramos[2 * m] then hi = m - 1
    elseif ip > tramos[2 * m + 1] then lo = m + 1
    else return true end
  end
  return false
end

-- Solo IPv4. Las IPv6 no se miran, salvo las que llevan una IPv4 dentro.
local function bloqueada(ip)
  if M.n == 0 or not ip then return false end
  local a, b, c, d = ip:match("^:?:?[fF]*:?(%d+)%.(%d+)%.(%d+)%.(%d+)$")
  return a ~= nil and dentro(numero(a, b, c, d))
end

-- Solo vale una lista entera: cabecera, tamaño, suma de control y tramos en orden. Si no, sigue la anterior.
local function leer()
  local f = io.open(DIR .. "lista/lista.bin", "rb")
  if not f then return nil, "no hay lista" end
  local n, crc, version = (f:read("*l") or ""):match("^RADAR1 (%d+) (%d+) (%x+)$")
  n = tonumber(n)
  if not n or n > MAX then f:close() return nil, "cabecera no válida" end
  if version == M.version then f:close() return true end
  local cuerpo = f:read("*a") or ""
  f:close()
  if #cuerpo ~= n * 8 then return nil, "lista incompleta" end
  if ngx.crc32_long(cuerpo) ~= tonumber(crc) then return nil, "lista dañada" end
  local t = ffi.new("uint32_t[?]", math.max(1, n * 2))
  ffi.copy(t, cuerpo, #cuerpo)
  local antes = -1
  for i = 0, n * 2 - 1, 2 do
    if t[i] <= antes or t[i + 1] < t[i] then return nil, "lista desordenada" end
    antes = t[i + 1]
  end
  datos, tramos, M.n, M.version = t, t, n, version
  return true
end

local function corta(ip)
  if not bloqueada(ip) then return false end
  ngx.shared.radar_puerta:incr("cortes", 1, 0)
  return true
end
function M.entrada() return corta(ngx.var.remote_addr) end
-- La dirección de la conexión, no la que diga una cabecera: esa la escribe el visitante.
function M.peticion() return corta(ngx.var.realip_remote_addr or ngx.var.remote_addr) end

-- Parte para Radar: qué lista está puesta de verdad.
local function parte(err)
  local tmp = DIR .. "estado/estado.tmp"
  local f = io.open(tmp, "wb")
  if not f then return end
  f:write(string.format('{"version":"%s","count":%d,"at":%d,"cuts":%d,"error":%s}\n', M.version, M.n, ngx.time(),
    ngx.shared.radar_puerta:get("cortes") or 0, err and '"' .. err .. '"' or "null"))
  f:close()
  os.rename(tmp, DIR .. "estado/estado.json")
end

function M.vigilar(informa)
  local ultimo
  local function vuelta(fin)
    if fin then return end
    local bien, r, err = pcall(leer)
    if not bien then r, err = nil, "error al leer" ngx.log(ngx.ERR, "radar: ", r) end
    if err ~= ultimo and ngx.worker.id() == 0 then
      ngx.log(ngx.WARN, "radar: ", err and err .. "; sigue la lista " .. M.version or "lista correcta")
      ultimo = err
    end
    if informa and ngx.worker.id() == 0 then parte(err) end
  end
  ngx.timer.at(0, vuelta)
  ngx.timer.every(CADA, vuelta)
end

pcall(leer) -- al arrancar, antes de aceptar la primera conexión
return M
