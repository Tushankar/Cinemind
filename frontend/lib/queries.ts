'use client';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AnalyticsDto, AssistantMessageDto, AuthOptionsDto, ConversationDto, DiscoverSectionDto, EvaluationDto, FacetsDto, FeedbackEntryDto, HealthDto, HistoryItemDto,
  LearningEntryDto, MediaCardDto, MediaDetailDto, MediaType, PaceExamplesDto, RecommendationHistoryDto, RecommendationSetDto, SearchResultDto, SeasonDto, TasteProfileDto, UserDto, WatchlistItemDto,
} from '@shared/contracts';
import { useDebounced } from '@/hooks/use-debounced';
import { call, get, newKey, patch, post, query } from './api';

const MINUTE = 60_000;

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: ({ signal }) => get<UserDto>('/auth/me', signal), staleTime: 10 * MINUTE, retry: false });
export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: ({ signal }) => get<HealthDto>('/health', signal), staleTime: 5 * MINUTE });
export const useProfile = () => useQuery({ queryKey: ['profile'], queryFn: ({ signal }) => get<TasteProfileDto>('/taste/profile', signal), staleTime: MINUTE });
export const useAnalytics = () => useQuery({ queryKey: ['analytics'], queryFn: ({ signal }) => get<AnalyticsDto>('/taste/analytics', signal) });
export const useEvaluation = (enabled: boolean) => useQuery({ queryKey: ['evaluation'], queryFn: ({ signal }) => get<EvaluationDto>('/recommendations/evaluation', signal), enabled, staleTime: MINUTE });

/** Poster paths for the sign-in page, which has no account to ask as. */
export const usePosterWall = () => useQuery({ queryKey: ['posters'], queryFn: ({ signal }) => get<string[]>('/posters', signal), staleTime: Infinity, retry: false });
export const useAuthOptions = () => useQuery({ queryKey: ['auth-options'], queryFn: ({ signal }) => get<AuthOptionsDto>('/auth/options', signal), staleTime: Infinity, retry: false });
export const useDiscover = () => useQuery({ queryKey: ['discover'], queryFn: ({ signal }) => get<DiscoverSectionDto[]>('/discover', signal), staleTime: 10 * MINUTE });
export const useFacets = () => useQuery({ queryKey: ['facets'], queryFn: ({ signal }) => get<FacetsDto>('/discover/facets', signal), staleTime: 10 * MINUTE });

/** Pages of any list endpoint that reports a total. */
function usePages<T>(key: readonly unknown[], path: (page: number) => string, size: number, enabled = true) {
  return useInfiniteQuery({
    queryKey: key,
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => call<T[]>(path(pageParam), { signal }),
    getNextPageParam: (last, _all, page) => (page * size < (last.meta?.total ?? 0) ? page + 1 : undefined),
    placeholderData: keepPreviousData,
    select: (d) => ({ items: d.pages.flatMap((p) => p.data), total: d.pages[0]?.meta?.total ?? 0 }),
  });
}

export interface ExploreFilters {
  mediaType: string;
  genres: string[];
  countries: string[];
  languages: string[];
  traits: string[];
  yearFrom: string;
  yearTo: string;
  runtimeMax: string;
  minRating: string;
  sort: string;
  /** Empty follows the setting. */
  includeWatched: string;
}
export const useExplore = (f: ExploreFilters) => usePages<MediaCardDto>(['explore', f], (page) => `/discover/explore${query({ ...f, page, limit: 30 })}`, 30);
export const useHistory = (filter: { status?: string; rated?: boolean }) => usePages<HistoryItemDto>(['history', filter], (page) => `/history${query({ ...filter, page, limit: 24 })}`, 24);
export const useLearning = () => usePages<LearningEntryDto>(['learning'], (page) => `/taste/history${query({ page, limit: 20 })}`, 20);
export const useFeedbackLog = () => usePages<FeedbackEntryDto>(['feedback'], (page) => `/feedback${query({ page, limit: 30 })}`, 30);
export const useRecommendationLog = () => usePages<RecommendationHistoryDto>(['recommendation-log'], (page) => `/recommendations/history${query({ page, limit: 10 })}`, 10);
export const useWatchlist = (params: { mediaType?: string; sort: string }) => useQuery({ queryKey: ['watchlist', params], queryFn: ({ signal }) => get<WatchlistItemDto[]>(`/watchlist${query(params)}`, signal), placeholderData: keepPreviousData });

type Reach = 'catalogue' | 'wide' | 'submit';
const useSearch = (q: string, mediaType: string, reach: Reach, enabled: boolean) =>
  useQuery({
    queryKey: ['search', q, mediaType, reach],
    enabled,
    queryFn: async ({ signal }) => {
      const r = await call<SearchResultDto>(`/search${query({ q, mediaType, ...(reach !== 'catalogue' && { [reach]: true }), limit: 36 })}`, { signal });
      return { ...r.data, total: r.meta?.total ?? r.data.items.length };
    },
    placeholderData: keepPreviousData,
    staleTime: MINUTE,
  });

/** Fewer matches than this and the search goes on beyond the catalogue. */
const FEW = 12;
/**
 * Finds titles by name as someone types. The catalogue answers at once. If it has little to show when the typing
 * pauses, the search looks further by itself. Submitting asks every source, including the slow ones.
 */
