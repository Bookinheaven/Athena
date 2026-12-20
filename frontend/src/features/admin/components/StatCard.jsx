import { cn } from '@/lib/utils';

const TONE_MAP = {
  primary: { ring: 'ring-primary/25', text: 'text-primary', bg: 'bg-primary/10' },
  info: { ring: 'ring-info/25', text: 'text-info', bg: 'bg-info/10' },
  blue: { ring: 'ring-info/25', text: 'text-info', bg: 'bg-info/10' },
  green: { ring: 'ring-success/25', text: 'text-success', bg: 'bg-success/10' },
  success: { ring: 'ring-success/25', text: 'text-success', bg: 'bg-success/10' },
  purple: { ring: 'ring-primary/25', text: 'text-primary', bg: 'bg-primary/10' },
  orange: { ring: 'ring-warning/25', text: 'text-warning', bg: 'bg-warning/10' },
  warning: { ring: 'ring-warning/25', text: 'text-warning', bg: 'bg-warning/10' },
};

export function StatCard({ label, value, hint, icon: Icon, color = 'primary', onClick }) {
  const c = TONE_MAP[color] || TONE_MAP.primary;
  const Comp = onClick ? 'button' : 'div';

  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'group flex flex-col justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5 text-left motion-safe:transition-colors',
        onClick && 'hover:bg-secondary/40 hover:border-border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {Icon && (
          <span className={cn('flex size-8 items-center justify-center rounded-lg ring-1 shrink-0', c.ring, c.bg)}>
            <Icon className={cn('size-4', c.text)} />
          </span>
        )}
      </div>

      <div>
        <p className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground tabular-nums leading-none">
          {value ?? '—'}
        </p>
        {hint && (
          <p className="mt-1.5 text-[11px] text-muted-foreground truncate">{hint}</p>
        )}
      </div>
    </Comp>
  );
}

export default StatCard;
