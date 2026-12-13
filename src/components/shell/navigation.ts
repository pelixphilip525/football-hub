export type NavItem = {
  label: string;
  href?: string;
  availableIn: number;
};

export type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
};

/** Routes that exist in this phase. Later football modules stay visible and disabled. */
export const desktopNavigation: NavGroup[] = [
  {
    id: "discover",
    label: "Discover",
    items: [
      { label: "Overview", href: "/", availableIn: 7 },
      { label: "Matches", href: "/matches", availableIn: 9 },
      { label: "Competitions", href: "/competitions", availableIn: 10 },
      { label: "Clubs", href: "/clubs", availableIn: 11 },
      { label: "National Teams", href: "/national-teams", availableIn: 11 },
      { label: "Players", href: "/players", availableIn: 12 },
      { label: "Coaches", href: "/coaches", availableIn: 12 },
      { label: "Stadiums", href: "/stadiums", availableIn: 13 },
    ],
  },
  {
    id: "intelligence",
    label: "Football intelligence",
    items: [
      { label: "Transfers", href: "/transfers", availableIn: 13 },
      { label: "Statistics", href: "/statistics", availableIn: 13 },
      { label: "Comparisons", href: "/comparisons", availableIn: 14 },
      { label: "Rankings", href: "/rankings", availableIn: 14 },
    ],
  },
  {
    id: "culture",
    label: "Football culture",
    items: [
      { label: "News", href: "/news", availableIn: 13 },
      { label: "Legends", href: "/legends", availableIn: 13 },
      { label: "History", href: "/history", availableIn: 13 },
      { label: "Awards", href: "/awards", availableIn: 13 },
      { label: "Rivalries", href: "/rivalries", availableIn: 13 },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    items: [
      { label: "Dream XI", href: "/dream-xi", availableIn: 14 },
      { label: "Calendar", href: "/calendar", availableIn: 14 },
      { label: "Favorites", href: "/favorites", availableIn: 14 },
      { label: "Profile", href: "/profile", availableIn: 7 },
      { label: "Settings", href: "/settings", availableIn: 14 },
      { label: "Sign in", href: "/auth/sign-in", availableIn: 7 },
    ],
  },
];

export const mobileNavigation: NavItem[] = [
  { label: "Home", href: "/", availableIn: 7 },
  { label: "Matches", href: "/matches", availableIn: 9 },
  { label: "Clubs", href: "/clubs", availableIn: 11 },
  { label: "Teams", href: "/national-teams", availableIn: 11 },
  { label: "Explore", href: "/competitions", availableIn: 10 },
  { label: "Favorites", href: "/favorites", availableIn: 14 },
  { label: "Profile", href: "/profile", availableIn: 7 },
];

export function isAdminNav(item: NavItem) {
  return item.href?.startsWith("/admin") === true;
}
