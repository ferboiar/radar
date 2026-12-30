FROM node:22-alpine
ENV NODE_ENV=production TZ=Europe/Madrid
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY test ./test
COPY public ./public
COPY gate ./gate
COPY manual ./manual
# El programa es del administrador y nadie más lo puede cambiar, vengan como vengan los permisos de los ficheros: quien entrase en
# la web podría, si no, reescribir el proceso principal, que sí llega a Docker.
RUN chmod -R u=rwX,go=rX package.json package-lock.json src test public gate manual
RUN mkdir -p /config /entrada && chown node:node /config /entrada
# El proceso principal es administrador solo para poder usar Docker. La web y el colector los lanza él como «node», sin privilegios.
CMD ["node", "src/main.js"]
