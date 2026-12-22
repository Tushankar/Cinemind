import type { MediaCardDto } from '@shared/contracts';
import { facts } from '../media/media-card';
import { Poster } from '../media/poster';

export function DeckCard({ media }: { media: MediaCardDto }) {
  return (
    <div className="flex h-full flex-col">
      <Poster title={media.title} path={media.posterPath} mediaType={media.mediaType} sizes="272px" priority className="pointer-events-none rounded-none" />
      <div className="flex min-h-0 flex-1 flex-col justify-center px-4 transition-opacity duration-200 in-data-behind:opacity-0">
        <p dir="auto" className="truncate font-semibold">{media.title}</p>
        <p className="truncate text-[length:var(--text-sm)] text-quiet">{facts(media)}</p>
      </div>
    </div>
  );
}
