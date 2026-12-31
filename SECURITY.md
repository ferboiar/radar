# Seguridad

## Comunicar un problema

**No abras una incidencia pública.** Cuéntalo en privado con el botón **Report a vulnerability** de la pestaña [Security](https://github.com/ferboiar/radar/security/advisories/new). Solo lo verá quien mantiene Radar.

Ayuda mucho que digas:

- La versión: está en **Ajustes, Acerca de**.
- Qué puede hacer quien lo aproveche y desde dónde: Internet, tu red local o con la sesión iniciada.
- Los pasos para repetirlo.

Quita antes tu IP pública, tus claves y tus contraseñas.

Radar lo mantiene una persona en su tiempo libre, así que no hay un plazo fijo. Cuando esté corregido se publicará una versión nueva y un aviso, con tu nombre si quieres. Por favor, espera a entonces para contarlo en público.

## Qué versiones se corrigen

Solo la última. Radar avisa cuando sale otra y se actualiza con un botón. También se puede a mano: mira la página **Actualizar** del manual.

## Con qué cuenta Radar

Esto es así a propósito. Lo que se salte uno de estos límites sí es un problema:

- La web es para la red local o una VPN. No está pensada para abrirla a Internet.
- La web y el colector de registros no tienen privilegios ni acceso a Docker. Solo lo tiene el proceso principal, que no abre puertos y solo admite ver, arrancar, parar y reiniciar los contenedores que usa Radar.
- Las claves se guardan en `.env` y en `config/`, que solo puede leer su usuario. Quien ya sea administrador del servidor puede verlas.
- Los registros del router llegan por la red local sin cifrar. Al principio se aceptan de cualquier equipo de esa red; en los **Registros** de la entrada se elige de cuáles.

Los fallos de CrowdSec, PostgreSQL u OpenWrt se comunican a sus proyectos. Si Radar los usa de forma insegura, entonces sí, aquí.
