#!/bin/bash
# Copy the desk's API (server/) to the Mac mini and restart it.
#
# After the move off Atlas the bets database lives on the NAS, which Vercel
# cannot reach, so the deployed site forwards /api/* to this server on the mini
# through the tunnel. A push to main therefore no longer updates the API: run
# this after any change under server/.
#
#   scripts/deploy-api-to-mini.sh            copy, then restart the job
#   scripts/deploy-api-to-mini.sh --no-restart
#
# It copies what is committed (git HEAD), never the working tree, and never
# touches the settings file kept beside the copy on the mini.
set -euo pipefail
MINI="${MINI:-wageringco@100.117.170.27}"
DEST="desk-api"
cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain -- server package.json)" ]; then
  echo "uncommitted changes under server/ — commit first; this deploys HEAD" >&2; exit 1
fi
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
git archive HEAD server package.json | tar -x -C "$TMP"
git rev-parse HEAD > "$TMP/DEPLOYED_COMMIT"
# The server needs only the mongodb package, which the dashboard's copy on the mini already has.
ssh "$MINI" "mkdir -p ~/$DEST/logs && [ -e ~/$DEST/node_modules ] || ln -s ~/wagering-co/swiftbet/node_modules ~/$DEST/node_modules"
rsync -rc --delete --exclude .env --exclude node_modules --exclude logs "$TMP"/ "$MINI:$DEST/"
echo "deployed $(cut -c1-7 "$TMP/DEPLOYED_COMMIT") to $MINI:~/$DEST"
if [ "${1:-}" != "--no-restart" ]; then
  ssh "$MINI" 'python3 ~/scripts/runner.py ls | grep -q "^desk-api " && python3 ~/scripts/runner.py restart desk-api || echo "job desk-api is not registered with the runner — not restarted"'
fi
