FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip python3-venv \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY feedback_generator/requirements.txt ./feedback_generator/requirements.txt
RUN python3 -m venv /opt/feedback-venv \
  && /opt/feedback-venv/bin/pip install --no-cache-dir -r feedback_generator/requirements.txt

COPY . .
RUN npm run build \
  && npm prune --omit=dev

ENV NODE_ENV=production
ENV FEEDBACK_PYTHON=/opt/feedback-venv/bin/python
ENV FEEDBACK_CACHE_DIR=/tmp/feedback-cache
ENV FEEDBACK_TTS_PROVIDER=openai
ENV FEEDBACK_PIPELINE=monolithic

EXPOSE 10000

CMD ["npm", "start"]
