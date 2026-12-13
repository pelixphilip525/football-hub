import { readFileSync } from "node:fs";

export type PermissionClass = "allowed" | "allowed_with_conditions" | "restricted" | "unverified" | "unsupported";

export function permissionFailsClosed(status: PermissionClass) {
  return status !== "allowed" && status !== "allowed_with_conditions";
}

export type Phase16A3Report = {
  verifiedOn: string;
  liveCalls: number;
  permissions: { provider: string; status: PermissionClass; sourceUrl: string; storage: string }[];
  coverageDefaults: string;
  collectionExecution: "disabled";
};

export function loadPhase16A3LiveCheck() {
  try {
    const file = JSON.parse(readFileSync("docs/ops/phase16a3-live-verify.json", "utf8")) as {
      verifiedOn?: string;
      rawResponsesRetained?: boolean;
      productionFootballWrites?: boolean;
      requests?: { football_data: number; api_football: number; contingency: number; total: number };
      attempts?: Array<{ provider: string; endpoint: string; ok: boolean; summary?: { plan?: string; requestsLimitDay?: number }; headers?: Record<string, string> }>;
    };
    if (file.rawResponsesRetained !== false || file.productionFootballWrites !== false) return null;
    if (!file.requests || file.requests.total > 30 || file.requests.football_data > 12 || file.requests.api_football > 12 || file.requests.contingency > 6) return null;
    const status = file.attempts?.find((item) => item.endpoint === "GET /status");
    return {
      verifiedOn: file.verifiedOn ?? "",
      requests: file.requests,
      footballDataAccepted: file.attempts?.some((item) => item.provider === "football_data" && item.ok) === true,
      apiFootballPlan: status?.summary?.plan ?? null,
      apiFootballDailyLimit: status?.summary?.requestsLimitDay ?? null,
      apiFootballMinuteLimit: status?.headers?.["x-ratelimit-limit"] ?? null,
    };
  } catch {
    return null;
  }
}

export function loadPhase16A3Report(): Phase16A3Report | null {
  try {
    const permissions = JSON.parse(readFileSync("docs/ops/phase16a3-provider-permissions.json", "utf8")) as {
      verifiedOn?: string;
      liveCalls?: number;
      providers?: { provider: string; status: PermissionClass; sourceUrl: string; storage: string }[];
    };
    const providers = permissions.providers ?? [];
    if (permissions.liveCalls !== 0) return null;
    if (providers.some((item) => permissionFailsClosed(item.status) && item.storage !== "denied")) return null;
    return {
      verifiedOn: permissions.verifiedOn ?? "",
      liveCalls: 0,
      permissions: providers,
      coverageDefaults: "A missing coverage cell is untested. Untested and unverified permissions do not authorize collection.",
      collectionExecution: "disabled",
    };
  } catch {
    return null;
  }
}
