// AWS Lambda (Node.js 22, function URL) receiving the auth server's daily
// log rollup pushes and storing them in a DynamoDB table (on-demand).
// Deployed by aws-dynamodb/template.yaml; see ../README.md.
import { BatchWriteItemCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { SIGNATURE_HEADER, receiveRollupPush } from "../shared/rollup-receiver.mjs";
import { rollupItems, writeItems } from "./dynamodb-items.mjs";

const client = new DynamoDBClient({});

export async function handler(event) {
  const table = process.env.TABLE_NAME;
  const rawBody = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64") : Buffer.from(event.body ?? "", "utf8");
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const result = await receiveRollupPush({
    method: event.requestContext?.http?.method,
    rawBody,
    signature: headers[SIGNATURE_HEADER],
    secret: process.env.SYNC_SECRET,
    now_s: Date.now() / 1000,
    write: async (document) => {
      const items = rollupItems(document, Date.now());
      await writeItems(table, items, (RequestItems) => client.send(new BatchWriteItemCommand({ RequestItems })));
      return document.rows.length;
    },
  });
  return {
    statusCode: result.status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(result.body),
  };
}
