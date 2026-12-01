import { z } from "zod";
import type { ApiEngine, EngineRequest } from "@/lib/api-management";

const mediaInfo = z.object({
  query: z
    .object({
      pages: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

function op(title: string): EngineRequest {
  return {
    provider: "wikimedia_commons",
    operation: "imageinfo",
    capability: "media_metadata",
    path: "/w/api.php",
    query: {
      action: "query",
      format: "json",
      prop: "imageinfo",
      titles: title,
      iiprop: "url|size|mime|extmetadata|sha1|timestamp",
    },
    cacheTtlMs: 600_000,
  };
}

/**
 * Metadata retrieval only — no bulk downloads / no R2 uploads in Phase 4.
 */
export function createWikimediaClient(engine: ApiEngine) {
  return {
    imageInfo: (fileTitle: string) =>
      engine.execute(op(fileTitle.startsWith("File:") ? fileTitle : `File:${fileTitle}`), {
        schema: mediaInfo,
      }),
  };
}
