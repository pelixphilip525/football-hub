import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { SecureAssetPreview } from "@/components/admin/secure-preview";
import { loadMediaAsset } from "@/lib/admin/media-read";

export const instant = false;

export default async function MediaDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const access = await requireAdmin(`/admin/media/${id}`);
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Media</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const data = await loadMediaAsset(id);
  return (
    <AdminShell>
      <p className="text-sm"><Link className="text-primary" href="/admin/media">Media library</Link></p>
      {!data ? <p className="mt-3 text-sm text-muted">No asset is stored for that id.</p> : (
        <article className="mt-3 rounded-2xl border border-border bg-card p-4">
          <h1 className="font-display text-4xl">{data.asset.category}</h1>
          {data.asset.preview ? <SecureAssetPreview className="mt-3 h-40 w-40 rounded-lg object-contain" src={data.asset.preview} /> : <p className="mt-3 text-sm text-faint">No verified preview. A placeholder is used in public pages.</p>}
          <dl className="mt-3 space-y-1 text-sm">
            <div>State {data.asset.state}</div>
            <div>License {data.asset.license ?? "missing"}</div>
            <div>Attribution {data.asset.attribution ?? "missing"}</div>
            <div>Author {data.asset.author ?? "not recorded"}</div>
            <div>License URL {data.asset.licenseUrl ?? "not recorded"}</div>
            <div>Source {data.asset.source ?? "not recorded"}</div>
            <div>Provider {data.asset.provider ?? "not recorded"}</div>
            <div>Verified {data.asset.verifiedAt ?? "not recorded"}</div>
            <div>Dimensions {data.asset.width ?? "unknown"} by {data.asset.height ?? "unknown"}</div>
            <div>Format {data.asset.mimeType ?? "unknown"}</div>
            <div>Bytes {data.asset.byteSize ?? "unknown"}</div>
            <div>Checksum {data.asset.checksum}</div>
          </dl>
          <h2 className="mt-4 font-display text-2xl">Associations</h2>
          {data.links.length === 0 ? <p className="text-sm text-muted">No entity association is stored.</p> : <ul className="text-sm">{data.links.map((link) => <li key={link.entity_id}>{link.role}</li>)}</ul>}
          <button className="mt-4 rounded-lg border border-border px-3 py-2 text-sm text-faint" type="button" disabled>Replace or delete on production</button>
        </article>
      )}
    </AdminShell>
  );
}
