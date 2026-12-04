import { EntityImage } from "@/components/football/entity-image";
import { desktopNavigation } from "@/components/shell/navigation";
import { EmptyState, PageHeader, SectionHeader } from "@/components/ui/states";
import { siteConfig } from "@/config/site";

export default function HomePage() {
  return (
    <>
      <PageHeader title={siteConfig.name} eyebrow={siteConfig.phaseLabel}>
        <EntityImage asset={null} kind="competition" name="Football Hub" size={48} />
      </PageHeader>
      <p className="max-w-2xl text-muted">{siteConfig.description}</p>
      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-border bg-card p-5">
          <SectionHeader title="Match centre" />
          <EmptyState title="No live board on this page" detail="Fixtures, scores, and standings are later phases. This foundation does not invent matches." />
        </section>
        <section className="rounded-2xl border border-border bg-elevated p-5">
          <SectionHeader title="Navigation" />
          <ul className="space-y-2 text-sm text-muted">
            {desktopNavigation.map((group) => (
              <li key={group.id}>
                <span className="text-foreground">{group.label}</span>
                <span className="text-faint"> · {group.items.length} destinations</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
