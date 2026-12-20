import { cn } from '@/lib/utils';

export const PRESENCE_META = {
  working: {
    label: 'Working',
    dotClass: 'bg-primary motion-safe:animate-pulse',
    pillClass: 'bg-primary/12 text-primary border-primary/30',
  },
  online: {
    label: 'Online',
    dotClass: 'bg-success',
    pillClass: 'bg-success/12 text-success border-success/30',
  },
  idle: {
    label: 'Idle',
    dotClass: 'bg-warning',
    pillClass: 'bg-warning/12 text-warning border-warning/30',
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-muted-foreground/45',
    pillClass: 'bg-secondary/70 text-muted-foreground border-border/60',
  },
};

export function PresenceDot({ status = 'offline', className }) {
  const meta = PRESENCE_META[status] || PRESENCE_META.offline;
  return (
    <span
      aria-label={meta.label}
      className={cn(
        'inline-block size-2 rounded-full border-2 border-card shrink-0',
        meta.dotClass,
        className
      )}
    />
  );
}

export function PresenceBadge({ status = 'offline', detail = '', className }) {
  const meta = PRESENCE_META[status] || PRESENCE_META.offline;
  return (
    <span
      title={detail || meta.label}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap',
        meta.pillClass,
        className
      )}
    >
      <span className={cn('size-1.5 rounded-full shrink-0', meta.dotClass)} />
      {meta.label}
    </span>
  );
}

export default PresenceBadge;
