FROM node:20-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN npm install --include=dev && npm run build && npm prune --omit=dev
ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "start"]
