#!/bin/bash
set -euo pipefail
umask 077
key=/run/secrets/backup_key
test -s "$key" && [ "$(head -1 "$key" | wc -c)" -ge 32 ] || { echo "Provide a high entropy backup passphrase" >&2; exit 1; }
[[ $BACKUP_INTERVAL =~ ^[0-9]+$ && $KEEP_DAYS =~ ^[0-9]+$ ]] && (( BACKUP_INTERVAL >= 60 && KEEP_DAYS >= 1 )) || exit 1
export GNUPGHOME
GNUPGHOME=$(mktemp -d)
gpg_opts=(--batch --pinentry-mode loopback --passphrase-file "$key" --no-symkey-cache)
snapshot() {
    local final="/backups/aqms-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
    local partial
    partial=$(mktemp /backups/.partial.XXXXXXXX)
    if ! pg_dump -Fc --no-owner --no-acl | gpg "${gpg_opts[@]}" --cipher-algo AES256 --symmetric --output - > "$partial"; then
        rm -f -- "$partial"
        return 1
    fi
    mv -n "$partial" "$final"
    echo "Snapshot complete: $final"
    find /backups -maxdepth 1 -type f -name 'aqms-????????T??????Z.dump.gpg' -mtime "+$KEEP_DAYS" -delete
}
case "${1:-schedule}" in
    schedule) while true; do snapshot; sleep "$BACKUP_INTERVAL"; done ;;
    once) snapshot ;;
    restore-test)
        [[ "$2" =~ ^aqms-[0-9]{8}T[0-9]{6}Z.dump.gpg$ ]] || exit 1
        target="restore_check_$(date -u +%Y%m%d%H%M%S)_$RANDOM"
        createdb "$target"
        trap 'dropdb "$target"' EXIT
        # Authenticate the entire encrypted archive before starting a restore.
        gpg "${gpg_opts[@]}" --decrypt "/backups/$2" > "$GNUPGHOME/check.dump"
        pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$target" "$GNUPGHOME/check.dump"
        psql -X -At -d "$target" -c "SELECT version_num,(SELECT count(*) FROM cities),(SELECT count(*) FROM aqi_readings) FROM alembic_version"
        ;;
    *) exit 2 ;;
esac
