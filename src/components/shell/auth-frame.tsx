import type { ReactNode } from "react";
import Link from "next/link";
import { BrandMark } from "./brand-mark";

export function AuthFrame({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <main className="bg-brand-glow flex min-h-dvh items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-none">
        <Link href="/" className="mb-6 flex items-center gap-2">
          <BrandMark />
          <span className="font-display text-lg tracking-tight">Football Hub</span>
        </Link>
        <h1 className="font-display text-3xl tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted">{detail}</p>
        {children}
      </section>
    </main>
  );
}
