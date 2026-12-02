export { createDb, getDb, resetDbCache, withExplicitDb, type Db } from "./client";
export {
  checkDirectDatabaseHealth,
  checkPooledDatabaseHealth,
  type DatabaseHealthResult,
} from "./health";
export {
  DATABASE_ROLE_ENV,
  DATABASE_SCHEMAS,
  ENTITY_DATABASE_ROLE,
  resolveDatabaseEnvVar,
  resolveDatabaseRole,
  resolveDatabaseSchema,
  type DatabaseRole,
} from "./routing";
export * from "./schema";
export * from "./repositories";
export {
  getDatabaseUrlForRole,
  getDirectDatabaseUrl,
  getPooledDatabaseUrl,
} from "./urls";
