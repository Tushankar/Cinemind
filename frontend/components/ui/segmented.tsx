'use client';
import { ToggleGroup } from 'radix-ui';
import { cn } from '@/lib/cn';
import { Liquid } from '../glass/liquid';

/** One of a few, always visible. The lens can be tapped across or dragged. */
export function Segmented<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; className?: string }) {
  return (
    <Liquid kind="button" active={value} swell={4} onDrop={(v) => onChange(v as T)} className={cn('inline-flex max-w-full p-1', className)}>
      <ToggleGroup.Root type="single" aria-label={label} value={value} onValueChange={(v) => v && onChange(v as T)} className="relative z-1 flex max-w-full overflow-x-auto rounded-full [scrollbar-width:none]">
        {options.map((o) => (
          <ToggleGroup.Item key={o.value} value={o.value} data-liquid={o.value} className="h-10 shrink-0 rounded-full px-4 text-[length:var(--text-sm)] font-medium text-secondary hover:text-foreground focus-visible:-outline-offset-2 data-lit:text-foreground pointer-coarse:h-11">
            {o.label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </Liquid>
  );
}
