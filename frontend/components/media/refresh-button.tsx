'use client';
import { Button } from '@/components/arc/button/button';
import { RefreshGlyph, useWorkPhase } from '@/components/motion/glyphs';
import { TextMorph } from '@/components/motion/text-morph';

/** `eager` marks a refresh worth pressing now, in the button itself so that nothing on the page has to move to say so. */
export function RefreshButton({ busy, onClick, label = 'New picks', working = 'Choosing', done = 'Ready', eager = false }: { busy: boolean; onClick: () => void; label?: string; working?: string; done?: string; eager?: boolean }) {
  const [phase, setPhase] = useWorkPhase(busy);
  return (
    <Button variant={eager && phase === 'idle' ? 'primary' : 'secondary'} aria-busy={phase === 'working' || undefined} onClick={() => phase === 'idle' && onClick()}>
      <RefreshGlyph phase={phase} onSettled={() => setPhase('done')} />
      <TextMorph text={phase === 'idle' ? label : phase === 'done' ? done : working} />
    </Button>
  );
}
