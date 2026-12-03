/** Phase 6.4D.1-R limits. These ceilings replace the wider 6.4D.1 budgets for this resume. */

export const RESUME_PHASE = "6.4d.1-r";

export const RESUME_MAX_MATCHES = 503;
export const RESUME_MAX_NORMALIZED = 2_000;
export const RESUME_MAX_STORAGE_BYTES = 5 * 1024 * 1024;
export const RESUME_MAX_HTTP = 0;
export const RESUME_FIRST_BATCH = 40;

export const CL_DATASETS = [
  {
    year: 2023,
    label: "2023/24",
    sha256: "3584b91d4624d6b79cb90d6d717de6357073a1bdeab8023dd1cbb31490cc29e9",
  },
  {
    year: 2024,
    label: "2024/25",
    sha256: "1544614455fc30a1b07060dd3221981f3a8654defdb5697fd69730795890bd2e",
  },
  {
    year: 2025,
    label: "2025/26",
    sha256: "e0492ec52276ca36aaa10f0348638c3f7b0717de6a731cd3bf43b4879cd98a0d",
  },
] as const;

export const EXPECTED_EXTRA_TIME_SCORES = 9;
export const EXPECTED_PENALTY_SHOOTOUTS = 6;
export const EXPECTED_FIXTURES = 503;
export const FD_COMPETITION_ID = "2001";
