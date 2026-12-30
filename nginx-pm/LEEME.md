# El filtro de Nginx Proxy Manager

Notas técnicas. Para instalarlo, sigue el manual, en «Nginx Proxy Manager»: Radar da las órdenes con tus rutas. Los ficheros originales están en `app/gate/`.

Probado con `jlesage/nginx-proxy-manager` 26.12.1 (NPM 2.17.1, OpenResty 1.31.9.1).

    Internet -> router -> puerto HTTPS del contenedor (nginx, con el filtro dentro) -> sitios

- No cambia puertos ni direcciones, ni hay que recrear el contenedor: basta con recargar nginx.
- A una IP bloqueada se le corta en su primera petición, sin respuesta y sin llegar a los sitios. Solo ve el certificado si ya conoce el dominio.
- Quien entra por la IP o con otro dominio no recibe certificado: eso ya lo hace el proxy, y no deja registro.
- Radar (uid 1000) escribe la lista en `radar/lista` y nginx responde en `radar/estado`. nginx mira cada 5 segundos si ha cambiado y la cambia sin recargar.
- Una lista incompleta o dañada no se usa: sigue la anterior. Sin programa o sin lista, nginx funciona pero no bloquea.
- Lo que corta queda anotado con el código 444. Solo IPv4. Lo protegido en Radar nunca entra en la lista.

## Certificados

No toca `letsencrypt/`. El proxy sigue renovándolos como siempre. Probado con la renovación por DNS: los sitios enseñan el certificado nuevo, la lista sigue puesta y no se corta una descarga en curso.

## Comprobar nginx

Siempre con el usuario del programa. Como root, `nginx -t` puede crear registros que nginx luego no puede abrir, y la recarga fallaría sin avisar:

    docker exec -u app nginx-pm nginx -t && docker exec -u app nginx-pm nginx -s reload

## Cortar antes del cifrado

Opción avanzada, apagada. Añade `stream.conf`, que ocupa el puerto HTTPS del contenedor y pasa los sitios a otro interno (`NPM_HTTPS_PORT`): el bloqueado tampoco ve el certificado, pero hay que recrear el contenedor. Al cambiar de puerto, la imagen reescribe los ficheros de los sitios a partir del panel: lo editado a mano en `proxy_host/*.conf` se pierde; lo de «Advanced» se conserva.

## Al actualizar la imagen

El filtro usa el módulo `lua` de nginx. Si una versión futura lo quitara, nginx no arrancaría. Conviene actualizar a mano y repetir la comprobación.
