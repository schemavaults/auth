// Cloud Run function (Node.js 22, HTTP) receiving the auth server's daily
// log rollup pushes and storing them in a Bigtable table.
// Deployed by gcp-bigtable/deploy.sh; see ../README.md.
import { Bigtable } from "@google-cloud/bigtable";
import { SIGNATURE_HEADER, receiveRollupPush } from "../shared/rollup-receiver.mjs";
import { rollupRows } from "./bigtable-rows.mjs";

const INSERT_CHUNK = 1000;
let table;

function rollupsTable() {
  table ??= new Bigtable().instance(process.env.BIGTABLE_INSTANCE).table(process.env.BIGTABLE_TABLE ?? "log_rollups");
  return table;
}

export async function receiveLogRollup(req, res) {
  const result = await receiveRollupPush({
    method: req.method,
    // The Functions Framework keeps the unparsed body, which the signature covers.
    rawBody: req.rawBody ?? Buffer.alloc(0),
    signature: req.get(SIGNATURE_HEADER),
    secret: process.env.SYNC_SECRET,
    now_s: Date.now() / 1000,
    write: async (document) => {
      const rows = rollupRows(document);
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        await rollupsTable().insert(rows.slice(i, i + INSERT_CHUNK));
      }
      return document.rows.length;
    },
  });
  res.status(result.status).json(result.body);
}
