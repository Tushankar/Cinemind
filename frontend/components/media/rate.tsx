'use client';
import type { MediaCardDto } from '@shared/contracts';
import { Rating } from '@/components/arc/rating/rating';
import { useTitleActions } from '@/lib/actions';
import { useUserState } from '@/lib/user-state';

/** Five stars in halves, which is the 1 to 10 the learning engine uses. */
export function Rate({ media, size = 'md', label = 'Your rating' }: { media: MediaCardDto; size?: 'sm' | 'md' | 'lg'; label?: string }) {
  const { rating } = useUserState(media);
  const { rate } = useTitleActions();
  return <Rating label={label} size={size} allowHalf value={(rating ?? 0) / 2} emptyLabel="Not rated" format={(v) => `${v * 2} out of 10`} onChange={(v) => void rate(media, v * 2)} />;
}
