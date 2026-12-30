#!/bin/sh
# ------------------------------------------------------------------
# exposure.sh - Puertos que este router acepta desde Internet
#
# Solo lee. Recorre las reglas del firewall como lo haria un paquete nuevo
# de un origen cualquiera, para cada servicio que esta escuchando, y anade
# las redirecciones a otros equipos (tambien las que abre UPnP).
#   udp/51820            aceptado por el propio router
#   udp/41641!          aceptado antes de que Radar pueda anotarlo
#   tcp/8443>10.0.5.5:443   redirigido
# ------------------------------------------------------------------
if [ -n "$1" ]; then cat "$1"; else
    st=$(ubus call network.interface.wan status)
    echo "W $(echo "$st" | jsonfilter -e '@.l3_device') $(echo "$st" | jsonfilter -e '@["ipv4-address"][0].address')"
    netstat -lntu 2>/dev/null | sed 's/^/L /'
    iptables -w -S | sed 's/^/F /'
    iptables -w -t nat -S | sed 's/^/N /'
fi | awk '
$1 == "W" { wan = $2; ip = $3; next }
$1 == "L" {
    if ($2 !~ /^(tcp|udp)/) next
    k = split($5, a, ":"); port = a[k]; addr = substr($5, 1, length($5) - length(port) - 1)
    if (addr == "0.0.0.0" || addr == "::" || addr == ip) want[substr($2, 1, 3) "/" port] = 1
    next
}
$2 == "-P" { policy[$1, $3] = $4; next }
$2 == "-A" {
    line = $0; gsub(/-m comment --comment ("[^"]*"|[^ ]+)/, "", line)
    sub(/^[FN] -A [^ ]+ */, "", line)
    rule[$1, $3, ++total[$1, $3]] = line
}
# Coincidencia de una regla: 0 no, 1 si, 2 depende de algo que aqui no se sabe. Deja el destino en T y sus opciones en O.
function test(line, proto, port,    n, w, i, k, neg, ok, all) {
    n = split(line, w, " "); all = 1; neg = 0; T = ""; O = ""
    for (i = 1; i <= n; i++) {
        k = w[i]
        if (k == "!") { neg = 1; continue }
        if (k == "-j" || k == "-g") { T = w[i + 1]; for (i += 2; i <= n; i++) O = O " " w[i]; break }
        if (k == "-m") { i++; continue }
        if (k == "-i") ok = iface(w[++i])
        else if (k == "-o") { ok = 0; i++ }
        else if (k == "-s") { ok = nat; i++ } # una redireccion limitada a un origen tambien se cuenta
        else if (k == "-d") { v = w[++i]; ok = (v == ip "/32" || v == ip) }
        else if (k == "-p") { v = w[++i]; ok = (proto == "" || v == proto || v == "all"); P = v }
        else if (k == "--dport" || k == "--dports") { v = w[++i]; ok = (port == "" || inside(port, v)); D = v }
        else if (k == "--ctstate" || k == "--state") ok = (("," w[++i] ",") ~ /,NEW,/)
        else if (k == "--tcp-flags") { ok = (w[i + 2] == "SYN"); i += 2 }
        else if (k == "--syn") ok = 1
        else if (k == "--sport" || k == "--sports" || k == "--limit" || k == "--limit-burst") { i++; neg = 0; continue }
        else { if (k ~ /^--/) all = all ? 2 : 0; neg = 0; continue }
        if (neg) ok = !ok
        neg = 0
        if (!ok) all = 0
    }
    return all
}
function iface(v) { return v ~ /\+$/ ? index(wan, substr(v, 1, length(v) - 1)) == 1 : v == wan }
function inside(p, list,    n, a, i, r, m) {
    n = split(list, a, ",")
    for (i = 1; i <= n; i++) { m = split(a[i], r, ":"); if (p + 0 >= r[1] + 0 && p + 0 <= r[m] + 0) return 1 }
    return 0
}
function input(chain, proto, port, depth,    i, m, t, v) {
    if (depth > 20) return ""
    for (i = 1; i <= total["F", chain]; i++) {
        m = test(rule["F", chain, i], proto, port); t = T
        if (!m) continue
        if (t == "LOG" && O ~ /RADAR-IN/) logged = 1
        if (t == "ACCEPT") return "A"
        if (t == "DROP" || t == "REJECT") { if (m == 1) return "D"; continue }
        if (t == "RETURN") { if (m == 1) return ""; continue }
        if (("F", t, 1) in rule) { v = input(t, proto, port, depth + 1); if (v == "A" || (v == "D" && m == 1)) return v }
    }
    return ""
}
function mark() { return logged ? "" : "!" }
function accepts(key,    a, v) {
    split(key, a, "/"); logged = 0
    v = input("INPUT", a[1], a[2], 0)
    return v == "A" || (v == "" && policy["F", "INPUT"] == "ACCEPT")
}
function redirects(chain, depth,    i, m, t, p, d, a, n) {
    if (depth > 20) return
    for (i = 1; i <= total["N", chain]; i++) {
        P = "all"; D = "1:65535"
        nat = 1; m = test(rule["N", chain, i], "", ""); nat = 0; t = T; p = P; d = D
        if (!m) continue
        if (t == "DNAT") {
            n = split(O, a, " ")
            if (p == "tcp" || p == "udp" || p == "all") { gsub(/:/, "-", d); n = split(d, L, ","); split(O, a, " ")
                for (n in L) print p "/" L[n] ">" a[2]; delete L }
        } else if (t == "REDIRECT") { split(O, a, " "); if (accepts(p "/" a[2])) { gsub(/:/, "-", d); print p "/" d mark() } }
        else if (("N", t, 1) in rule) redirects(t, depth + 1)
    }
}
END {
    if (wan == "") exit 1
    for (key in want) if (accepts(key)) print key mark()
    redirects("PREROUTING", 0)
    print "~fin"
}' | sort -u | awk '$0 == "~fin" { ok = 1; next } { if (length(s) + length($0) < 900) s = s " " $0 } END { if (ok) print s ? substr(s, 2) : "ninguno" }'
