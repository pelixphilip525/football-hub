import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mediaAssets } from "@/lib/db/schema/core";
import { isAcceptedStoredLicense, isMediaAssetId } from "@/lib/media/delivery";
import { retrieveObject } from "@/lib/storage/retrieve";

const MAX_BYTES = 2_000_000;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isMediaAssetId(id)) return new Response(null, { status: 404 });

  const [row] = await getDb()
    .select({
      key: mediaAssets.objectKey,
      bucket: mediaAssets.bucketKind,
      license: mediaAssets.license,
      mimeType: mediaAssets.mimeType,
      contentHash: mediaAssets.contentHash,
    })
    .from(mediaAssets)
    .where(eq(mediaAssets.id, id))
    .limit(1);

  if (!row || row.bucket !== "media" || !row.contentHash || !row.mimeType?.startsWith("image/")) {
    return new Response(null, { status: 404 });
  }
  if (!isAcceptedStoredLicense(row.license)) return new Response(null, { status: 404 });

  try {
    const object = await retrieveObject("media", row.key);
    if (object.body.length === 0 || object.body.length > MAX_BYTES) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(object.body), {
      headers: {
        "Content-Type": row.mimeType,
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
