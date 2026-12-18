FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY index.js config.js quote-image.js ./
COPY assets ./assets

CMD ["node", "index.js"]
