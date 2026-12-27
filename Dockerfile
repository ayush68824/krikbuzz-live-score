
FROM node:20-bookworm-slim

WORKDIR /app

# Copy dependency manifests
COPY package*.json ./

# Install dependencies exactly from lockfile
RUN npm ci --include=dev

# Copy application source
COPY . .

# Build frontend and prepare production dependencies
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npm", "start"]
