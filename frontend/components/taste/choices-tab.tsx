'use client';
import { useState, type ReactNode } from 'react';
import type { FacetDto, Pacing, PreferenceGroupName, TasteProfileDto } from '@shared/contracts';
import { ChipGroup } from '@/components/arc/chip-group/chip-group';
import { MorphSelect } from '@/components/arc/morph-select/morph-select';
import { useToastStack } from '@/components/arc/toast-stack/toast-stack';
import { useEditProfile, useFacets, type ProfilePatch } from '@/lib/queries';
import { BesideArtwork } from '../media/artwork';
import { ENJOYABLE, PACES } from '../onboarding/story-options';
import { Segmented } from '../ui/segmented';
import { Bone, ErrorState } from '../ui/state';
import { PacePicker } from './pace-picker';
import { PreferencePicker, type Choices } from './preference-picker';

const LISTS = { genre: 'genres', language: 'languages', country: 'countries' } as const;
const STATED = 0.6;
/** From here on a preference reads as "I enjoy this", whether it was chosen or learned. */
const ENJOYED = 0.35;

const enjoyed = (p: TasteProfileDto, group: PreferenceGroupName) => p.preferences.filter((x) => x.group === group && x.affinity >= ENJOYED && x.confidence >= 0.2).map((x) => x.key);

/** The onboarding answers, editable for good. Each tap is saved as it is made. */
export function ChoicesTab({ profile }: { profile: TasteProfileDto }) {
  const { data: facets, error, refetch } = useFacets();
  const edit = useEditProfile();
  const { toast } = useToastStack();
  const save = (patch: ProfilePatch, revert: () => void) =>
    edit.mutate(patch, {
      onError: (e) => {
        revert();
        toast({ type: 'error', title: 'That was not saved', description: e.message });
      },
    });
  const [pace, setPace] = useState<Pacing | null>(() => PACES.find((x) => enjoyed(profile, 'pacing').includes(x.value))?.value ?? null);
  const [traits, setTraits] = useState(() => enjoyed(profile, 'trait'));
  const [max, setMax] = useState(profile.runtime.max);
  const [gems, setGems] = useState(profile.hiddenGemAffinity > 0.2 ? 'gems' : profile.hiddenGemAffinity < -0.2 ? 'known' : 'mix');

  if (error && !facets) return <ErrorState error={error} retry={() => void refetch()} />;
  return (
    <BesideArtwork from={18}>
      <div className="max-w-[58rem] space-y-14">
        <p aria-live="polite" className="sr-only">{edit.isPending ? 'Saving' : edit.isSuccess ? 'Saved' : ''}</p>
        {([['language', 'Languages', 'Hide a language and it disappears from every list: films, series, picks and the assistant. Searching for a title by name still finds it.'], ['genre', 'Genres', 'What you enjoy is ranked higher. What you hide is never suggested.'], ['country', 'Countries', 'Where a story comes from, whatever language it is in.']] as const).map(([group, title, note]) => (
          <Block key={group} title={title} note={note}>{facets ? <Lists group={group} options={facets[LISTS[group]]} profile={profile} save={save} /> : <Bone className="h-40" />}</Block>
        ))}
        <Block title="Pace" note="The rhythm you settle into most happily.">
          <PacePicker hidden={profile.exclusions} value={pace} onChange={(next) => {
            const was = pace;
            setPace(next);
            save({ set: [...(was ? [{ group: 'pacing', key: was, affinity: null }] : []), ...(next ? [{ group: 'pacing', key: next, affinity: STATED }] : [])] }, () => setPace(was));
          }} />
        </Block>
        <Block title="Storytelling" note="What a story does, rather than what it is about.">
          <ChipGroup className="chips-large" label="Storytelling you enjoy" options={ENJOYABLE} value={traits} onValueChange={(next) => {
            const was = traits;
            setTraits(next);
            save({ set: [...next.filter((k) => !was.includes(k)).map((key) => ({ group: 'trait', key, affinity: STATED })), ...was.filter((k) => !next.includes(k)).map((key) => ({ group: 'trait', key, affinity: null }))] }, () => setTraits(was));
          }} />
        </Block>
        <div className="grid gap-14 sm:grid-cols-2">
          <Block title="Longest film" note="Longer films are ranked lower, not hidden.">
            <MorphSelect hideLabel label="Longest film" value={String(max ?? 'any')} items={[{ value: 'any', label: 'Any length' }, ...[...new Set([90, 105, 120, 150, 180, ...(max ? [max] : [])])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: `Up to ${m} minutes` }))]} onValueChange={(v) => {
              const was = max;
              const next = v === 'any' ? null : Number(v);
              setMax(next);
              save({ runtime: { max: next } }, () => setMax(was));
            }} />
          </Block>
          <Block title="Famous or unknown" note="How far off the beaten track your picks should go.">
            <Segmented label="Famous or unknown" value={gems} options={[{ value: 'known', label: 'Well known' }, { value: 'mix', label: 'A mix' }, { value: 'gems', label: 'Hidden gems' }]} onChange={(v) => {
              const was = gems;
              setGems(v);
              save({ hiddenGemAffinity: { known: -0.6, mix: 0, gems: 0.7 }[v] ?? 0 }, () => setGems(was));
            }} />
          </Block>
        </div>
      </div>
    </BesideArtwork>
  );
}

const Block = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <section>
    <h2 className="text-[length:var(--text-xl)]">{title}</h2>
    <p className="mt-1 mb-5 max-w-[60ch] text-[length:var(--text-sm)] text-quiet">{note}</p>
    {children}
  </section>
);

/** Shows the tap at once and sends only what changed, so quick taps in a row never undo each other. */
function Lists({ group, options, profile, save }: { group: keyof typeof LISTS; options: FacetDto[]; profile: TasteProfileDto; save: (patch: ProfilePatch, revert: () => void) => void }) {
  const field = LISTS[group];
  const [value, setValue] = useState<Choices>(() => {
    const hide = profile.exclusions[field];
    return { love: enjoyed(profile, group).filter((k) => !hide.includes(k)), hide };
  });
  return (
    <PreferencePicker
      noun={group}
      options={options}
      value={value}
      visible={18}
      onChange={(next, key) => {
        const was = value;
        setValue(next);
        const love = next.love.includes(key);
        save(
          {
            ...(love !== was.love.includes(key) && { set: [{ group, key, affinity: love ? STATED : null }] }),
            ...(next.hide.includes(key) !== was.hide.includes(key) && { exclusions: { [field]: next.hide } }),
          },
          () => setValue(was),
        );
      }}
    />
  );
}
