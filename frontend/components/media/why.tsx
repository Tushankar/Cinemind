import Link from 'next/link';
import type { RecommendationDto, TitleRef } from '@shared/contracts';
import { titleHref } from '@/lib/format';

const TitleLink = ({ title }: { title: TitleRef }) => <Link className="link" href={titleHref({ mediaType: title.mediaType, id: title.mediaId })}>{title.title}</Link>;

/** Turns the first mention of each known title into a link to it. */
export function LinkedText({ text, titles }: { text: string; titles: TitleRef[] }) {
  const t = [...titles].sort((a, b) => b.title.length - a.title.length).find((x) => text.includes(x.title));
  if (!t) return text;
  const at = text.indexOf(t.title);
  const rest = titles.filter((x) => x !== t);
  return <><LinkedText text={text.slice(0, at)} titles={rest} /><TitleLink title={t} /><LinkedText text={text.slice(at + t.title.length)} titles={rest} /></>;
}

/** Why this title, in terms of what the viewer liked. The score names the titles, so they are always real. */
export function Why({ explanation: { text, caveat, basedOn = [] }, lead }: Pick<RecommendationDto, 'explanation'> & { lead?: string | false }) {
  const unnamed = basedOn.filter((t) => !text.includes(t.title));
  return (
    <>
      <p className="text-secondary">{lead && <span className="font-medium text-accent">{lead} </span>}<LinkedText text={text} titles={basedOn} /></p>
      {unnamed.length > 0 && (
        <p className="mt-1 text-[length:var(--text-sm)] text-quiet">
          Because of {unnamed.slice(0, 2).map((t, i) => <span key={t.mediaId}>{i > 0 && ' and '}<TitleLink title={t} /></span>)}
        </p>
      )}
      {caveat && <p className="mt-1 text-[length:var(--text-sm)] text-quiet">{caveat}</p>}
    </>
  );
}
