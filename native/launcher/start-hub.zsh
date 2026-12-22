#!/bin/zsh
# Finder does not source the user's interactive shell environment.
set -eu
if [[ -z "${HUB_DATABASE_URL:-}" ]]; then
  command -v docker >/dev/null || exit 40
  dockerReady() { docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; }
  if ! dockerReady; then
    # Use the selected local provider only. Never switch contexts or create a new VM.
    context=$(docker context show 2>/dev/null) || exit 41
    case "$context" in
      colima)
        command -v colima >/dev/null && [[ -f "$HOME/.colima/default/colima.yaml" ]] || exit 41
        colima start </dev/null || exit 41
        ;;
      desktop-linux|default)
        [[ -d /Applications/Docker.app ]] || exit 41
        /usr/bin/open -gja Docker || exit 41
        ;;
      *) exit 41 ;;
    esac
    for ((i=0;i<90;i++)); do
      dockerReady && break
      sleep 1
    done
    dockerReady || exit 41
  fi
  docker compose version >/dev/null || exit 42
fi
exec node ./hub/launch.mjs --no-open
