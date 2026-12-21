import clsx from 'clsx';

export function Avatar({ name, src, size = 32 }: { name: string; src?: string | null; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  const style = { width: size, height: size };
  if (src) return <img src={src} alt="" style={style} className="rounded-full object-cover" />;
  return (
    <span
      style={style}
      aria-hidden
      className={clsx(
        'inline-flex items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700 dark:bg-brand-900/60 dark:text-brand-200',
        size < 32 ? 'text-[10px]' : 'text-xs',
      )}
    >
      {initials || '?'}
    </span>
  );
}
