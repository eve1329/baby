# Encrypted Postgres Backups Design

## Goal

Harden the current Baby API PostgreSQL backup workflow without introducing
object storage yet. The production host will continue creating daily
PostgreSQL dumps, but retained backup artifacts will be encrypted, checksummed,
and easy to pull to the operator's Mac for a practical off-host copy.

## Context

The live production API runs at `https://gptch.cloud/baby0421/` on
`root@155.103.156.2`. PostgreSQL currently runs in the `baby0421-postgres`
container and is backed up by `/root/baby0421/deploy/backup-postgres.sh`.

The current cron entry is `/etc/cron.d/baby0421-postgres-backup`:

```cron
17 3 * * * root /root/baby0421/deploy/backup-postgres.sh >> /root/baby0421/backups/postgres/backup.log 2>&1
```

The current script writes plain PostgreSQL custom-format dumps to
`/root/baby0421/backups/postgres/` and deletes local dumps older than 14 days.
This is useful for quick recovery from bad data changes, but it does not
provide a practical off-host copy.

## Chosen Approach

Use a lightweight personal-project backup workflow:

1. The server runs `pg_dump` daily.
2. The dump is written as a root-only temporary file.
3. The temporary dump is encrypted on the server with OpenSSL AES-256-CBC and
   PBKDF2 using a root-only passphrase file.
4. The encrypted file gets a SHA-256 checksum file.
5. The plaintext temporary dump is removed after successful encryption.
6. The server keeps encrypted backup artifacts for 14 days.
7. A documented Mac command pulls encrypted backups and checksums with `rsync`.
8. Restore documentation covers checksum verification, decryption, archive
   inspection, and restore.

This keeps the daily workflow simple, avoids object-storage credentials for
now, and still creates a real off-host copy when the Mac pull command is run.

## Files And Secrets

Remote production files:

- `/root/baby0421/deploy/backup-postgres.sh` - updated backup script.
- `/root/baby0421/deploy/backup-encryption.pass` - root-only encryption
  passphrase file, mode `600`.
- `/root/baby0421/backups/postgres/` - encrypted backup artifacts and logs.
- `/etc/cron.d/baby0421-postgres-backup` - existing schedule.

Local documentation:

- `deploy/baby0421-gptch.md` - add encrypted-backup operation, Mac pull, and
  restore notes.

The passphrase must not be committed, printed into logs, or stored only on the
server. The operator should keep it in a password manager or another private
place, because losing both the server and the passphrase makes the encrypted
Mac copy unrecoverable.

## Backup Artifact Format

For a database named `baby`, the script will produce:

```text
/root/baby0421/backups/postgres/baby-YYYYMMDDTHHMMSSZ.dump.enc
/root/baby0421/backups/postgres/baby-YYYYMMDDTHHMMSSZ.dump.enc.sha256
```

The `.sha256` file verifies the encrypted artifact. Verification before
decryption should use:

```bash
sha256sum -c baby-YYYYMMDDTHHMMSSZ.dump.enc.sha256
```

The checksum file must contain the encrypted artifact basename, not the remote
absolute path, so the same file works after being pulled to the Mac:

```text
<sha256>  baby-YYYYMMDDTHHMMSSZ.dump.enc
```

The decrypted temporary file should be inspected before restore:

```bash
docker exec -i baby0421-postgres pg_restore --list < baby-YYYYMMDDTHHMMSSZ.dump
```

## Encryption

Use OpenSSL because it is already present on the production host and available
on macOS:

```bash
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
  -pass file:/root/baby0421/deploy/backup-encryption.pass \
  -in "$tmp_dump" \
  -out "$tmp_encrypted"
```

The script must fail closed: if dump, encryption, checksum generation, or file
permission setup fails, cron should return non-zero and write an error to
`backup.log`.

## Mac Pull Workflow

The documented Mac pull command will create a local directory and copy only the
encrypted artifacts:

```bash
mkdir -p "$HOME/Backups/baby0421/postgres"
rsync -avz --ignore-existing \
  'root@155.103.156.2:/root/baby0421/backups/postgres/*.dump.enc*' \
  "$HOME/Backups/baby0421/postgres/"
```

After pulling, verify the newest backup locally:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t *.dump.enc | head -n 1)"
shasum -a 256 -c "$LATEST.sha256"
```

On macOS, if `sha256sum` is not installed, the documentation should also show a
portable `shasum -a 256` verification fallback.

## Restore Workflow

A restore starts from an encrypted artifact copied to a safe working directory:

1. Verify the encrypted file checksum.
2. Decrypt with the same passphrase.
3. Inspect the decrypted PostgreSQL custom archive with `pg_restore --list`.
4. Restore only after explicitly confirming the target environment.

Example decryption command:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass file:/path/to/backup-encryption.pass \
  -in baby-YYYYMMDDTHHMMSSZ.dump.enc \
  -out baby-YYYYMMDDTHHMMSSZ.dump
```

The production restore command should continue to use the existing guarded
restore helper style and must require explicit confirmation before overwriting
the production database.

## Retention

Keep server-side encrypted artifacts for 14 days:

- Delete `baby-*.dump.enc` older than 14 days.
- Delete matching `baby-*.dump.enc.sha256` older than 14 days.
- Remove plaintext temporary dumps immediately after encryption succeeds.
- Existing older plaintext `.dump` files may be left to age out or removed
  after the first encrypted backup is verified.

The Mac copy is intentionally not pruned by the server. Local Mac retention can
be handled manually for now.

## Verification

Implementation is complete only after these checks pass:

- Remote script syntax check with `bash -n`.
- Manual remote backup run creates `.dump.enc` and `.dump.enc.sha256`.
- Remote checksum verification passes.
- Decryption into a temporary file succeeds.
- `pg_restore --list` can read the decrypted dump.
- The documented Mac `rsync` pull command copies the encrypted artifact and
  checksum to the Mac.
- Local checksum verification passes on the pulled files.
- `deploy/baby0421-gptch.md` documents backup, pull, and restore steps.
- No real passphrase or production secret is printed or committed.

## Non-Goals

- No Cloudflare R2, S3, OSS, or COS configuration in this iteration.
- No automated Mac scheduling in this iteration.
- No production database restore during rollout.
- No alerting or monitoring changes in this iteration.
