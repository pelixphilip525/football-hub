import { connection } from "next/server";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { loadTransferDirectory } from "@/lib/football/transfer-centre";

export const instant = false;

function href(input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/transfers?${text}` : "/transfers";
}

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ q?: string; club?: string; player?: string; country?: string; type?: string; from?: string; to?: string; page?: string }> }) {
  await connection();
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const data = await loadTransferDirectory({ q: params.q ?? null, clubId: params.club ?? null, player: params.player ?? null, countryId: params.country ?? null, type: params.type ?? null, from: params.from ?? null, to: params.to ?? null, page }).catch(() => null);
  if (!data) return <ErrorState title="Transfers unavailable" detail="Stored transfers could not be loaded." />;
  const base = { q: params.q ?? null, club: params.club ?? null, player: params.player ?? null, country: params.country ?? null, type: params.type ?? null, from: params.from ?? null, to: params.to ?? null };
  const filters = data.types.length + data.clubs.length + data.nationalities.length > 0;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Transfers</p>
        <h1 className="font-display text-4xl tracking-tight">Transfers</h1>
        <p className="mt-1 text-sm text-muted">{data.total} stored transfers. A squad observation is not a transfer, and a missing fee is not zero or a free transfer. Competition and season are not stored on a transfer, so those filters stay hidden.</p>
      </header>
      {filters ? (
        <form className="flex flex-wrap gap-2" method="get">
          <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search transfers" placeholder="Search players" />
          {data.types.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="type" defaultValue={params.type ?? ""} aria-label="Transfer type"><option value="">All types</option>{data.types.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}</select> : null}
          {data.clubs.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="club" defaultValue={params.club ?? ""} aria-label="Club"><option value="">All clubs</option>{data.clubs.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}</select> : null}
          {data.nationalities.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="country" defaultValue={params.country ?? ""} aria-label="Nationality"><option value="">All nationalities</option>{data.nationalities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
          <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="from" defaultValue={params.from ?? ""} aria-label="From date" />
          <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="to" defaultValue={params.to ?? ""} aria-label="To date" />
          <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
        </form>
      ) : null}
      {data.feeFilter ? <p className="text-xs text-faint">Stored fees share one currency, so a fee range can be compared. No range is applied until an amount is stored.</p> : data.total > 0 ? <p className="text-xs text-faint">Fees in different currencies are not compared.</p> : null}
      {data.transfers.length === 0 ? <p className="text-sm text-muted">No confirmed transfer is stored.</p> : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-xs text-faint"><tr><th className="px-3 py-2">Player</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Fee</th><th className="px-3 py-2">Status</th></tr></thead>
            <tbody>
              {data.transfers.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-3 py-2"><Link className="hover:text-primary" href={`/transfers/${row.id}`}>{row.player}</Link></td>
                  <td className="px-3 py-2">{row.date ?? "Not stored"}</td>
                  <td className="px-3 py-2 capitalize">{row.type.replaceAll("_", " ")}</td>
                  <td className="px-3 py-2">{row.fee.label}</td>
                  <td className="px-3 py-2">{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href({ ...base, page: String(page - 1) })}>Previous</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href({ ...base, page: String(page + 1) })}>Next</Link> : null}
      </div>
    </div>
  );
}
