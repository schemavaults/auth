# Log rollup sinks

Receivers for the auth server's daily push of anonymized log counts
(`log_rollup_sync_url`, see `auth-server/src/lib/log-rollups/`). Each one
checks the push's signature, checks the document, and stores it:

| Receiver | Runs on | Stores in | Rough monthly cost at SchemaVaults' size |
| --- | --- | --- | --- |
| `aws-dynamodb/` | AWS Lambda (function URL) | DynamoDB, on-demand | Under US$1. Writes are US$0.625 per million in us-east-1, storage is free up to 25 GB, Lambda is free up to 1 million requests. |
| `gcp-bigtable/` | Cloud Run function | Bigtable | About US$475. A Bigtable instance needs at least one node, billed every hour it exists (US$0.65 an hour in us-central1). Storage and the function are pennies. |

Prices are Google's and AWS's published rates as of December 2026; check
them before deploying. Bigtable is built for very large, very busy tables;
for a few thousand small rows a day, its one-node minimum is almost all of
the bill. If the Google side is for analysis, BigQuery stores the same
data for a few cents a month (not built here).

The auth server pushes to one URL (`log_rollup_sync_url`). Deploy one
receiver, or both and point the setting at the one you use.

## What a push looks like

`POST` with a JSON body:

```json
{
  "schema": "schemavaults.log-rollup.v1",
  "source": "auth-server",
  "deployment": "auth.schemavaults.com",
  "log": "audit_events",
  "day": "2026-12-14",
  "min_group_size": 5,
  "rows_read": 23,
  "rows": [
    { "dimensions": { "event_type": "user.signed_in", "browser": "chrome" }, "events": 15, "people": 9 },
    { "dimensions": { "event_type": "*", "browser": "*" }, "events": 8, "people": null }
  ],
  "rolled_up_at": 1765760000000
}
```

Headers: `X-SchemaVaults-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`
keyed with the shared secret, and `Idempotency-Key: auth-server:<log>:<day>`.
The receivers refuse a bad signature or one more than 5 minutes off (401),
anything that is not such a document (400), and answer 500 when the store
write fails, so the auth server pushes that day again on its next run.
Re-pushing a day overwrites the same rows (the row key is a hash of the
row's dimensions), so a retry never double counts.

## The shared secret

Generate it once (`openssl rand -hex 32`), set it as the auth server's
`PRIVATE_LOG_ROLLUP_SYNC_SECRET`, and give the receiver the same value.

## AWS: DynamoDB

Needs the AWS CLI and the [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), signed in to the account.

```bash
cd log-rollup-sinks/aws-dynamodb
sam deploy --guided   # stack: schemavaults-log-rollups, region: ca-central-1, SyncSecret: the shared secret
```

It creates the `schemavaults-log-rollups` table (on-demand, deletion
protected, kept if the stack is deleted), the function with write access to
that table only, and a 30-day log group. Set the auth server's
`log_rollup_sync_url` to the `FunctionUrl` output.

Items: `pk = "<deployment>#<log>"`, `sk = "<day>#<row hash>"` for each
row and `"<day>#_day"` for the day's summary. A month of one log:

```bash
aws dynamodb query --table-name schemavaults-log-rollups \
  --key-condition-expression 'pk = :p AND sk BETWEEN :a AND :b' \
  --expression-attribute-values '{":p":{"S":"auth.schemavaults.com#audit_events"},":a":{"S":"2026-12-01"},":b":{"S":"2026-12-31~"}}'
```

## Google Cloud: Bigtable

Needs the gcloud CLI, signed in, and a project with billing.

```bash
cd log-rollup-sinks/gcp-bigtable
GCP_PROJECT=my-project ./setup.sh    # instance (1 node), table, service account, secret
GCP_PROJECT=my-project ./deploy.sh   # prints the function's URL
```

Both default to `northamerica-northeast1` (Montréal); set `REGION` to
change it. Set the auth server's `log_rollup_sync_url` to the printed URL.

Rows: `"<deployment>#<log>#<day>#<row hash>"` and `"<deployment>#<log>#<day>#_day"`,
one column family `r` (dimensions as JSON, events, people; empty people
means hidden). A month of one log:

```bash
cbt -project my-project -instance schemavaults-logs read log_rollups \
  start='auth.schemavaults.com#audit_events#2026-12-01' end='auth.schemavaults.com#audit_events#2026-12-32'
```

To stop paying for Bigtable, delete the instance
(`gcloud bigtable instances delete schemavaults-logs`); that deletes the
data too.

## Tests

```bash
cd log-rollup-sinks && bun test
```

The tests cover the signature check, the document checks and the item and
row mapping, with no cloud SDK installed. This folder is not a workspace
package, so the repo's `bun run test` does not run them.
