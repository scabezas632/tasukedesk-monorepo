#!/bin/sh
# Tests of scripts/restore.sh with a `docker` of its own that writes down what it is asked and answers as each case says,
# run by CI and by hand. What matters is the order (ADR-0191 §8): whoever was erased after the backup comes back with it,
# so they are erased again before the service is opened, and the list of them outlives the database that is replaced.
# Nothing is started: no Docker is needed.
#
#   sh deploy/compose/ci/restore.test.sh          # KEEP=1 keeps the temporary folder to inspect it
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/tasuke-restore.XXXXXX")
[ -n "${KEEP:-}" ] || trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM HUP

failures=0
fail() {
  printf 'FAIL  %s: %s\n' "$case_name" "$1"
  failures=$((failures + 1))
}

# The fake `docker`: one line per call in $work/calls, in the words the checks below look for. A file $work/fails-<step>
# makes that step end with the status it holds, and with $work/nobody-erased the database has no register to dump.
mkdir -p "$work/bin"
cat > "$work/bin/docker" <<'FAKE'
#!/bin/sh
step() {
  echo "$1${2:+ $2}" >> "$WORK/calls"
  [ ! -f "$WORK/fails-$1" ] || exit "$(cat "$WORK/fails-$1")"
}
case "$*" in
  "compose up -d --wait mongo") step start-mongo ;;
  "compose up -d --wait") step open ;;
  "compose stop api panel") step stop ;;
  *'printf %s "$TASUKE_DATABASE"'*) printf tasuke ;;
  *"mongodump --quiet --db tasuke --collection erasure_register --archive --gzip") step keep-register; [ -f "$WORK/nobody-erased" ] || echo "register $(wc -l < "$WORK/calls")" | gzip ;;
  *"mongorestore --quiet --drop --stopOnError --archive --gzip") step replace "$(gzip -dc)" ;;
  *"mongorestore --quiet --nsInclude tasuke.erasure_register --archive --gzip") step put-back "$(gzip -dc)" ;;
  "compose run --rm -T api migrate") step migrate ;;
  "compose run --rm -T api privacy reapply") step reapply ;;
  *) step unexpected "$*" ;;
esac
FAKE
chmod +x "$work/bin/docker"

new_kit() {
  dir="$work/$1"
  mkdir -p "$dir/backup"
  cp -R "$kit/scripts" "$dir/scripts"
  for name in tasuke tasuke_directory; do echo "$name" | gzip > "$dir/backup/$name.archive.gz"; done
  {
    echo "tasuke-backup 1"
    echo "database tasuke"
    for file in tasuke.archive.gz tasuke_directory.archive.gz; do
      echo "archive $(sha256sum "$dir/backup/$file" | cut -d ' ' -f 1) $(wc -c < "$dir/backup/$file" | tr -d ' ') $file"
    done
  } > "$dir/backup/MANIFEST"
}

run_restore() {
  : > "$work/calls"
  status=0
  (cd "$dir" && WORK="$work" PATH="$work/bin:$PATH" sh scripts/restore.sh backup > "$work/out.txt" 2>&1) || status=$?
}
begin_case() {
  case_name=$1
  case_failures=$failures
  rm -f "$work"/fails-* "$work/nobody-erased"
}
end_case() {
  if [ "$failures" -eq "$case_failures" ]; then printf 'ok    %s\n' "$case_name"; else sed 's/^/      /' "$work/calls" "$work/out.txt"; fi
}
expect_status() { [ "$status" -eq "$1" ] || fail "exit status $status, expected $1"; }
expect_calls() {
  printf '%s\n' "$@" > "$work/expected"
  cmp -s "$work/expected" "$work/calls" || fail "other calls than: $(tr '\n' ',' < "$work/expected")"
}
expect_said() { grep -qF -- "$1" "$work/out.txt" || fail "it does not say: $1"; }
kept_registers() { find "$dir/backups" -name '*.archive.gz' 2>/dev/null | wc -l | tr -d ' '; }
expect_kept() { [ "$(kept_registers)" -eq "$1" ] || fail "$(kept_registers) registers kept, expected $1"; }

begin_case "erases again before the service is opened"
new_kit whole
run_restore
expect_status 0
expect_calls start-mongo stop keep-register "replace tasuke" "replace tasuke_directory" "put-back register 3" migrate reapply open
expect_kept 0
end_case

begin_case "nobody was ever erased"
new_kit nobody
: > "$work/nobody-erased"
run_restore
expect_status 0
expect_calls start-mongo stop keep-register "replace tasuke" "replace tasuke_directory" migrate reapply open
expect_kept 0
end_case

begin_case "somebody could not be erased again: the service stays closed"
new_kit incomplete
echo 1 > "$work/fails-reapply"
run_restore
expect_status 1
expect_calls start-mongo stop keep-register "replace tasuke" "replace tasuke_directory" "put-back register 3" migrate reapply
expect_said "the API and the panel stay stopped"
expect_said "docker compose run --rm api privacy reapply"
expect_said "rm -rf backups/erasure-register"
expect_kept 1
end_case

begin_case "the next try puts back what the first one kept"
rm -f "$work/fails-reapply"
sleep 1 # the name of what is kept is the time
run_restore
expect_status 0
expect_calls start-mongo stop keep-register "replace tasuke" "replace tasuke_directory" "put-back register 3" "put-back register 3" migrate reapply open
expect_kept 0
end_case

begin_case "an image from before the erasures says so"
new_kit older
echo 127 > "$work/fails-reapply"
run_restore
expect_status 1
expect_said "has no \`privacy\` role"
expect_said "docker compose up -d --wait"
expect_kept 1
end_case

begin_case "a restore that fails keeps the register"
new_kit broken
echo 1 > "$work/fails-replace"
run_restore
expect_status 1
expect_calls start-mongo stop keep-register "replace tasuke"
expect_kept 1
end_case

begin_case "migrations that fail stop it before erasing"
new_kit migrations
echo 1 > "$work/fails-migrate"
run_restore
expect_status 1
expect_calls start-mongo stop keep-register "replace tasuke" "replace tasuke_directory" "put-back register 3" migrate
expect_kept 1
end_case

begin_case "nothing is replaced when the register cannot be kept"
new_kit unread
echo 1 > "$work/fails-keep-register"
run_restore
expect_status 1
expect_calls start-mongo stop keep-register
expect_said "nothing was replaced"
expect_kept 0
end_case

[ "$failures" -eq 0 ] || exit 1
