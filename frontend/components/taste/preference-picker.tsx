'use client';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { CheckIcon, HideIcon, SearchIcon } from '@/components/icons';
import { cn } from '@/lib/cn';
import { Segmented } from '../ui/segmented';

export interface Choices {
  love: string[];
  hide: string[];
}
export interface PickerOption {
  key: string;
  label: string;
  count?: number;
}
type Mode = 'love' | 'hide';
const MODES = [{ value: 'love', label: 'I enjoy' }, { value: 'hide', label: 'Never show me' }] as const;

/** Moves one key between enjoyed, hidden and neither. The two lists can never share a key. */
export function toggleChoice(value: Choices, key: string, mode: Mode): Choices {
  const on = value[mode].includes(key);
  const without = (xs: string[]) => xs.filter((x) => x !== key);
  const next = { love: without(value.love), hide: without(value.hide) };
  return on ? next : { ...next, [mode]: [...next[mode], key] };
}

/**
 * One control for "more of this" and "none of this", used in onboarding and again under Taste.
 * The mode is a visible switch, because a chip that cycles through three states hides two of them.
 */
export function PreferencePicker({ noun, options, value, onChange, visible = 24, disabled = false }: { noun: string; options: PickerOption[]; value: Choices; onChange: (value: Choices, key: string) => void; visible?: number; disabled?: boolean }) {
  const [mode, setMode] = useState<Mode>('love');
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const chosen = (k: string) => value.love.includes(k) || value.hide.includes(k);
  const wanted = find.trim().toLocaleLowerCase();
  const shown = wanted ? options.filter((o) => o.label.toLocaleLowerCase().includes(wanted)) : all ? options : options.filter((o, i) => i < visible || chosen(o.key));
  const more = options.length - shown.length;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label={`What to do with each ${noun}`} value={mode} options={MODES} onChange={setMode} />
        {options.length > visible && (
          <label className="relative min-w-44 flex-1 sm:max-w-64">
            <span className="sr-only">Find a {noun}</span>
            <SearchIcon aria-hidden size={18} className="absolute top-1/2 left-3.5 -translate-y-1/2 text-quiet" />
            <input type="search" className="field rounded-full pl-10" placeholder={`Find a ${noun}`} value={find} onChange={(e) => setFind(e.target.value)} />
          </label>
        )}
      </div>
      <ul className="mt-5 flex list-none flex-wrap gap-2.5" aria-label={mode === 'love' ? `Choose what you enjoy` : `Choose what to hide`}>
        {shown.map((o) => {
          const love = value.love.includes(o.key);
          const hide = value.hide.includes(o.key);
          return (
            <li key={o.key}>
              <motion.button
                type="button"
                disabled={disabled}
                aria-pressed={mode === 'love' ? love : hide}
                aria-label={`${o.label}${love ? ', enjoyed' : hide ? ', hidden' : ''}`}
                whileTap={{ scale: 1.06 }}
                onClick={() => onChange(toggleChoice(value, o.key, mode), o.key)}
                className={cn(
                  'flex min-h-11 items-center gap-2 rounded-full px-4 text-[length:var(--text-sm)] font-medium transition-colors',
                  love && 'bg-accent text-accent-foreground shadow-(--glass-amber-body)',
                  hide && 'text-quiet line-through inset-ring inset-ring-(--glass-edge)',
                  !love && !hide && 'glass text-foreground',
                )}
              >
                <AnimatePresence initial={false} mode="popLayout">
                  {(love || hide) && (
                    <motion.span key={love ? 'love' : 'hide'} aria-hidden initial={{ opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.4 }} transition={{ type: 'spring', visualDuration: 0.22, bounce: 0.35 }}>
                      {love ? <CheckIcon size={16} weight="bold" /> : <HideIcon size={17} />}
                    </motion.span>
                  )}
                </AnimatePresence>
                {o.label}
              </motion.button>
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="text-quiet">Nothing matches &ldquo;{find}&rdquo;.</p>}
      {!wanted && more > 0 && <button type="button" onClick={() => setAll(true)} className="link mt-4 min-h-11 text-[length:var(--text-sm)] text-secondary">Show {more} more</button>}
    </div>
  );
}
