import Image from "next/image";

export function SecureAssetPreview({ src, className }: { src: string; className: string }) {
  return <Image unoptimized alt="" src={src} width={160} height={160} className={className} />;
}
