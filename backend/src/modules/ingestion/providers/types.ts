import type { DataSource, MediaType, RatingsDto } from '../../../shared/contracts.js';
import type { SourcedFields } from '../../catalogue/models.js';

export interface ExternalIds {
  tmdbId?: number;
  imdbId?: string;
  wikidataId?: string;
}
export interface NormalizedTitle {
  source: DataSource;
  mediaType: MediaType;
  externalIds: ExternalIds;
  fields: Partial<SourcedFields>;
  genres: { slug: string; name: string }[];
  keywords: string[];
  ratings: RatingsDto;
  isAdult: boolean;
  detailLevel: 'summary' | 'full';
  /** Wikimedia only. */
  open?: { articleUrl: string | null; sitelinks: number };
  seasons?: { seasonNumber: number; name: string; overview: string; episodeCount: number; airDate: Date | null }[];
}

export interface DiscoverQuery {
  mediaType: MediaType;
  country?: string;
  /** well_known favours fame, hidden_gems deliberately avoids it. */
  tier: 'well_known' | 'hidden_gems';
  limit: number;
}

export interface MetadataProvider {
  readonly name: DataSource;
  isConfigured(): boolean;
  search(query: string, mediaType: MediaType | null, limit: number): Promise<NormalizedTitle[]>;
  getTitle(mediaType: MediaType, ids: ExternalIds): Promise<NormalizedTitle | null>;
  discover(query: DiscoverQuery): Promise<NormalizedTitle[]>;
}
