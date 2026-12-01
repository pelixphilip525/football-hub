import { config } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Load `.env.local` then `.env` for scripts/tests (Next.js loads these itself).
 * Never logs values.
 */
export function loadLocalEnv(cwd = process.cwd()) {
  const localPath = path.join(cwd, ".env.local");
  const envPath = path.join(cwd, ".env");

  if (existsSync(localPath)) {
    config({ path: localPath, override: false, quiet: true });
  }
  if (existsSync(envPath)) {
    config({ path: envPath, override: false, quiet: true });
  }
}
