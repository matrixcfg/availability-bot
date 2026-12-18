FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY *.mjs ./
COPY assets ./assets

# The bot keeps a small SQLite file in /app/data; mount a volume there so it survives updates.
RUN mkdir data && chown node:node data
USER node
VOLUME /app/data

CMD ["node", "bot.mjs"]
