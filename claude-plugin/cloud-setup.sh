#!/bin/bash
# Kero Office hooks for Claude Code cloud sessions (claude.ai project threads).
#
# Put one line in the cloud environment's setup script (it runs before Claude starts in every new session, for every
# repository on that environment, so no repository needs changing):
#
#   curl -fsSL https://raw.githubusercontent.com/Jkeroromk/KeroOffice/main/claude-plugin/cloud-setup.sh | bash || true
#
# It downloads the hook script to ~/.kero/ and registers it in ~/.claude/settings.json (user settings), so every
# Claude Code session on that environment reports its work to Kero Office. The key is NOT here: set the environment
# variable KERO_EVENTS_TOKEN (a keroev_… key from <office>/engine) and allow the office's host in the environment's
# network settings. Without the key the hooks do nothing.
#
# Optional variables for this script: KERO_URL (default https://kero-office.vercel.app), KERO_REF (git ref, default main).
set -euo pipefail

REF="${KERO_REF:-main}"
URL="${KERO_URL:-https://kero-office.vercel.app}"
DIR="$HOME/.kero"
mkdir -p "$DIR" "$HOME/.claude"

curl -fsSL "https://raw.githubusercontent.com/Jkeroromk/KeroOffice/$REF/claude-plugin/hooks/kero-hooks.mjs" -o "$DIR/kero-hooks.mjs"

# the office's address (not secret); keep a hooks.json someone already wrote
[ -f "$DIR/hooks.json" ] || printf '{ "url": "%s" }\n' "$URL" > "$DIR/hooks.json"

# add our hooks to the user settings, keeping whatever is there; running it twice changes nothing
node - "$HOME/.claude/settings.json" "$DIR/kero-hooks.mjs" <<'EOF'
const fs = require('fs')
const [file, script] = process.argv.slice(2)
let s = {}
try { s = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
s.hooks ??= {}
const mine = { type: 'command', command: 'node', args: [script], async: true, timeout: 10 }
const events = ['UserPromptSubmit', 'PreToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop', 'Notification', 'Stop', 'StopFailure', 'SessionEnd']
for (const ev of events) {
  const list = (s.hooks[ev] ??= [])
  if (list.some((m) => (m.hooks ?? []).some((h) => (h.args ?? []).includes(script)))) continue
  // SessionEnd waits (6 s at most): Claude Code may not wait for an async hook while it shuts down
  const entry = { hooks: [ev === 'SessionEnd' ? { ...mine, async: false, timeout: 6 } : mine] }
  if (ev === 'Notification') entry.matcher = 'permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input'
  list.push(entry)
}
fs.writeFileSync(file, JSON.stringify(s, null, 2))
EOF
echo "Kero Office hooks ready ($REF)"
