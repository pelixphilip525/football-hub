import path from "node:path";
import { defineConfig } from "vitest/config";

const alias = { "@": path.resolve(__dirname, "./src") };
const setupFiles = ["./tests/setup.ts"];
const integration = [
  "tests/db.test.ts",
  "tests/phase62-target-isolation.test.ts",
  "tests/phase63a-player-persistence.test.ts",
  "tests/phase63c1-bulk-persist.test.ts",
  "tests/phase63c4a-enrich.test.ts",
  "tests/phase63c4b-enrich.test.ts",
  "tests/phase64a-live.test.ts",
  "tests/phase64b-live.test.ts",
  "tests/r2.test.ts",
  "tests/phase14b-dream-xi-ownership.test.ts",
  "tests/phase14c-favorites-ownership.test.ts",
  "tests/phase14d-app-migration.test.ts",
  "tests/phase15a-admin-access.test.ts",
  "tests/phase15b-jobs.test.ts",
  "tests/phase15c-quality.test.ts",
  "tests/phase16a-bootstrap.test.ts",
  "tests/phase16a2-migrations.test.ts",
  "tests/phase16a2r-persistence.test.ts",
  "tests/current-season-sync-persist.test.ts",
  "tests/phase16a6-match-detail.test.ts",
];

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/**/*.test.ts"],
          exclude: integration,
          setupFiles,
          testTimeout: 30_000,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: integration,
          setupFiles: ["./tests/setup.ts", "./tests/integration-setup.ts"],
          testTimeout: 120_000,
          hookTimeout: 30_000,
          pool: "forks",
          poolOptions: { forks: { singleFork: true } },
          sequence: { concurrent: false },
        },
      },
    ],
  },
});
