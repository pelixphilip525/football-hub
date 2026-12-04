import { resolveEntityMedia, type MediaAssetDto, type PlaceholderKind } from "@/lib/media/read-models";

export function EntityImage({
  asset,
  kind,
  name,
  initials,
  size = 40,
}: {
  asset: MediaAssetDto | null;
  kind: PlaceholderKind;
  name: string;
  initials?: string | null;
  size?: number;
}) {
  const media = resolveEntityMedia({ asset, kind, initials });
  const src = media.src ?? media.placeholderSrc;
  const verified = Boolean(media.src);
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded-xl border border-border bg-elevated" style={{ width: size, height: size }}>
      {src ? (
        // Verified assets are already optimized WebP. Placeholders are local SVG.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={verified ? name : ""}
          width={size}
          height={size}
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : null}
      {media.attribution ? <span className="sr-only">{media.attribution}</span> : null}
    </span>
  );
}
