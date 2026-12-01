# Project overview

## Name

Football Hub

## Purpose

A scalable modular monolith delivering professional football information: live scores, fixtures, historical results, encyclopedic entity pages, statistics, news, Dream XI, and administration.

## Geographic focus

Primary: Europe, Brazil, Saudi Arabia.

Featured domestic leagues include the Big Five, Brasileirão Série A, Saudi Pro League, plus selected secondary European leagues. International coverage includes major UEFA/FIFA/CONMEBOL/AFC competitions relevant to the focus regions.

Do not automatically expand featured domestic coverage to unrelated regions. Include non-focus opponents when required for complete tournament representation.

## Capacity targets (architecture)

Approximate long-term targets (not guaranteed provider coverage):

- 13 domestic leagues, 40–50+ competitions
- 300–500 clubs, 21+ featured national teams
- 10k–15k players, 100k–200k matches
- Millions of events/lineups/player-match stats
- 15–20+ years of history where available

Never fabricate missing information.

## Delivery model

Incremental phases (1–16). Each phase must leave docs and progress tracking accurate. Prefer reusable layouts and server-side services over one-off pages.

## Current phase

Phase 1 — foundation: repository scaffold, documentation, rules, design tokens, env template, architectural stubs.
