FROM node:24-slim

# Install runtime dependencies for the Python extractor
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-venv \
    ffmpeg \
    tesseract-ocr \
    git \
    openssh-client \
    && rm -rf /var/lib/apt/lists/*

# Bootstrap and upgrade in one layer so old distributions never enter the image.
ENV PATH="/opt/venv/bin:${PATH}"
RUN /usr/bin/python3 -m venv /opt/venv \
    && /opt/venv/bin/python3 -m pip install --no-cache-dir --upgrade \
    "pip==26.3" "setuptools==84.2.1"

RUN python3 -m pip install --no-cache-dir \
    "yt-dlp[default]==2026.11.23" \
    "youtube-transcript-api>=1.2.4" \
    "pypdf>=5.0.0" \
    "faster-whisper>=1.0" \
    "curl_cffi>=0.7"

WORKDIR /app

# Install all deps (including devDeps) to build
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build
COPY tsconfig.json ./
COPY src ./src
COPY assets ./assets
COPY scripts ./scripts
RUN npm run build

# Prune devDeps after build
RUN npm prune --omit=dev

# Copy Python scripts (ai-memory repo is cloned at runtime via GIT_DEPLOY_KEY_B64 + AI_MEMORY_REPO)
# The extract.ts shells out to run_pipeline.sh; path is resolved at runtime via AI_MEMORY_LOCAL_DIR

ENV NODE_ENV=production
ENV HOST=0.0.0.0
EXPOSE 3000

CMD ["node", "dist/src/server.js"]
