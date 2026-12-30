FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src src
COPY public public
ENV NODE_ENV=production DB_PATH=/data/bank.db
VOLUME /data
EXPOSE 3000
CMD ["node", "src/main.ts"]
