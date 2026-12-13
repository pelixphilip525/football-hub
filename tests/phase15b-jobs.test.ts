import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { cancelWithoutInterrupting, duplicateActiveJob, resumeFromCheckpoint } from "@/lib/admin/jobs";

class Rollback extends Error {}

describe("phase 15b job rows on TEST", () => {
  it("plans a cancellable job and rolls the row back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [before] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.sync_jobs`;
      try {
        await test.sql.begin(async (tx) => {
          const scope = `ingest:fixture_sync:test:${crypto.randomUUID()}`;
          const [job] = await tx<{ id: string; status: string }[]>`
            insert into system.sync_jobs (job_key, workload, status, checkpoint_json)
            values (${scope}, 'fixture_sync', 'queued', ${tx.json({ cursor: "page-1" })})
            returning id::text as id, status
          `;
          expect(duplicateActiveJob([{ scope, state: "queued" }], scope)).toBe(true);
          await tx`savepoint duplicate_job`;
          let duplicateRejected = false;
          try {
            await tx`insert into system.sync_jobs (job_key, workload, status) values (${scope}, 'fixture_sync', 'queued')`;
          } catch {
            duplicateRejected = true;
            await tx`rollback to savepoint duplicate_job`;
          }
          expect(duplicateRejected).toBe(true);
          const resume = resumeFromCheckpoint("paused", { cursor: "page-1" });
          expect(resume.ok).toBe(true);
          const cancel = cancelWithoutInterrupting("running");
          expect(cancel.ok).toBe(false);
          expect(job?.status).toBe("queued");
          if (cancel.ok === false && job) {
            const next = cancelWithoutInterrupting("queued");
            expect(next).toEqual({ ok: true, next: "cancelled" });
            await tx`update system.sync_jobs set status = 'cancelled' where id = ${job.id}::uuid`;
          }
          await tx`insert into system.job_runs (job_id, status) values (${job!.id}::uuid, 'planned')`;
          const [stored] = await tx<{ status: string }[]>`select status from system.sync_jobs where id = ${job!.id}::uuid`;
          expect(stored?.status).toBe("cancelled");
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [after] = await test.sql<{ n: number }[]>`select count(*)::int as n from system.sync_jobs`;
      expect(after?.n).toBe(before?.n);
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
