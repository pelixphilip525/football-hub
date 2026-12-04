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
      { label: "Players", availableIn: 12 },
      { label: "Coaches", availableIn: 12 },
      { label: "Stadiums", availableIn: 13 },
    ],
  },
  {
    id: "intelligence",
    label: "Football intelligence",
    items: [
      { label: "Transfers", availableIn: 13 },
      { label: "Statistics", availableIn: 13 },
      { label: "Comparisons", availableIn: 14 },
      { label: "Rankings", availableIn: 13 },
    ],
  },
  {
    id: "culture",
    label: "Football culture",
    items: [
      { label: "News", availableIn: 13 },
      { label: "Legends", availableIn: 13 },
      { label: "History", availableIn: 13 },
      { label: "Awards", availableIn: 13 },
      { label: "Rivalries", availableIn: 13 },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    items: [
      { label: "Dream XI", availableIn: 14 },
      { label: "Calendar", availableIn: 14 },
      { label: "Favorites", availableIn: 14 },
      { label: "Profile", href: "/profile", availableIn: 7 },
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
  { label: "Favorites", availableIn: 14 },
  { label: "Profile", href: "/profile", availableIn: 7 },
];

export function isAdminNav(item: NavItem) {
  return item.href?.startsWith("/admin") === true;
}
