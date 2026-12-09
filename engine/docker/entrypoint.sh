#!/bin/sh
# Turn the Docker secrets into the environment variables the engine and Claude Code read, then start the engine.
# Extra arguments pass through: `docker compose run --rm kero-engine --check`.
set -e

read_secret() { [ -f "$1" ] && tr -d '\r\n' < "$1" || true; }

[ -z "$KERO_ENGINE_TOKEN" ] && KERO_ENGINE_TOKEN=$(read_secret /run/secrets/kero_engine_token)
[ -z "$CLAUDE_CODE_OAUTH_TOKEN" ] && CLAUDE_CODE_OAUTH_TOKEN=$(read_secret /run/secrets/claude_oauth_token)
# optional: Luna in Home Assistant answers 豆豆's tasks (KERO_HA_URL in docker-compose.yml)
[ -z "$KERO_HA_TOKEN" ] && KERO_HA_TOKEN=$(read_secret /run/secrets/ha_token)
export KERO_ENGINE_TOKEN CLAUDE_CODE_OAUTH_TOKEN KERO_HA_TOKEN

if [ -z "$CLAUDE_CODE_OAUTH_TOKEN" ] && [ -z "$ANTHROPIC_API_KEY" ]; then
  echo "✗ 缺 Claude 令牌：在你电脑上跑 claude setup-token，把它给的令牌存进 NAS 上的 secrets/claude_oauth_token.txt" >&2
  exit 1
fi

# Brain files are written so that you can still open and edit them over the NAS share (SMB) from your computer
umask 000
exec node /app/kero-engine.mjs "$@"
