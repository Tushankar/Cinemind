import { env } from '../../../config/env.js';
import type { RatingsDto } from '../../../shared/contracts.js';
import { HttpClient } from '../../../utils/http.js';

/** Optional. Supplies IMDb, Rotten Tomatoes and Metacritic scores, stored separately from TMDB's. */
export class OmdbProvider {
  private readonly http = new HttpClient({ name: 'OMDb', concurrency: 2 });

  isConfigured(): boolean {
    return Boolean(env().OMDB_API_KEY);
  }

  async ratings(imdbId: string): Promise<RatingsDto> {
    const key = env().OMDB_API_KEY;
    if (!key) return {};
    const url = new URL(env().OMDB_API_URL);
    url.searchParams.set('i', imdbId);
    url.searchParams.set('apikey', key);
    const r = await this.http.getJson<{
      Response: string;
      imdbRating?: string;
      imdbVotes?: string;
      Metascore?: string;
      Ratings?: { Source: string; Value: string }[];
    }>(url);
    if (r.Response !== 'True') return {};
    const out: RatingsDto = {};
    const average = Number(r.imdbRating);
    const voteCount = Number(r.imdbVotes?.replace(/,/g, ''));
    if (average > 0 && voteCount > 0) out.imdb = { average, voteCount };
    const rt = r.Ratings?.find((x) => x.Source === 'Rotten Tomatoes')?.Value.match(/^(\d+)%$/)?.[1];
    if (rt) out.rottenTomatoes = { criticsScore: Number(rt) };
    if (Number(r.Metascore) > 0) out.metacritic = { score: Number(r.Metascore) };
    return out;
  }
}
