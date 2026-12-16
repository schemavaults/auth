# Single-VM Deployment (docker compose + nginx)

Host an instance of the SchemaVaults auth-server on a single VM with
`docker compose`: nginx serves the static assets and reverse-proxies to the
auth-server, which connects directly to the bundled Postgres (no WebSocket
proxy) and Redis.

## Docker image targets

`auth-server/Dockerfile` provides these runtime targets:

| Target       | Contents                                                                   | Use case                                     |
| ------------ | -------------------------------------------------------------------------- | -------------------------------------------- |
| `staging`    | Standalone Next.js server + `.next/static/` + `public/`                     | Self-contained image, no reverse proxy needed |
| `production` | Standalone Next.js server + `public/` only (**no** `.next/static/`)         | Slim image behind the nginx static tier       |
| `nginx`      | nginx + `.next/static/` + `public/` + templated site config                 | Static tier / reverse proxy for `production`  |
| `test`       | Like `staging`, with `/api/test` routes retained                            | E2E test suite                                |

The `production` image intentionally 404s `/_next/static/` requests -- nginx
serves those from its own copy. `public/` stays in the server image because
the server reads `public/branding-defaults/` with the `fs` module (default
branding assets) and the `/_next/image` optimizer resolves public assets
(e.g. `/icon.png`) from the local `public/` directory.

## Quick start

```bash
cd deploy
cp .env.example .env
# Fill in .env (database credentials, salts, MFA keys, URL). docker compose
# reads it both for ${...} interpolation (the Postgres service's credentials)
# and as the auth-server container's env_file.

docker compose up --build -d

# First start only: apply the database migrations (see below), then restart
# the auth-server so it starts against the migrated schema:
docker compose restart schemavaults-auth
```

The stack exposes plain HTTP on port 80 (override with `NGINX_HTTP_PORT`).
Terminate TLS either in an external proxy/load balancer, or in the nginx
container itself (publish 443, mount certificates, and adapt the site config
template -- see the TLS notes in
`nginx/templates/auth-server.conf.template` and the commented block in
`docker-compose.yml`).

The nginx container sits behind the `nginx` compose profile, activated by
`COMPOSE_PROFILES=nginx` in `.env` (the `.env.example` default) -- so the
full stack starts with a plain `docker compose up`. Set `COMPOSE_PROFILES=`
(empty) to run only postgres/redis/auth-server, e.g. behind a host-level
nginx (next section).

## Scheduled jobs

The auth server exposes four endpoints meant to run on a schedule. On Vercel
they are declared as crons in `auth-server/vercel.json`; this stack has no
scheduler, so run them from the host's crontab. Each endpoint's `GET` (what
the crontab lines below send) only accepts the deployment's cron secret: set
`CRON_SECRET` in `.env` (`openssl rand -hex 32`) and restart the auth server
(`docker compose up -d schemavaults-auth`). Administrators run a job by hand
with `POST` and their session instead; `POST` refuses the cron secret.

| Endpoint | Schedule (UTC) | What it does |
| --- | --- | --- |
| `/api/admin/client-errors/purge-expired` | daily, 03:17 | Deletes client error reports older than the `client_error_reports_retention_days` server setting (default 30) |
| `/api/admin/logs/roll-up` | daily, 03:31 | Keeps anonymized daily counts of the audit log, server errors, e-mail log and client errors (no names, addresses or IPs; groups smaller than `log_rollup_min_group_size` are merged), and pushes them to `log_rollup_sync_url` when set |
| `/api/admin/logs/purge-expired` | daily, 03:51 | Deletes audit log events, captured server errors and e-mail log entries older than the `audit_events_retention_days`, `server_errors_retention_days` and `user_email_log_retention_days` server settings (default 180 each) |
| `/api/admin/organizations/enforce-mfa-requirements` | daily, 04:43 | Removes members of organizations that require MFA whose grace period ended without MFA (the daily report lists them), and sends the `organization-mfa-required` emails still owed |
| `/api/admin/account-deletions/process-due` | daily, 05:29 | Deletes the accounts whose self-service deletion grace period ended (skipping disabled and blocked ones, which stay pending), and retries the `account-deletion-scheduled` emails the mail server has not accepted yet |
| `/api/admin/send-daily-report` | daily, 21:00 | E-mails the 24-hour activity report to the administrator mailing list |

