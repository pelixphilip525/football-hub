/**
 * Explicit database target clients — avoid mutable global env switching.
 * Callers must validate identity before writes.
 */
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import postgres from "postgres";
import * as schema from "./schema";
import {
  assertIsolatedTestBranchGate,
  parseEndpointIdentity,
  type SafeEndpointIdentity,
} from "./test-branch";
import { retryTransient } from "./transient";

export type DatabaseTargetKind = "primary" | "test" | "restore" | "custom";

export type DatabaseTargetHandle = {
  kind: DatabaseTargetKind;
  identity: SafeEndpointIdentity;
  pooledUrl: string;
  directUrl: string;
  /** Neon HTTP Drizzle client bound to this target only. */
  db: ReturnType<typeof drizzle<typeof schema>>;
  /** postgres.js client for transactions (direct URL). */
  sql: postgres.Sql;
  /** Close and reopen the postgres.js client after CONNECT_TIMEOUT. */
  reconnectSql: () => Promise<void>;
  end: () => Promise<void>;
};

function createDirectSql(directUrl: string): postgres.Sql {
  return postgres(directUrl, {
    max: 2,
    idle_timeout: 10,
    connect_timeout: 60,
    max_lifetime: 60 * 8,
    keep_alive: 20,
    onnotice: () => undefined,
  });
}

function retryingSql(sql: postgres.Sql): postgres.Sql {
  return new Proxy(sql, {
    apply(target, thisArg, args) {
      return retryTransient(() => Reflect.apply(target, thisArg, args) as Promise<unknown>);
    },
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if ((prop === "begin" || prop === "unsafe") && typeof value === "function") {
        return (...args: unknown[]) => retryTransient(() => value.apply(target, args) as Promise<unknown>);
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as postgres.Sql;
}

function normHost(host: string): string {
  return host.replace("-pooler", "");
}

export function assertTargetNotProduction(
  identity: SafeEndpointIdentity,
  production: SafeEndpointIdentity,
  label: string,
): void {
  if (normHost(identity.hostFingerprint) === normHost(production.hostFingerprint)) {
    throw new Error(
      `Fail-closed: ${label} host matches production (${identity.hostFingerprint})`,
    );
  }
}

/**
 * Open an explicit target handle. Does not mutate process.env DATABASE_* globals.
 */
export function openDatabaseTarget(input: {
  kind: DatabaseTargetKind;
  pooledUrl: string;
  directUrl: string;
  /** When kind is test, also run isolated-branch gate. */
  enforceTestIsolation?: boolean;
}): DatabaseTargetHandle {
  if (input.enforceTestIsolation !== false && input.kind === "test") {
    const gate = assertIsolatedTestBranchGate();
    if (!gate.ok) {
      throw new Error(`[target-client] ${gate.message}`);
    }
  }

  const pooledId = parseEndpointIdentity(input.pooledUrl);
  const directId = parseEndpointIdentity(input.directUrl);
  if (normHost(pooledId.hostFingerprint) !== normHost(directId.hostFingerprint)) {
    throw new Error(
      `Fail-closed: pooled/direct host mismatch for target ${input.kind}`,
    );
  }
  if (pooledId.databaseName !== directId.databaseName) {
    throw new Error(
      `Fail-closed: pooled/direct database name mismatch for target ${input.kind}`,
    );
  }

  if (input.kind === "test" || input.kind === "restore") {
    const prodDirect = process.env.DATABASE_DIRECT_URL?.trim();
    if (prodDirect) {
      const prod = parseEndpointIdentity(prodDirect);
      assertTargetNotProduction(directId, prod, input.kind);
    }
  }

  const http = neon(input.pooledUrl);
  const db = drizzle(http, { schema });
  const handle: DatabaseTargetHandle = {
    kind: input.kind,
    identity: directId,
    pooledUrl: input.pooledUrl,
    directUrl: input.directUrl,
    db,
    sql: retryingSql(createDirectSql(input.directUrl)),
    async reconnectSql() {
      try {
        await handle.sql.end({ timeout: 2 });
      } catch {
        /* ignore close errors */
      }
      handle.sql = retryingSql(createDirectSql(input.directUrl));
    },
    async end() {
      await handle.sql.end({ timeout: 5 });
    },
  };
  return handle;
}

/** Convenience: open TEST and PRIMARY handles in one process without env mutation. */
export function openPrimaryAndTestTargets(env: NodeJS.ProcessEnv = process.env): {
  primary: DatabaseTargetHandle;
  test: DatabaseTargetHandle;
} {
  const prodPooled = env.DATABASE_URL?.trim();
  const prodDirect = env.DATABASE_DIRECT_URL?.trim();
  const testPooled = env.TEST_DATABASE_URL?.trim();
  const testDirect = env.TEST_DATABASE_DIRECT_URL?.trim();
  if (!prodPooled || !prodDirect || !testPooled || !testDirect) {
    throw new Error("primary and TEST URLs required for dual-target open");
  }
  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: prodPooled,
    directUrl: prodDirect,
  });
  const test = openDatabaseTarget({
    kind: "test",
    pooledUrl: testPooled,
    directUrl: testDirect,
    enforceTestIsolation: true,
  });
  if (
    normHost(primary.identity.hostFingerprint) ===
    normHost(test.identity.hostFingerprint)
  ) {
    void primary.end();
    void test.end();
    throw new Error("Fail-closed: primary and TEST hosts are not distinct");
  }
  return { primary, test };
}
