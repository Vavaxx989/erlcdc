# Vavax Relay

Vavax Relay is an invite-only, Slack-style discussion network for `@vavax.fr`. The first web release includes channels, live messages, replies, reactions, and admin-created invitations. The Windows desktop client can follow once the web app is in use.

## Stack

- React + TypeScript web client.
- Express + Socket.IO API with PostgreSQL-backed sessions.
- PostgreSQL for users, invitations, channels, messages, and reactions.
- Argon2id for app-specific password hashes.
- Docker Compose deployment; the app listens only on `127.0.0.1:3000` on the host.
- Mox remains responsible for public HTTPS/mail ports. Configure Mox to proxy `relay.vavax.fr` to `http://127.0.0.1:3000`.

Mox SMTP is not wired in this first cut. Admins create one-time invite links in the UI and share each link privately with the intended employee. Links are limited to three days and only accept the invited `@vavax.fr` address.

## Server configuration

Copy the application files into the repo without replacing `.env`. Add the following values to the existing `/home/ubuntu/erlcdc/.env` and set real random values for the three secrets:

```dotenv
APP_BASE_URL=https://relay.vavax.fr
GHCR_IMAGE=ghcr.io/vavaxx989/erlcdc:latest
SESSION_SECRET=replace_with_random_64_hex_characters
BOOTSTRAP_TOKEN=replace_with_random_64_hex_characters
POSTGRES_DB=vavax_relay
POSTGRES_USER=relay
POSTGRES_PASSWORD=replace_with_random_hex_password
```

Generate values on the server without showing them in logs:

```bash
openssl rand -hex 32
```

Use separate output for `SESSION_SECRET`, `BOOTSTRAP_TOKEN`, and `POSTGRES_PASSWORD`; keep `.env` mode `600`. The password should be random hex so it is safe inside the Compose connection string.

Create an A record for `relay.vavax.fr` pointing to the VPS address. In Mox, configure the domain's `WebHandlers` to reverse-proxy the host `relay.vavax.fr` to `http://127.0.0.1:3000`. Mox can issue/serve HTTPS for configured domains. Consult the Mox-generated web handler example for the installed version before changing its live configuration. Do not change Mox's existing listeners.

## First admin setup

After DNS and Mox HTTPS proxying are ready:

```bash
cd /home/ubuntu/erlcdc
docker compose build web
docker compose up -d
docker compose logs -f web
```

Open `https://relay.vavax.fr`. While there are no users, the page shows first-admin setup. Enter the `BOOTSTRAP_TOKEN` from `.env`, your `@vavax.fr` email, display name, and a separate app password of at least 12 characters. The first user becomes admin and the `general` channel is created. Remove `BOOTSTRAP_TOKEN` from `.env` after the admin is created and restart the app.

The app does not read or verify mailbox passwords. Users create passwords for Vavax Relay. Until SMTP is configured, password recovery is not available; the initial MVP provides password change only as a future UI task. Keep the bootstrap token safe and ensure only admins can create invite links.

## Inviting colleagues

Sign in as the first admin, select **Invite teammate**, enter the employee's exact `@vavax.fr` address, and create the invite. Share the generated URL privately with that employee. The token is one-use and expires after three days.

## Local checks and CI

The Docker build type-checks the server and web client. Pull requests also run the `CI / build` job. Create and commit `package-lock.json` before the first build:

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app" -w /app node:24-bookworm-slim npm install --package-lock-only
```

## Backups

PostgreSQL data lives in the named `relay_postgres` Docker volume. Back up the database separately from the source repo, and keep `.env` in an encrypted password manager. A database dump can be made with:

```bash
cd /home/ubuntu/erlcdc
docker compose exec -T db pg_dump -U relay vavax_relay > "/tmp/vavax-relay-$(date +%F).sql"
```

Copy the dump off the VPS and test a restore into a separate database.

## Next product work

Before broad use, add email delivery/reset flows through Mox SMTP, channel membership/permissions, direct messages, search, message edit/delete, admin audit history, and tested scheduled database backups. Plan the Tauri Windows wrapper after the web workflow is stable.