export function useFindTitles(text: string, mediaType: string, submitted = '') {
  const typed = text.trim();
  const live = submitted !== '' && submitted === typed;
  const settled = useDebounced(typed, 220);
  const paused = useDebounced(typed, 600);
  const q = live ? typed : settled;
  const near = useSearch(q, mediaType, 'catalogue', q.length > 0);
  const known = near.data && !near.isPlaceholderData ? near.data : undefined;
  const goFurther = q.length > 1 && (live || (known !== undefined && known.total < FEW));
  const far = useSearch(q, mediaType, live ? 'submit' : 'wide', goFurther && paused === q);
  const found = goFurther && far.data && !far.isPlaceholderData ? far.data : undefined;
  return {
    q,
    live,
    data: found ?? near.data,
    /** The titles shown still belong to the previous words. */
    stale: !found && near.isPlaceholderData,
    /** More may be on its way. */
    looking: goFurther && !found && !far.isError,
    error: near.error,
    retry: () => void near.refetch(),
  };
}

const base = (type: MediaType) => (type === 'movie' ? 'movies' : 'series');
export const useTitle = (type: MediaType, id: string) =>
  useQuery({
    queryKey: ['title', type, id],
    queryFn: ({ signal }) => get<MediaDetailDto>(`/${base(type)}/${id}`, signal),
    staleTime: MINUTE,
    // Fuller details are fetched in the background on first view. Look again shortly, a few times at most.
    refetchInterval: (q) => (q.state.data?.refreshing && q.state.dataUpdateCount < 5 ? 4_000 : false),
  });
export const useSimilar = (type: MediaType, id: string) => useQuery({ queryKey: ['similar', type, id], queryFn: ({ signal }) => get<RecommendationSetDto>(`/${base(type)}/${id}/similar`, signal), staleTime: 10 * MINUTE });
export const useSeason = (id: string, n: number, enabled: boolean) => useQuery({ queryKey: ['season', id, n], enabled, retry: false, queryFn: ({ signal }) => get<SeasonDto>(`/series/${id}/seasons/${n}`, signal), staleTime: 60 * MINUTE });

export interface FeedOptions {
  source: 'for-you' | 'hidden-gems';
  mediaType: string;
  explain: boolean;
}
const feedPath = (o: FeedOptions, refresh: boolean) => `/recommendations/${o.source}${query({ mediaType: o.mediaType, limit: 20, explain: o.explain, refresh })}`;
export const useFeed = (o: FeedOptions) => useQuery({ queryKey: ['feed', o], queryFn: ({ signal }) => get<RecommendationSetDto>(feedPath(o, false), signal), staleTime: Infinity, placeholderData: keepPreviousData });
export function useRefreshFeed(o: FeedOptions) {
  const qc = useQueryClient();
  /** `true` asks for different titles. `false` ranks again with what has been learned since, and may keep good ones. */
  return useMutation({ mutationFn: (different: boolean) => get<RecommendationSetDto>(feedPath(o, different)), onSuccess: (set) => qc.setQueryData(['feed', o], set) });
}

export const useConversations = () => useQuery({ queryKey: ['conversations'], queryFn: ({ signal }) => get<Omit<ConversationDto, 'messages'>[]>('/assistant/conversations', signal) });
export const useConversation = (id: string | null) => useQuery({ queryKey: ['conversation', id], enabled: id !== null, queryFn: ({ signal }) => get<ConversationDto>(`/assistant/conversations/${id}`, signal), staleTime: Infinity });
export const askAssistant = (id: string, content: string) => post<AssistantMessageDto[]>(`/assistant/conversations/${id}/messages`, { content });

export interface OnboardingPicks {
  genres: string[];
  languages: string[];
  excludeLanguages: string[];
}
export const useOnboardingTitles = (q: OnboardingPicks, enabled: boolean) =>
  useQuery({ queryKey: ['onboarding', q], enabled, queryFn: ({ signal }) => get<MediaCardDto[]>(`/onboarding/candidates${query({ ...q })}`, signal), staleTime: Infinity });

export const usePaceExamples = () => useQuery({ queryKey: ['paces'], queryFn: ({ signal }) => get<PaceExamplesDto>('/onboarding/paces', signal), staleTime: Infinity });

export type ProfilePatch = {
  set?: { group: string; key: string; affinity?: number | null; locked?: boolean }[];
  exclusions?: Partial<TasteProfileDto['exclusions']>;
  runtime?: { min?: number | null; max?: number | null };
  hiddenGemAffinity?: number;
};
/** Lists that must follow a change of taste or of what is hidden. */
const AFTER_EXCLUSION = ['discover', 'explore', 'feed', 'similar'];
export function useEditProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ProfilePatch) => patch<TasteProfileDto>('/taste/profile', { idempotencyKey: newKey(), ...body }),
    onSuccess: (profile, body) => {
      qc.setQueryData(['profile'], profile);
      for (const key of ['learning', 'analytics', ...(body.exclusions ? AFTER_EXCLUSION : [])]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}
export function useEditMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: object) => patch<UserDto>('/auth/me', body),
    onSuccess: (me) => {
      qc.setQueryData(['me'], me);
      for (const key of AFTER_EXCLUSION) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}
