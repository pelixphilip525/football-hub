import { Pool, neonConfig, type QueryResultRow } from "@neondatabase/serverless";
import type postgres from "postgres";

let websocketReady = false;

function ensureWebsocket() {
  if (websocketReady) return;
  if (typeof WebSocket === "undefined") throw new Error("websocket_unavailable");
  neonConfig.webSocketConstructor = WebSocket;
  websocketReady = true;
}

function statement(strings: TemplateStringsArray, values: unknown[]) {
  let text = "";
  strings.forEach((part, index) => {
    text += part;
    if (index < values.length) text += `$${index + 1}`;
  });
  return text;
}

function createSql(
  run: (text: string, values: unknown[]) => Promise<QueryResultRow[]>,
): postgres.Sql {
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => run(statement(strings, values), values)) as postgres.Sql;
  return sql;
}

/**
 * postgres.js-shaped client over Neon's WebSocket pool.
 * Direct TCP 5432 is not required.
 */
export function openNeonWebsocketSql(connectionString: string): postgres.Sql {
  ensureWebsocket();
  const pool = new Pool({ connectionString, max: 2 });
  const sql = createSql(async (text, values) => (await pool.query(text, values)).rows);
  sql.begin = (async (callback: (tx: postgres.Sql) => Promise<unknown>) => {
    const client = await pool.connect();
    const tx = createSql(async (text, values) => (await client.query(text, values)).rows);
    let depth = 0;
    const beginNested = async (nested: (inner: postgres.Sql) => Promise<unknown>) => {
      depth += 1;
      const name = `sync_sp_${depth}`;
      await client.query(`savepoint ${name}`);
      try {
        const result = await nested(tx);
        await client.query(`release savepoint ${name}`);
        depth -= 1;
        return result;
      } catch (error) {
        await client.query(`rollback to savepoint ${name}`).catch(() => undefined);
        depth -= 1;
        throw error;
      }
    };
    tx.begin = beginNested as unknown as postgres.Sql["begin"];
    try {
      await client.query("begin");
      const result = await callback(tx);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }) as unknown as postgres.Sql["begin"];
  sql.end = (async () => {
    await pool.end();
  }) as postgres.Sql["end"];
  return sql;
}
