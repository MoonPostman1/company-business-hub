FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates poppler-utils tesseract-ocr tesseract-ocr-chi-sim \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json *.mjs ./
COPY harness/ ./harness/
COPY oa/ ./oa/
COPY public/ ./public/
COPY vercel/harness.mjs ./vercel/harness.mjs
RUN chmod a+r package.json *.mjs && chmod -R a+rX harness oa public vercel
ENV HOME=/tmp HUB_HOME=/data HUB_LOCAL_OCR=poppler NODE_ENV=production
USER node
EXPOSE 3095
CMD ["node","container.mjs"]
