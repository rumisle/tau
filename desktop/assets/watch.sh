#!/bin/bash
# Watches the app that starts it, while something new runs in it: `watch.sh <file>`. It asks, and the app answers from the
# thread that runs all its code. An app that gives no answer hangs. What it was starting goes into <file>, and it is ended
# and started again. (bash 3.2, as on a Mac.)
# `watch.sh <file> <misses>` is for a server: so many answers may stay out, and whoever runs it starts it again.
app=$PPID
exe=$(ps -ww -o comm= -p "$app") || exit 0
[ -e "/proc/$app/exe" ] && exe=$(readlink "/proc/$app/exe")
about='[]' missed=0

echo '?'
while :; do
  from=$SECONDS
  if IFS= read -r -t 2 line; then
    # The app says what it starts as it starts it, and that is no answer.
    case $line in '['*) about=$line; continue ;; esac
    missed=0
    sleep 2
  else
    kill -0 "$app" 2>/dev/null || exit 0
    # No time passed: the app needs no watching any more.
    [ $((SECONDS - from)) -lt 1 ] && exit 0
    missed=$((missed + 1))
    # A computer that wakes up misses one.
    [ "$missed" -ge "${2:-4}" ] && break
  fi
  echo '?'
done

trap '' HUP TERM PIPE
printf '%s' "$about" >"$1.new" && mv "$1.new" "$1"
[ -z "$2" ] && [ -r "/proc/$app/environ" ] && env=$(mktemp) && cat "/proc/$app/environ" >"$env"
kill -9 "$app"
[ -n "$2" ] && exit 0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  kill -0 "$app" 2>/dev/null || break
  sleep 0.3
done
case $exe in
*.app/Contents/MacOS/*) open "${exe%/Contents/MacOS/*}" ;;
*)
  printf '%s\0' "$exe" >>"$env"
  xargs -0 -a "$env" setsid -f env -i >/dev/null 2>&1
  rm -f "$env"
  ;;
esac
