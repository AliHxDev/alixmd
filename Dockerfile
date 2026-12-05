FROM node:22-bookworm-slim

# Install ffmpeg and CA certificates required for media/audio/sticker commands
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package manifests and install dependencies
COPY package.json ./
RUN npm install --no-audit --no-fund

# Copy application source
COPY . .

# Build frontend & bot bundle
RUN npm run build

# Ensure data and session directories are writable by HuggingFace Spaces UID 1000
RUN mkdir -p /app/data /app/data/session /app/data/sessions /app/data/uploads \
    && chmod -R 777 /app/data

ENV NODE_ENV=production
ENV PORT=7860
ENV HF_SPACE=true

EXPOSE 7860

CMD ["npm", "start"]
