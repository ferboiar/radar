Quitar Radar del todo, empezando por el router.
---
## 1. El router

Quita primero las tareas programadas. Si no, `ensure.sh` lo repone todo a los cinco minutos.

```sh En el router
sed -i '/radar/Id' /etc/crontabs/root; /etc/init.d/cron restart
/etc/init.d/radar-bouncer stop; /etc/init.d/radar-bouncer disable; rm /etc/init.d/radar-bouncer
for c in input_wan_rule forwarding_wan_rule; do
  iptables -D $c -m conntrack --ctstate NEW -m limit --limit 20/second --limit-burst 100 -j LOG --log-level 7 --log-prefix "RADAR-IN "
done
iptables -t mangle -D PREROUTING -m conntrack --ctdir ORIGINAL -m set --match-set radar-block src -j RADAR_BLOCK
iptables -t mangle -D PREROUTING -m conntrack --ctstate NEW -m set --match-set radar-zones src -j RADAR_BLOCK
iptables -t mangle -F RADAR_BLOCK; iptables -t mangle -X RADAR_BLOCK
ipset destroy radar-block; ipset destroy radar-zones
uci delete firewall.radar; uci commit firewall
uci delete system.@system[0].log_ip; uci delete system.@system[0].log_port
uci delete system.@system[0].log_proto; uci set system.@system[0].log_size=64; uci set system.@system[0].conloglevel=8; uci commit system
rm /etc/firewall.radar; sed -i '/radar/d' /etc/sysupgrade.conf
/etc/init.d/firewall reload; /etc/init.d/log restart
```

Tu cortafuegos queda como estaba antes de Radar, y el registro del router, con los valores de fábrica de OpenWrt. Si alguna orden dice que algo no existe, sigue con la siguiente. Cuando lo hayas comprobado, borra la carpeta `/root/radar`.

## 2. El filtro del proxy

Si lo instalaste, sigue las órdenes para deshacerlo que hay en **Bloqueos** de esa entrada, al final de **Instalar el filtro**. Hazlo antes de apagar Radar.

## 3. Los contenedores

```sh
docker compose down
```

Tus datos siguen en su carpeta y en PostgreSQL. Si solo querías parar Radar un tiempo, déjalo aquí.

## 4. Los datos

:::aviso No se puede deshacer
Esto borra todo el historial, tus notas y tus ajustes. Haz antes una [copia](/manual/copias) si dudas.
:::

:::pestanas
=== La base de datos la creó el instalador
Está en la carpeta `postgresql`, dentro de la de Radar. Se va al borrar esa.
=== Usas un PostgreSQL tuyo
Cambia `postgresql` por el nombre de su contenedor. Lo demás que haya en él no se toca:

```sh
docker exec -i postgresql psql -U postgres <<SQL
drop database radar;
drop user radar;
SQL
```
:::

Después puedes borrar la carpeta de Radar. Algunas carpetas son de otros usuarios, así que hace falta `sudo`.
