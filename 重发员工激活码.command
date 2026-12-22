#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
umask 077
node hub/reissue.mjs
result=$?
read -r '?按回车退出。'
exit "$result"
