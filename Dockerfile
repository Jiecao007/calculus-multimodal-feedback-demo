FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip python3-venv \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Workspace manifests first so dependency layers cache independently of app code.
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci

COPY backend/feedback_generator/requirements.txt ./backend/feedback_generator/requirements.txt
RUN python3 -m venv /opt/feedback-venv \
  && /opt/feedback-venv/bin/pip install --no-cache-dir -r backend/feedback_generator/requirements.txt

# Bump this marker when Render must rebuild the application-copy layer instead of
# reusing an older image whose dependency layers are still valid.
ARG APP_RELEASE=version1-and-version2-cache-25
RUN echo "Building ${APP_RELEASE}"

COPY . .
RUN npm run build \
  && npm prune --omit=dev

ENV NODE_ENV=production
ENV FEEDBACK_PYTHON=/opt/feedback-venv/bin/python
ENV FEEDBACK_CACHE_DIR=/tmp/feedback-cache
ENV FEEDBACK_TTS_PROVIDER=openai
ENV FEEDBACK_PIPELINE=monolithic

EXPOSE 10000

CMD ["node", "backend/server.js"]
