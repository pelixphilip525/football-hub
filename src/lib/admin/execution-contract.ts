export const EXECUTION_CONTRACT = [
  "Admin interface",
  "Validated job plan",
  "Persistent queue",
  "Authorized worker",
  "Existing API engine",
  "Existing ingestion engine",
  "Neon and R2",
  "Job report",
] as const;

export function executionContract() {
  return {
    steps: EXECUTION_CONTRACT,
    workerTargets: ["cli", "cloud"] as const,
    schedulerEnabled: false,
    productionExecution: "disabled" as const,
    cursorRequired: false,
  };
}
