FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY *.mjs ./

# Answers are written to /app/data; mount a volume there to keep them.
RUN mkdir data && chown node:node data
USER node
VOLUME /app/data

CMD ["node", "bot.mjs"]
