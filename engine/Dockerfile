# Kero Engine for a NAS (or any always-on Linux box): Node + Claude Code + engine/kero-engine.mjs.
# GitHub builds it on every change to engine/ (.github/workflows/engine-image.yml) as
# ghcr.io/<owner>/kero-engine; the NAS only keeps docker-compose.yml, secrets/ and the brain folder.
# The image holds no secrets: the engine key and the Claude token come in as Docker secrets.
FROM node:22-slim

# Claude Code, pinned by build arg so a rebuild is reproducible; bump it to update
ARG CLAUDE_CODE_VERSION=latest
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force

WORKDIR /app
COPY kero-engine.mjs docker/entrypoint.sh ./
RUN chmod 755 /app/entrypoint.sh

# Claude Code keeps its settings under $HOME; the engine never writes there otherwise.
# The first-run screens are skipped (they are for people at a terminal; the engine only uses claude -p).
ENV HOME=/home/kero \
    KERO_BRAIN=/brain \
    KERO_HEALTH_FILE=/tmp/kero-engine-health.json \
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
RUN mkdir -p /home/kero /brain \
 && echo '{"hasCompletedOnboarding":true}' > /home/kero/.claude.json \
 && chmod -R 777 /home/kero

# Healthy = the office answered within the last 3 minutes and Claude's last run (if any) worked.
# docker ps / the NAS Docker app then shows "unhealthy" when the key or the Claude token stops working.
HEALTHCHECK --interval=60s --timeout=10s --start-period=60s --retries=3 \
  CMD node -e "const h=JSON.parse(require('fs').readFileSync(process.env.KERO_HEALTH_FILE,'utf8'));process.exit(Date.now()-h.at<180e3&&h.office&&h.claude!==false?0:1)"

# No ports: the engine only connects out to your office and to Claude.
ENTRYPOINT ["/app/entrypoint.sh"]
