# Media

Phase 6.5A stores branding metadata in `core.media_assets` and `core.entity_media`. The image bytes are in the `football-hub-media` bucket, not in PostgreSQL.

## What is stored

Eleven national-team emblems. Each row has the license identifier, attribution, source URL, optimized SHA-256, and verification time. The file page, author, license URL, trademark notice, modification, and original hash are in `ingestion.source_provenance.payload`.

Competition logos and club crests were not imported. Wikidata did not expose an exact football-data id property, and display names were not used as a match.

Phase 6.5A.1 adds `src/lib/media/resolution.ts`. It can accept an existing QID, a verified provider identifier, or one candidate that agrees on an official website, country and founding year, or country, city, and stadium together with a compatible name. Several candidates that pass the same checks stay unresolved. Official-website strings stored for the candidate clubs did not match a Wikidata item, and a shared host such as `arsenal.com` also points at cups, a stadium, a women's team, and other pages, so those hosts were not used.

A country flag is not an emblem. The Iran and Mexico files were optimized and then excluded.

## Rules

- Check each Commons file on its own. A public image is not reusable.
- Public-domain copyright does not remove trademark rights. Stored assets keep that notice.
- Do not serve raw SVG. Permitted files are WebP, kept inside 512 pixels, without cropping or upscaling.
- Missing artwork is `not_collected`. The placeholder is initials or a generic mark, not another team's crest and not a country flag labeled as an emblem.
- Player photographs require a verified player identity and a separate Commons license. Coach, stadium, and trophy images remain uncollected.

The terminal collector is `scripts/media.ts`. Dry-run is the default. Production import requires `OWNER_MEDIA_COLLECT_APPROVAL=OWNER_MEDIA_COLLECT_OK` and does not accept earlier phase tokens. Wikimedia Commons is the only enabled image source, and each file still needs its own license decision. API-Football, Football-Data.org, TheSportsDB, OpenFootball, and official websites are disabled for image redistribution.

Player portraits are stored in `players/{uuid}/portrait/{sha256}.webp`. Phase 6.5B stored three. Phase 6.5B.1 added 21 from official Wikimedia thumbnail URLs, including seven files whose originals exceeded 2,000,000 bytes. A later identity batch stored three more verified player links and four more portraits. An HTTP Creative Commons license URL is normalized to HTTPS; any other non-HTTPS license URL is still rejected. The public URL is returned only for a verified asset. A missing portrait is `not_collected`, with initials or a generic silhouette. Another player's photograph is not a fallback. Forty-five additive Wikidata player mappings are stored. Existing football-data and API-Football mappings were not replaced.

## Recovery

`postgres/2026-12-04/phase65a-football-branding.dump` is a private database dump. It does not contain the image bytes. Its database metadata is restore-verified. The object keys and hashes are in `docs/ops/phase65a-r2-object-manifest.json`. `postgres/2026-12-04/phase65b-player-photographs.dump` is checksum-verified and is not restore-verified.
