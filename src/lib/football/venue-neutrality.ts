/**
 * The matches.is_neutral_venue column is NOT NULL boolean.
 * A stored false value is not proof that the venue was non-neutral when the source did not say.
 */
export type VenueNeutrality = "verified_neutral" | "verified_non_neutral" | "unknown";

export function venueNeutrality(input: { sourceDeclared: boolean | null }): VenueNeutrality {
  if (input.sourceDeclared === true) return "verified_neutral";
  if (input.sourceDeclared === false) return "verified_non_neutral";
  return "unknown";
}
