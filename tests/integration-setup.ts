import { isTransientInfrastructureError } from "../src/lib/db/transient";

const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = async (input, init) => {
  try {
    return await originalFetch(input, init);
  } catch (error) {
    if (!isTransientInfrastructureError(error)) throw error;
    return originalFetch(input, init);
  }
};
