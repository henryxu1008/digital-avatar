#!/bin/sh
# Use libpq's PGHOST, PGPORT, PGUSER and a protected password file.
# Only restore trusted archives. Keep interrupted directories and databases
# for inspection. Never replace them, even if an earlier operation failed.
set -eu
umask 077
export LC_ALL=C

fail() { printf '%s\n' "$1" >&2; exit 1; }
usage='Usage: sh deploy/teaching-archive.sh backup DB NEW_DIR | restore NEW_DB DIR'
[ "$#" -eq 3 ] || fail "$usage"
db=$2
dir=$3
# Avoid libpq connection strings, option flags and truncated identifiers.
case "$db" in
  ''|[!a-zA-Z_]*|*[!a-zA-Z0-9_-]*|postgres|template0|template1) fail 'Expected an application database name' ;;
esac
[ "${#db}" -le 63 ] || fail 'Database name too long'
case "$dir" in
  ''|-*|.|..|*/.|*/..|*/|../*|*/../*|*://*) fail 'Expected a dedicated local archive directory' ;;
  /*) ;;
  *) dir=./$dir ;;
esac
dump=$dir/teaching.dump
manifest=$dir/SHA256SUMS

case "$1" in
  backup)
    mkdir "$dir" || fail 'Backup requires a new directory'
    pg_dump -Fc -d "$db" -f "$dump"
    pg_restore -Fc --list "$dump" >/dev/null
    (cd "$dir" && sha256sum teaching.dump) > "$manifest"
    ;;
  restore)
    [ -d "$dir" ] && [ ! -L "$dir" ] || fail 'Invalid archive directory'
    for file in "$dump" "$manifest"; do
      [ -f "$file" ] && [ ! -L "$file" ] && [ -s "$file" ] || fail 'Incomplete archive'
    done
    # Compare the entire manifest against one fixed filename before createdb.
    expected=$(cd "$dir" && sha256sum teaching.dump)
    printf '%s\n' "$expected" | cmp -s - "$manifest" || fail 'Archive checksum mismatch'
    pg_restore -Fc --list "$dump" >/dev/null
    createdb -T template0 "$db" || fail 'Restore requires a new database'
    pg_restore -Fc --single-transaction --exit-on-error -d "$db" "$dump"
    ;;
  *) fail "$usage" ;;
esac
