FROM node:22-alpine
LABEL org.opencontainers.image.title="Radar" \
      org.opencontainers.image.description="Quién intenta entrar en tu red desde Internet, en un mapa, y cómo bloquearlo" \
      org.opencontainers.image.source="https://github.com/ferboiar/radar" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
ENV NODE_ENV=production TZ=UTC
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY test ./test
COPY public ./public
COPY gate ./gate
COPY manual ./manual
COPY i18n ./i18n
# El programa es del administrador y nadie más lo puede cambiar, vengan como vengan los permisos de los ficheros: quien entrase en
# la web podría, si no, reescribir el proceso principal, que sí llega a Docker.
RUN chmod -R u=rwX,go=rX package.json package-lock.json src test public gate manual i18n
# Lleva las copias de seguridad a la nube y a otras carpetas de la red.
RUN apk add --no-cache rclone
RUN mkdir -p /config /entrada /backup && chown node:node /config /entrada /backup
# El proceso principal es administrador solo para poder usar Docker. La web y el colector los lanza él como «node», sin privilegios.
CMD ["node", "src/main.js"]
