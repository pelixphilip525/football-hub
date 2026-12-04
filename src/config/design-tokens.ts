/**
 * Football Hub design tokens — source of truth mirrored in CSS variables.
 * Keep values aligned with docs/UI_DESIGN.md and src/app/globals.css.
 */
export const designTokens = {
  colors: {
    background: "#0B1018",
    card: "#111827",
    elevated: "#17212E",
    border: "#263244",
    primary: "#C5F82A",
    success: "#22C55E",
    live: "#EF4444",
    gold: "#F59E0B",
    text: "#F8FAFC",
    textSecondary: "#94A3B8",
    textMuted: "#64748B",
    danger: "#EF4444",
    info: "#38BDF8",
    lightBackground: "#F1F5F9",
    lightCard: "#FFFFFF",
  },
  spacing: {
    contentGap: "16px",
    contentGapLg: "24px",
  },
  radius: {
    card: "12px",
    control: "8px",
  },
  typography: {
    sans: "var(--font-geist-sans)",
    mono: "var(--font-geist-mono)",
    display: "var(--font-display)",
  },
} as const;

export type DesignTokens = typeof designTokens;
