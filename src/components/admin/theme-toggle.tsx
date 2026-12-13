"use client";

import { useTheme } from "next-themes";

export function AdminThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const next = resolvedTheme === "light" ? "dark" : "light";
  return (
    <button className="rounded-lg border border-border px-3 py-2 text-sm" type="button" onClick={() => setTheme(next)}>
      {resolvedTheme === "light" ? "Dark" : "Light"}
    </button>
  );
}
