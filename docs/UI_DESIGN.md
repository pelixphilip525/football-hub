# UI / UX design

## Identity

Premium sports editorial: metallic black / dark navy, electric lime accents, cinematic photography, strong hierarchy, restrained motion.

## Tokens

| Token | Value |
| --- | --- |
| Background | `#0B1018` |
| Card | `#111827` |
| Elevated | `#17212E` |
| Border | `#263244` |
| Primary | `#C5F82A` |
| Success | `#22C55E` |
| Live | `#EF4444` |
| Gold | `#F59E0B` |
| Text | `#F8FAFC` |
| Secondary text | `#94A3B8` |
| Light background | `#F1F5F9` |
| Light card | `#FFFFFF` |

Implemented in `src/app/globals.css` and `src/config/design-tokens.ts`.

## Typography

- UI: Geist Sans
- Code: Geist Mono
- Display headings: Oswald (`--font-display`)

## Layout

- Desktop: collapsible sidebar, global header/search, 12-column grid, 16–24px gaps
- Mobile: compact column, bottom nav, horizontal tabs, touch-friendly match cards
- Dark default + light mode via `next-themes`

## Motion

- Skeleton loaders for ordinary loading
- Optional SIUUU loading asset when available under branding assets
- Respect `prefers-reduced-motion`

## Component policy

- Shared shell in `src/components/shell`. shadcn primitives were not added in Phase 7.
- Football-specific components under `src/components/football`
- Cards for interactive containers; avoid dashboard clutter in heroes
- Label mock data clearly until integration

## Dashboard

The homepage is composed from server-loaded sections. Data comes from the primary database through server services. The client does not call football providers. The match centre at `/matches` and `/matches/[id]` uses the same stored records, canonical match IDs, and unavailable states when events, lineups, or statistics are absent. The competition centre uses the same records, season labels, and placeholders when a logo is not stored. Club and national-team pages use the same shell, cards, and placeholders when a crest, emblem, or portrait is not stored. Player and coach pages use the same cards and portrait placeholders. Stadium pages use the stadium placeholder when no verified photograph is stored. The statistics page uses compact tables and bar charts calculated from stored regulation scores. The transfer centre uses a compact table and hides filters that have no stored values. The news centre uses editorial cards only when a permitted article is stored, and otherwise a compact empty state. The homepage hides the transfer and news sections while those records are empty. Legends, history, and awards use the same cards and compact empty states. A competition archive lists stored seasons without inventing a champion. The rivalry page places the two teams side by side and uses a regulation-result chart with a table alternative. Comparisons use the same side-by-side layout and a table. Rankings list tied values with a shared rank. Dream XI uses an original green pitch, lime selection, and a gold captain mark. The mobile player list opens as a drawer. A PNG export uses placeholders rather than embedding portraits. Missing rivalry names and backgrounds stay empty. The calendar uses a seven-column month grid, a stacked week, and a daily agenda. Match times use the selected timezone, and a date-only fixture shows no clock time. Favorite controls are buttons with a pressed state. The favorites page groups saved records in cards. Administration uses a separate sidebar from the public shell. Its overview, provider cards, reconciliation table, job plan, job history, schedule form, coverage cards, media grid, and conflict panels use the same background, card, elevated surface, lime, gold, green, and red tokens. Disabled collection and schedule states stay visible. Unfinished admin modules stay disabled. Settings keeps the header theme button in the browser and stores the account theme, timezone, date format, and time format only when the signed-in user saves. Search groups stored records and leaves empty categories empty. Private squads and favorites are not in public search.
