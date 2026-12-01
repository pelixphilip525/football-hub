import dataset from "./dataset.json";

export type SyntheticDataset = typeof dataset;

export function loadSyntheticDataset(): SyntheticDataset {
  return dataset;
}

export function allSynthExternalIds(data: SyntheticDataset = dataset): string[] {
  const ids: string[] = [];
  const push = (v: unknown) => {
    if (v && typeof v === "object" && "externalId" in v && typeof (v as { externalId: string }).externalId === "string") {
      ids.push((v as { externalId: string }).externalId);
    }
  };
  for (const key of Object.keys(data) as (keyof SyntheticDataset)[]) {
    const value = data[key];
    if (Array.isArray(value)) value.forEach(push);
  }
  return ids;
}

export function assertSynthIdNamespace(id: string): boolean {
  return id.startsWith("synth:");
}