```cron
# crontab -e (replace the URL with SCHEMAVAULTS_AUTH_SERVER_URL; keep the secret out of shared files)
17 3 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/client-errors/purge-expired > /dev/null
31 3 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/logs/roll-up > /dev/null
51 3 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/logs/purge-expired > /dev/null
43 4 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/organizations/enforce-mfa-requirements > /dev/null
29 5 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/account-deletions/process-due > /dev/null
0 21 * * * curl -fsS -H "Authorization: Bearer $(cat /etc/schemavaults-auth/cron-secret)" https://auth.example.com/api/admin/send-daily-report > /dev/null
```

Without the purge job, expired client error reports are still deleted while
reports keep arriving or the `/admin/client-errors` dashboard is open (at most
once an hour); the job guarantees the retention period when neither happens.
Without the log retention job, audit log events, server errors and e-mail log
entries are never deleted automatically: nothing else applies their retention
periods. Without the MFA enforcement job, a member whose grace period ended still loses
the use of their membership at once, but the membership itself is only removed
(and failed requirement emails only retried) when the job runs.
Without the account deletion job, accounts whose owners scheduled their
deletion are never deleted: their requests stay pending (and can still be
cancelled) until the job runs.

## Database

The stack includes a `postgres-db` service, initialized on first start from
the `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DATABASE` values in
`deploy/.env` and persisted in the `postgres-data` volume. The auth-server
connects to it directly over TCP: the stack sets
`SCHEMAVAULTS_DBH_ADAPTER=postgres`, which selects `@schemavaults/dbh`'s
`SchemaVaultsPostgresAdapter` (a plain `pg` Pool) instead of the default
`postgres-neon-proxy` adapter (`SchemaVaultsPostgresNeonProxyAdapter`, which
dials a Neon-compatible WebSocket proxy at `wss://${POSTGRES_HOST}/v2` in the
production app environment).

To use an external Neon-compatible serverless Postgres instead of the bundled
database, set `SCHEMAVAULTS_DBH_ADAPTER=postgres-neon-proxy` in `deploy/.env`,
point the `POSTGRES_*` values at the hosted endpoint, and remove the
`postgres-db` service (and the auth-server's `depends_on` entry for it) from
the compose file.

### Migrations

Migrations are applied with the standard `dbh migrate` CLI. Since
`@schemavaults/dbh` 0.12.0 it selects its adapter from the
`SCHEMAVAULTS_DBH_ADAPTER` environment variable (or an explicit
`--adapter postgres` flag), so the `SCHEMAVAULTS_DBH_ADAPTER=postgres` value
in `deploy/.env` makes it connect over direct TCP just like the server. The
compose file publishes Postgres on `127.0.0.1:5432` (loopback only) for
exactly this purpose.

From a checkout of this repository on the VM:

```bash
bun install
cd auth-server
bun run build:migrations
POSTGRES_HOST=127.0.0.1 npx @schemavaults/dbh migrate ./dist/migrations \
  --environment production --env-file ../deploy/.env
```

(`POSTGRES_HOST` is overridden because `deploy/.env` points at the compose
network hostname `postgres-db`, which does not resolve on the VM itself;
`--env-file` values never overwrite variables already set in the shell.)

Re-run after every upgrade that ships new migrations.

## Host-level nginx instead of the nginx container

To use an nginx installed on the VM itself (e.g. managed by certbot) instead
of the `nginx` service:

1. Set `COMPOSE_PROFILES=` (empty) in `deploy/.env` so the nginx container
   stays out of the stack. The auth-server is published on `127.0.0.1:3000`
   (configurable via `AUTH_SERVER_PUBLISH_ADDRESS`), which is exactly the
   generator script's default `--upstream`.
2. Extract the static assets from the built `nginx` target image (explicitly
   naming the service activates its profile, so this works with
   `COMPOSE_PROFILES=` unset or empty):

   ```bash
   docker compose build nginx
   docker create --name auth-static schemavaults/auth-server-nginx:local
   docker cp auth-static:/usr/share/nginx/html/. /var/www/schemavaults-auth/
   docker rm auth-static
   ```

   Re-extract after every image rebuild -- the `/_next/static/` contents are
   content-hashed per build.

3. Generate the site config:

   ```bash
   ./nginx/generate-nginx-site-config.sh \
     --server-name auth.example.com \
     --upstream 127.0.0.1:3000 \
     --static-root /var/www/schemavaults-auth \
     --output /etc/nginx/sites-available/schemavaults-auth.conf
   ln -s /etc/nginx/sites-available/schemavaults-auth.conf /etc/nginx/sites-enabled/
   nginx -t && systemctl reload nginx
   ```

## Self-contained alternative (no nginx)

Build the `staging` target instead of `production` + `nginx`: it includes
`.next/static/` and `public/`, so the Node server serves everything itself.
