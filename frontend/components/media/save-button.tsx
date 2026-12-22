'use client';
import type { MediaCardDto } from '@shared/contracts';
import { Button, type ButtonSize } from '@/components/arc/button/button';
import { SaveGlyph } from '@/components/motion/glyphs';
import { TextMorph } from '@/components/motion/text-morph';
import { useTitleActions } from '@/lib/actions';
import { useUserState } from '@/lib/user-state';

export function SaveButton({ media, source = 'manual', size = 'lg' }: { media: MediaCardDto; source?: 'manual' | 'assistant' | 'for_you'; size?: ButtonSize }) {
  const { inWatchlist } = useUserState(media);
  const { save } = useTitleActions();
  return (
    <Button size={size} variant="secondary" aria-pressed={inWatchlist} aria-label={`Save ${media.title}`} onClick={() => void save(media, !inWatchlist, source)}>
      <SaveGlyph on={inWatchlist} size={20} />
      <TextMorph text={inWatchlist ? 'Saved' : 'Save'} />
    </Button>
  );
}
