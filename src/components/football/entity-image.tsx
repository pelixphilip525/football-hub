"use client";

import { useState } from "react";
import { resolveEntityMedia, type MediaAssetDto, type PlaceholderKind } from "@/lib/media/read-models";

export function EntityImage({
  asset,
  kind,
  name,
  initials,
  size = 40,
  fit = "cover",
}: {
  asset: MediaAssetDto | null;
  kind: PlaceholderKind;
  name: string;
  initials?: string | null;
  size?: number;
  fit?: "cover" | "contain";
}) {
  const media = resolveEntityMedia({ asset, kind, initials });
  const [failed, setFailed] = useState(false);
  const src = failed ? media.placeholderSrc : (media.src ?? media.placeholderSrc);
  const verified = Boolean(media.src) && !failed;
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded-xl border border-border bg-elevated" style={{ width: size, height: size }}>
      {src ? (
        // Verified assets are served from this app. Placeholders are local SVG.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={verified ? name : ""}
          width={size}
          height={size}
          loading="lazy"
          onError={() => setFailed(true)}
          className={fit === "contain" ? "h-full w-full object-contain p-1" : "h-full w-full object-cover"}
        />
      ) : null}
      {verified && media.attribution ? <span className="sr-only">{media.attribution}</span> : null}
    </span>
  );
}
