FROM node:22-bookworm-slim
# ffmpeg (with rubberband for pitch shifting) + yt-dlp
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates \
 && pip3 install --no-cache-dir --break-system-packages -U "yt-dlp[default]" \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000 DATA_DIR=/data NODE_ENV=production XDG_CACHE_HOME=/tmp/.cache
# writable data dir also when running as non-root (e.g. Hugging Face Spaces, uid 1000)
RUN mkdir -p /data && chown -R 1000:1000 /data /app
USER 1000
EXPOSE 3000
CMD ["node", "server.js"]
