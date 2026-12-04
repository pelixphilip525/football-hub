import { describe, expect, it } from "vitest";
import { desktopNavigation, isAdminNav, mobileNavigation } from "../src/components/shell/navigation";
import { resolveEntityMedia } from "../src/lib/media/read-models";

describe("phase 7 shell", () => {
  it("keeps administration out of the public navigation", () => {
    const items = desktopNavigation.flatMap((group) => group.items);
    expect(items.some(isAdminNav)).toBe(false);
    expect(mobileNavigation.map((item) => item.label)).toEqual(["Home", "Matches", "Clubs", "Teams", "Explore", "Favorites", "Profile"]);
    expect(items.find((item) => item.label === "Clubs")?.href).toBe("/clubs");
    expect(items.find((item) => item.label === "National Teams")?.href).toBe("/national-teams");
    expect(items.find((item) => item.label === "Matches")?.href).toBe("/matches");
    expect(items.find((item) => item.label === "Competitions")?.href).toBe("/competitions");
    expect(mobileNavigation.find((item) => item.label === "Matches")?.href).toBe("/matches");
    expect(mobileNavigation.find((item) => item.label === "Explore")?.href).toBe("/competitions");
  });

  it("uses a category placeholder when no verified image exists", () => {
    const media = resolveEntityMedia({ asset: null, kind: "player", initials: "AR" });
    expect(media.src).toBeNull();
    expect(media.placeholderSrc).toBe("/placeholders/player.svg");
    expect(media.usesAnotherEntityAsset).toBe(false);
  });
});