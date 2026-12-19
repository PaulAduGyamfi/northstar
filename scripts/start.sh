#!/bin/sh
set -eu

# The WSL launcher holds this lock until its services stop. No PID file to
# recover after a crash. A second start must not rebuild the active app.
if command -v flock >/dev/null 2>&1; then
  exec 9<.
  if ! flock -n 9; then
    echo 'Northstar is already starting or running from this folder.'
    exit 1
  fi
else
  export NORTHSTAR_AUTO_UPDATE=off
  echo 'Automatic updates need flock. Starting the local version.'
fi
node scripts/update-on-start.mjs "${NORTHSTAR_AUTO_UPDATE:-on}"

# Read the launch command from the installed revision, including after an update.
exec pnpm --silent run start:installed
