'use client';
import { motion } from 'motion/react';
import { TextMorph } from '@/components/motion/text-morph';
import { cn } from '@/lib/cn';

export const MIN_PASSWORD = 10;
const COMMON = /password|qwerty|letmein|welcome|iloveyou|12345|abc123|cinemind/i;

/** Length counts most, as it does against guessing. Runs entirely on this device. */
export function passwordStrength(p: string): { level: 0 | 1 | 2 | 3 | 4; label: string } {
  const length = [...p].length;
  if (!length) return { level: 0, label: `At least ${MIN_PASSWORD} characters. Longer is stronger.` };
  if (length < MIN_PASSWORD) return { level: 1, label: `${MIN_PASSWORD - length} more to go` };
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((r) => r.test(p)).length;
  if (new Set(p).size < 5 || (COMMON.test(p) && length < 18)) return { level: 1, label: 'Too easy to guess' };
  const score = (length >= 14 ? 1 : 0) + (length >= 18 ? 1 : 0) + (kinds >= 3 ? 1 : 0);
  return score >= 2 ? { level: 4, label: 'Strong' } : score === 1 ? { level: 3, label: 'Good' } : { level: 2, label: 'Fair. Longer is stronger' };
}

const TONE = ['bg-muted', 'bg-danger', 'bg-accent', 'bg-success', 'bg-success'];
/** Four steps that fill as a new password gets harder to guess, after the meter in Arc. */
export function PasswordMeter({ password, id }: { password: string; id: string }) {
  const { level, label } = passwordStrength(password);
  return (
    <div>
      <div aria-hidden className="flex gap-1.5">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className="h-1 flex-1 overflow-hidden rounded-full bg-(--glass-lens)">
            <motion.span className={cn('block size-full origin-left rounded-full transition-colors duration-300', TONE[level])} initial={false} animate={{ scaleX: step <= level ? 1 : 0 }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0, delay: step <= level ? step * 0.03 : 0 }} />
          </span>
        ))}
      </div>
      <p id={id} className="mt-2 font-normal text-quiet"><TextMorph text={label} /></p>
    </div>
  );
}
