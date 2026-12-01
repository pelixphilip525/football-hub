export type {
  InformationCategory,
  ProviderAdapter,
  ProviderAdapterMeta,
  ProviderQuotaProfile,
} from "./types";

export { PROVIDER_REGISTRY } from "./registry";

export { createApiFootballClient } from "./api-football/operations";
export { createFootballDataClient } from "./football-data/operations";
export { createWikidataClient } from "./wikidata/operations";
export { createWikimediaClient } from "./wikimedia/operations";
export { createOpenFootballClient } from "./openfootball/operations";
export { createStatsBombClient } from "./statsbomb/operations";
export { createMockJsonTransport } from "./shared/mock-transport";
