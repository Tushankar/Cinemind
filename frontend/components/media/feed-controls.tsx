'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Pacing, TasteProfileDto } from '@shared/contracts';
import { MorphSelect } from '@/components/arc/morph-select/morph-select';
import { post } from '@/lib/api';
import { useProfile } from '@/lib/queries';

const LISTS = [{ value: 'for-you', label: 'Top picks' }, { value: 'hidden-gems', label: 'Hidden gems' }];
const TYPES = [{ value: 'all', label: 'Any type' }, { value: 'movie', label: 'Films' }, { value: 'series', label: 'Series' }];
const ANY = 'any';
const MOODS: { value: string; label: string; pacing: Pacing | null }[] = [
  { value: ANY, label: 'Any mood', pacing: null },
  { value: 'Something gripping', label: 'Something gripping', pacing: 'fast_paced' },
  { value: 'Take it slow', label: 'Take it slow', pacing: 'slow_burn' },
  { value: 'An easy evening', label: 'An easy evening', pacing: 'moderate' },
];

/** What kind of list, what kind of title, and tonight's mood. A mood steers this evening only and is never learned from. */
export function FeedControls({ list, type, onList, onType }: { list: string; type: string; onList: (v: string) => void; onType: (v: string) => void }) {
  const { data } = useProfile();
  const qc = useQueryClient();
  const mood = useMutation({
    mutationFn: (value: string) => post<TasteProfileDto>('/taste/mood', value === ANY ? { clear: true } : { text: value, pacing: MOODS.find((m) => m.value === value)?.pacing ?? null, hours: 6 }),
    onSuccess: (profile) => {
      qc.setQueryData(['profile'], profile);
      void qc.invalidateQueries({ queryKey: ['feed'] });
    },
  });
  const current = data?.mood?.text ?? ANY;
  // A mood set in words, by the assistant for example, is not one of the presets but still has to show.
  const moods = MOODS.some((m) => m.value === current) ? MOODS : [...MOODS, { value: current, label: current, pacing: null }];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <MorphSelect hideLabel label="List" items={LISTS} value={list} onValueChange={onList} panelWidth={190} />
      <MorphSelect hideLabel label="Type" items={TYPES} value={type} onValueChange={onType} panelWidth={190} />
      <MorphSelect hideLabel label="Tonight" items={moods.map(({ value, label }) => ({ value, label }))} value={mood.isPending ? mood.variables : current} onValueChange={(v) => mood.mutate(v)} panelWidth={210} />
    </div>
  );
}
