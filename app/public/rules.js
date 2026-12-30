// --- Escenarios de CrowdSec: nombre y qué significan ---
export const RULES = {
  'crowdsecurity/http-sensitive-files': ['Busca ficheros sensibles', 'Pide ficheros que suelen guardar contraseñas o copias, como .env, .git o .sql.'],
  'crowdsecurity/http-probing': ['Sondeo de una web', 'Pide muchas páginas que no existen, para averiguar qué hay instalado.'],
  'crowdsecurity/http-crawl-non_statics': ['Recorre la web entera', 'Pide muchas páginas distintas en poco tiempo.'],
  'crowdsecurity/http-admin-interface-probing': ['Busca paneles de administración', 'Prueba direcciones de paneles conocidos, como phpMyAdmin.'],
  'crowdsecurity/http-path-traversal-probing': ['Intenta salir de la carpeta', 'Usa rutas con ../ para leer ficheros del servidor.'],
  'crowdsecurity/http-technology-probing': ['Averigua qué programas usas', 'Pide direcciones propias de programas concretos.'],
  'crowdsecurity/http-bad-user-agent': ['Escáner conocido', 'Se presenta con el nombre de un programa de escaneo.'],
  'crowdsecurity/http-open-proxy': ['Busca un proxy abierto', 'Intenta usar tu servidor para llegar a otras webs.'],
  'crowdsecurity/http-wordpress-scan': ['Busca WordPress', 'Prueba direcciones y fallos típicos de WordPress.'],
  'crowdsecurity/http-cve-probing': ['Prueba fallos conocidos', 'Pide direcciones de fallos de seguridad publicados.'],
  'crowdsecurity/http-sqli-probing': ['Inyección SQL', 'Intenta colar órdenes a la base de datos.'],
  'crowdsecurity/http-xss-probing': ['Inyección de código en la web', 'Intenta colar código en las páginas (XSS).'],
  'crowdsecurity/http-backdoors-attempts': ['Busca puertas traseras', 'Prueba direcciones de programas que dejan otros atacantes.'],
  'crowdsecurity/http-generic-bf': ['Prueba contraseñas en una web', 'Repite inicios de sesión fallidos.'],
  'LePresidente/http-generic-403-bf': ['Insiste donde no puede entrar', 'Repite peticiones que el servidor le niega (403).'],
  'crowdsecurity/iptables-scan-multi_ports': ['Escaneo rápido', 'Prueba más de 15 puertos distintos en poco más de un minuto.'],
  'radar/escaneo-lento': ['Escaneo lento', 'Prueba muchos puertos distintos, espaciados durante horas para no llamar la atención.'],
  'radar/insistencia-puerto': ['Insistencia en un puerto', 'Llama una y otra vez al mismo puerto. También lo hacen los programas de intercambio de archivos que recuerdan tu IP.'],
  'radar/puerto-sensible': ['Puerto sensible', 'Insiste en los puertos más delicados: de administración, como SSH, o de bases de datos.'],
};
// Los de un fallo concreto llevan su número: http-cve-2021-41773, jira_cve-2021-26086…
export const ruleName = (s) => RULES[s]?.[0] ?? (/cve-(\d{4}-\d+)/i.test(s) ? `Fallo conocido CVE-${/cve-(\d{4}-\d+)/i.exec(s)[1]}` : s);
