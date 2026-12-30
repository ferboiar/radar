// «docker exec» entra como administrador del contenedor, que no puede leer la carpeta config. Se pasa al usuario normal de Radar.
if (process.getuid?.() === 0) {
  try {
    process.setgroups([]);
    process.setgid(1000);
    process.setuid(1000);
  } catch { /* se sigue como esté */ }
}
