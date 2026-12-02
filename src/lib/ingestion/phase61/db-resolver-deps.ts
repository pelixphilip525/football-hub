/**
 * Database-backed entity resolver dependencies for Phase 6.1.
 */
import { and, eq, ilike } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { entityRegistry, teams } from "@/lib/db/schema";
import { findCanonicalByExternalId, listExternalIdsForEntity } from "@/lib/db/repositories/external-ids";
import type { EntityResolverDeps } from "../entity-resolver";
import type { ProviderCode } from "@/types/canonical";

export function createDbResolverDeps(): EntityResolverDeps {
  return {
    async findByExternalId(args) {
      const row = await findCanonicalByExternalId({
        providerCode: args.providerCode,
        entityKind: args.entityKind,
        externalId: args.externalId,
      });
      return row?.canonicalEntityId ?? null;
    },
    async listExternalIds(args) {
      const rows = await listExternalIdsForEntity(args.canonicalEntityId);
      return rows
        .filter((r) => r.entityKind === args.entityKind)
        .map((r) => ({
          providerCode: r.providerCode as ProviderCode,
          externalId: r.externalId,
          canonicalEntityId: r.canonicalEntityId,
          confidence: r.confidence,
        }));
    },
    async findCandidates(args) {
      const db = getDb();
      const limit = Math.min(Math.max(args.limit, 1), 25);
      const name =
        typeof args.hints.name === "string"
          ? args.hints.name
          : typeof args.hints.displayName === "string"
            ? args.hints.displayName
            : null;
      const slug = typeof args.hints.slug === "string" ? args.hints.slug : null;

      if (args.entityKind === "club" || args.entityKind === "national_team") {
        if (slug) {
          const bySlug = await db.select().from(teams).where(eq(teams.slug, slug)).limit(limit);
          return bySlug.map((t) => ({
            canonicalId: t.entityId,
            score: 0.95,
            evidence: { via: "team_slug", slug: t.slug },
          }));
        }
        if (name) {
          const byName = await db
            .select()
            .from(teams)
            .where(ilike(teams.name, name))
            .limit(limit);
          return byName.map((t) => ({
            canonicalId: t.entityId,
            score: 0.85,
            evidence: { via: "team_name", name: t.name },
          }));
        }
      }

      if (slug) {
        const key = `${args.entityKind}:${slug}`;
        const rows = await db
          .select()
          .from(entityRegistry)
          .where(
            and(
              eq(entityRegistry.entityKind, args.entityKind as string),
              eq(entityRegistry.canonicalKey, key),
            ),
          )
          .limit(limit);
        return rows.map((r) => ({
          canonicalId: r.id,
          score: 0.98,
          evidence: { via: "canonical_key", key },
        }));
      }

      if (name) {
        const rows = await db
          .select()
          .from(entityRegistry)
          .where(
            and(
              eq(entityRegistry.entityKind, String(args.entityKind)),
              ilike(entityRegistry.displayName, name),
            ),
          )
          .limit(limit);
        return rows.map((r) => ({
          canonicalId: r.id,
          score: 0.8,
          evidence: { via: "registry_display_name", name: r.displayName },
        }));
      }

      return [];
    },
  };
}
