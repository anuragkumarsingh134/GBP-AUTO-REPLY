FROM node:22-alpine

WORKDIR /app

# Install production dependencies first for better layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy application source
COPY index.js ./
COPY src ./src
COPY public ./public

# Prepare persistent data directory for non-root user
RUN mkdir -p /app/data && chown -R node:node /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3500
ENV DATA_DIR=/app/data

EXPOSE 3500
VOLUME ["/app/data"]

USER node

CMD ["node", "index.js"]
