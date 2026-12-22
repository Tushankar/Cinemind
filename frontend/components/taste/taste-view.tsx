'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/arc/tabs/tabs';
import type { TasteProfileDto } from '@shared/contracts';
import { inclination, leadingWith, list, plural } from '@/lib/format';
import { useAnalytics, useProfile } from '@/lib/queries';
import { Poster } from '../media/poster';
import { Bone, ErrorState, PageHeading } from '../ui/state';
import { ChoicesTab } from './choices-tab';
import { LearningTab } from './learning-tab';
import { OverviewTab } from './overview-tab';
import { TeachTab } from './teach-tab';

const TABS = [{ value: 'overview', label: 'What I like' }, { value: 'choices', label: 'My choices' }, { value: 'teach', label: 'Teach it more' }, { value: 'log', label: 'What it learned' }] as const;

function headline(p: TasteProfileDto): string {
  const words = leadingWith(p.preferences.filter((x) => x.affinity > 0.1 && x.group !== 'format').sort((a, b) => b.affinity * b.confidence - a.affinity * a.confidence), 2);
  return words.length ? `You lean towards ${list(words.map(inclination))}` : 'Your taste';
}
function basis({ stats: s, version }: TasteProfileDto): string {
  const parts = [s.ratings && plural(s.ratings, 'rating'), s.likes && plural(s.likes, 'like'), s.dislikes && plural(s.dislikes, 'dislike'), s.completions && plural(s.completions, 'finished title')].filter((x): x is string => !!x);
  if (parts.length) return `Learned from ${list(parts)}. Nothing here is fixed, and you can correct any of it.`;
  return version ? 'Based only on what you chose so far. Ratings will sharpen it.' : 'Nothing learned yet. Rate a few titles, or choose what you enjoy.';
}

export function TasteView() {
  const { data, error, refetch } = useProfile();
  const { data: seen } = useAnalytics();
  const loved = (seen?.films ?? []).filter((f) => f.liked && f.posterPath).slice(0, 5);
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const tab = TABS.find((t) => t.value === params.get('tab'))?.value ?? 'overview';
  if (error && !data) return <div className="page"><ErrorState error={error} retry={() => void refetch()} /></div>;
  return (
    <div className="page relative">
      {/* Their own favourites, beside the sentence those favourites wrote. */}
      {tab === 'overview' && loved.length > 2 && (
        <div aria-hidden inert className="fade pointer-events-none absolute top-10 right-(--gutter) hidden lg:flex">
          {loved.map((f, i) => <div key={f.id} className="-ml-10 w-34 rounded-poster shadow-(--shadow-floating) first:ml-0" style={{ zIndex: loved.length - i, rotate: `${(i - (loved.length - 1) / 2) * 3}deg`, translate: `0 ${Math.abs(i - (loved.length - 1) / 2) * 7}px` }}><Poster title={f.title} path={f.posterPath} mediaType={f.mediaType} sizes="136px" /></div>)}
        </div>
      )}
      {data ? <PageHeading title={headline(data)}>{basis(data)}</PageHeading> : <div role="status" aria-label="Loading your taste" className="space-y-4 pt-12 pb-6"><Bone className="h-10 w-2/3" /><Bone className="h-4 w-1/2" /></div>}
      <Tabs value={tab} onValueChange={(v) => router.replace(v === 'overview' ? path : `${path}?tab=${v}`, { scroll: false })}>
        <div className="scroll-strip pb-8"><TabsList aria-label="Taste">{TABS.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}</TabsList></div>
        {data && (
          <>
            <TabsContent value="overview"><OverviewTab profile={data} /></TabsContent>
            <TabsContent value="choices"><ChoicesTab profile={data} /></TabsContent>
            <TabsContent value="teach"><TeachTab profile={data} /></TabsContent>
            <TabsContent value="log"><LearningTab /></TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
