export function BrandMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M16 2 28 8v8c0 7.2-5 12.4-12 14C9 28.4 4 23.2 4 16V8L16 2Z" fill="#17212E" stroke="#C5F82A" strokeWidth="1.5" />
      <circle cx="16" cy="15" r="5.5" fill="none" stroke="#F8FAFC" strokeWidth="1.2" />
      <path d="M16 9.5v11M10.5 15h11M12 11.2l8 7.6M20 11.2l-8 7.6" stroke="#C5F82A" strokeWidth="1" />
    </svg>
  );
}
