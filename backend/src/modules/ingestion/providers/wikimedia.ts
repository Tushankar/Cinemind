import { env } from '../../../config/env.js';
import type { MediaType, RatingsDto } from '../../../shared/contracts.js';
import { HttpClient } from '../../../utils/http.js';
import { chunk, unique } from '../../../utils/misc.js';
import type { SeriesInfo, SourcedFields } from '../../catalogue/models.js';
import { genresFromCategories, themesFromCategories, toGenres } from '../normalize.js';
import type { DiscoverQuery, ExternalIds, MetadataProvider, NormalizedTitle } from './types.js';

const FILM_TYPES = ['Q11424', 'Q24869', 'Q202866', 'Q29168811', 'Q20650540', 'Q506240', 'Q93204', 'Q226730'];
const SERIES_TYPES = ['Q5398426', 'Q1259759', 'Q581714', 'Q117467246', 'Q63952888', 'Q15416'];
const MINISERIES = 'Q1259759';
const DOCUMENTARY_FILM = 'Q93204';
const ANIMATED = new Set(['Q202866', 'Q29168811', 'Q20650540', 'Q581714', 'Q117467246', 'Q63952888']);

/** States that no longer exist have no current ISO code on Wikidata. */
const HISTORIC_COUNTRIES: Record<string, string> = { Q15180: 'SU', Q33946: 'CS', Q36704: 'YU', Q713750: 'DE', Q16957: 'DD' };
const LANGUAGE_CODES: Record<string, string> = { cmn: 'zh', cn: 'yue', nb: 'no', nn: 'no' };

interface Claim {
  rank: 'preferred' | 'normal' | 'deprecated';
  mainsnak: { datavalue?: { value: unknown } };
  qualifiers?: Record<string, { datavalue?: { value: unknown } }[]>;
}
interface Entity {
  id: string;
  missing?: string;
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  claims?: Record<string, Claim[]>;
  sitelinks?: Record<string, { title: string }>;
}
interface Reference {
  name: string | null;
  codes: Record<string, string>;
}
interface WikiPage {
  title: string;
  extract?: string;
  categories?: { title: string }[];
}

/** Wikimedia allows far more traffic from clients that say who runs them. */
function requestsPerMinute(): number {
  const { WIKIMEDIA_REQUESTS_PER_MINUTE: configured, HTTP_USER_AGENT: agent } = env();
  return configured ?? (/@|https?:\/\/|User:/.test(agent) ? 180 : 10);
}

const label = (e?: Entity) => e?.labels?.en?.value ?? e?.labels?.mul?.value ?? null;

function claims(e: Entity, property: string): Claim[] {
  const all = (e.claims?.[property] ?? []).filter((c) => c.rank !== 'deprecated');
  const preferred = all.filter((c) => c.rank === 'preferred');
  return preferred.length ? preferred : all;
}
const localId = (binding?: { value: string }) => binding?.value.split('/').pop() ?? '';
const values = (e: Entity, p: string) => claims(e, p).map((c) => c.mainsnak.datavalue?.value).filter((v) => v !== undefined);
const itemIds = (e: Entity, p: string) => values(e, p).map((v) => (v as { id?: string }).id).filter((x): x is string => !!x);
const strings = (e: Entity, p: string) => values(e, p).filter((v): v is string => typeof v === 'string');

/** Wikidata dates can be year-only ("+1982-00-00T00:00:00Z"). */
export function parseWikidataTime(value: unknown): Date | null {
  const m = (value as { time?: string } | undefined)?.time?.match(/^\+(\d{4,})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Math.max(0, Number(m[2]) - 1), Math.max(1, Number(m[3]))));
}

function minutes(e: Entity): number | null {
  const v = values(e, 'P2047')[0] as { amount?: string; unit?: string } | undefined;
  const n = Number(v?.amount);
  if (!v || !Number.isFinite(n) || n <= 0) return null;
  if (v.unit?.endsWith('Q11574')) return Math.round(n / 60); // seconds
  if (v.unit?.endsWith('Q25235')) return Math.round(n * 60); // hours
  return Math.round(n);
}

/** Only unambiguous scales are used: a percentage for Rotten Tomatoes and n/100 for Metacritic. */
function criticScores(e: Entity): RatingsDto {
  const out: RatingsDto = {};
  for (const c of claims(e, 'P444')) {
    const raw = c.mainsnak.datavalue?.value;
    const by = (c.qualifiers?.P447?.[0]?.datavalue?.value as { id?: string } | undefined)?.id;
    if (typeof raw !== 'string') continue;
    const percent = raw.match(/^(\d{1,3})\s*%$/)?.[1];
    const outOf100 = raw.match(/^(\d{1,3})\/100$/)?.[1];
    if (by === 'Q105584' && percent) out.rottenTomatoes = { criticsScore: Number(percent) };
    if (by === 'Q150248' && outOf100) out.metacritic = { score: Number(outOf100) };
  }
  return out;
}

export class WikimediaProvider implements MetadataProvider {
  readonly name = 'wikimedia' as const;
  // Wikimedia asks for three concurrent requests at most.
  private readonly api = new HttpClient({ name: 'Wikimedia', concurrency: 3, timeoutMs: 20_000, perMinute: requestsPerMinute });
  private readonly sparql = new HttpClient({ name: 'Wikidata Query Service', concurrency: 2, timeoutMs: 60_000 });
  /** Names and ISO codes of people, genres, countries and languages that titles point to. */
  private readonly referenced = new Map<string, Reference>();

  isConfigured(): boolean {
    return env().WIKIMEDIA_ENABLED;
  }

  async search(query: string, mediaType: MediaType | null, limit: number): Promise<NormalizedTitle[]> {
    const types = mediaType === 'movie' ? FILM_TYPES : mediaType === 'series' ? SERIES_TYPES : [...FILM_TYPES, ...SERIES_TYPES];
    // Quotes and operators in user input would change the search syntax.
    const text = query.replace(/["|:~*?\\!()[\]{}]/g, ' ').trim();
    if (!text) return [];
    return this.fetchTitles(await this.searchIds(`${text} haswbstatement:${types.map((t) => `P31=${t}`).join('|')}`, limit));
  }

  async getTitle(mediaType: MediaType, ids: ExternalIds): Promise<NormalizedTitle | null> {
    let qid = ids.wikidataId;
    if (!qid && ids.imdbId) [qid] = await this.searchIds(`haswbstatement:P345=${ids.imdbId}`, 1);
    if (!qid && ids.tmdbId) {
      [qid] = await this.searchIds(`haswbstatement:${mediaType === 'movie' ? 'P4947' : 'P4983'}=${ids.tmdbId}`, 1);
    }
    if (!qid) return null;
    return (await this.fetchTitles([qid])).find((t) => t.mediaType === mediaType) ?? null;
  }

  async discover(q: DiscoverQuery): Promise<NormalizedTitle[]> {
    const types = (q.mediaType === 'movie' ? FILM_TYPES : SERIES_TYPES).map((t) => `wd:${t}`).join(' ');
    const country = q.country?.match(/^[A-Z]{2}$/) ? `?c wdt:P297 "${q.country}". ?item wdt:P495 ?c.` : '';
    const range = q.tier === 'well_known' ? '?n >= 14' : '?n >= 5 && ?n <= 13';
    const query = `SELECT DISTINCT ?item ?n WHERE {
      ${country} VALUES ?t { ${types} } ?item wdt:P31 ?t; wikibase:sitelinks ?n. FILTER(${range})
      ?a schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>.
    } ORDER BY DESC(?n) ?item LIMIT ${Math.min(Math.trunc(q.limit), 200)}`;
    return this.fetchTitles(unique((await this.select(query)).map((b) => localId(b.item))));
  }

  private async select(query: string): Promise<Record<string, { value: string } | undefined>[]> {
    const url = new URL(env().WIKIDATA_SPARQL_URL);
    url.searchParams.set('query', query);
    url.searchParams.set('format', 'json');
    return (await this.sparql.getJson<{ results: { bindings: Record<string, { value: string }>[] } }>(url)).results.bindings;
  }

  async fetchTitles(qids: string[]): Promise<NormalizedTitle[]> {
    const out: NormalizedTitle[] = [];
    for (const ids of chunk(qids, 50)) {
      const entities = [...(await this.entities(ids, 'labels|aliases|claims|sitelinks')).values()];
      const refs = unique(
        entities.flatMap((e) => [
          ...['P136', 'P495', 'P364', 'P57', 'P58', 'P179', 'P170', 'P449'].flatMap((p) => itemIds(e, p)),
          ...itemIds(e, 'P161').slice(0, 10),
        ]),
      );
      const [pages] = await Promise.all([
        this.articles(entities.map((e) => e.sitelinks?.enwiki?.title).filter((t): t is string => !!t)),
        this.loadReferenced(refs),
      ]);
      for (const e of entities) {
        const title = this.toTitle(e, pages.get(e.sitelinks?.enwiki?.title ?? ''));
        if (title) out.push(title);
      }
    }
    return out;
  }

  private async wikidata<T>(params: Record<string, string>): Promise<T> {
    const url = new URL(env().WIKIDATA_API_URL);
    for (const [k, v] of Object.entries({ ...params, format: 'json' })) url.searchParams.set(k, v);
    return this.api.getJson<T>(url);
  }

  private async searchIds(srsearch: string, limit: number): Promise<string[]> {
    const res = await this.wikidata<{ query?: { search: { title: string }[] } }>({
      action: 'query',
      list: 'search',
      srsearch,
      srlimit: String(Math.min(limit, 50)),
    });
    return (res.query?.search ?? []).map((s) => s.title);
  }

  private async entities(ids: string[], props: string): Promise<Map<string, Entity>> {
    const res = await this.wikidata<{ entities?: Record<string, Entity> }>({
      action: 'wbgetentities',
      ids: ids.join('|'),
      props,
      languages: 'en|mul',
    });
    return new Map(Object.entries(res.entities ?? {}).filter(([, e]) => e.missing === undefined));
  }

  private async loadReferenced(ids: string[]): Promise<void> {
    if (this.referenced.size > 20_000) this.referenced.clear();
    const needed = ids.filter((id) => !this.referenced.has(id));
    // One query per 250 ids. The entity API would need five requests for the same names, from a much smaller allowance.
    const rows = await Promise.all(
      chunk(needed, 250).map((ids) =>
        this.select(`SELECT ?i ?p ?v WHERE { VALUES ?i { ${ids.map((id) => `wd:${id}`).join(' ')} }
          { ?i rdfs:label ?v. FILTER(LANG(?v) IN ("en","mul")) BIND(LANG(?v) AS ?p) }
          UNION { VALUES (?w ?p) { (wdt:P297 "P297") (wdt:P218 "P218") (wdt:P305 "P305") } ?i ?w ?v } }`),
      ),
    );
    const found = new Map<string, Reference>(needed.map((id) => [id, { name: null, codes: {} }]));
    for (const { i, p, v } of rows.flat()) {
      const ref = found.get(localId(i));
      if (!ref || !p || !v) continue;
      if (p.value === 'en') ref.name = v.value;
      else if (p.value === 'mul') ref.name ??= v.value;
      else ref.codes[p.value] ??= v.value;
    }
    for (const [id, ref] of found) this.referenced.set(id, ref);
  }

  private async articles(titles: string[]): Promise<Map<string, WikiPage>> {
    const pages = await Promise.all(
      chunk(titles, 20).map(async (batch) => {
        const merged = new Map<string, WikiPage>();
        let cont: Record<string, string> = {};
        for (let i = 0; i < 8; i++) {
          const url = new URL(env().WIKIPEDIA_API_URL);
          const params = {
            action: 'query',
            prop: 'extracts|categories',
            exintro: '1',
            explaintext: '1',
            exlimit: '20',
            clshow: '!hidden',
            cllimit: 'max',
            titles: batch.join('|'),
            format: 'json',
            formatversion: '2',
            ...cont,
          };
          for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
          const res = await this.api.getJson<{ query?: { pages: WikiPage[] }; continue?: Record<string, string> }>(url);
          for (const p of res.query?.pages ?? []) {
            const prev = merged.get(p.title);
            merged.set(p.title, {
              title: p.title,
              extract: prev?.extract ?? p.extract,
              categories: [...(prev?.categories ?? []), ...(p.categories ?? [])],
            });
          }
          if (!res.continue) break;
          cont = res.continue;
        }
        return merged;
      }),
    );
    return new Map(pages.flatMap((m) => [...m]));
  }

  private names(e: Entity, property: string, max: number): string[] {
    return itemIds(e, property)
      .slice(0, max)
      .map((id) => this.referenced.get(id)?.name)
      .filter((n): n is string => !!n);
  }

  private codes(e: Entity, property: string, codeProperties: string[], fallback: Record<string, string> = {}): string[] {
    return unique(
      itemIds(e, property)
        .map((id) => {
          const codes = this.referenced.get(id)?.codes;
          const code = codeProperties.map((p) => codes?.[p]).find(Boolean);
          return fallback[id] ?? code?.split('-')[0];
        })
        .filter((c): c is string => !!c)
        .map((c) => LANGUAGE_CODES[c] ?? c),
    );
  }

  private toTitle(e: Entity, page: WikiPage | undefined): NormalizedTitle | null {
    const types = itemIds(e, 'P31');
    const isSeries = types.some((t) => SERIES_TYPES.includes(t));
    const isFilm = types.some((t) => FILM_TYPES.includes(t));
    const name = label(e) ?? page?.title.replace(/\s*\((?:[^)]*\b(film|TV series|miniseries|series)\b[^)]*)\)$/i, '') ?? null;
    if (!name || (!isSeries && !isFilm)) return null;
    const mediaType: MediaType = isSeries && !isFilm ? 'series' : 'movie';

    const categories = (page?.categories ?? []).map((c) => c.title.replace(/^Category:/, ''));
    const genreLabels = this.names(e, 'P136', 12);
    const genres = toGenres([
      ...genreLabels,
      ...genresFromCategories(categories),
      ...(types.includes(DOCUMENTARY_FILM) ? ['documentary'] : []),
      ...(types.some((t) => ANIMATED.has(t)) ? ['animation'] : []),
    ]);

    const dates = [...values(e, 'P577'), ...values(e, 'P580')].map(parseWikidataTime).filter((d): d is Date => d !== null);
    const first = dates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const original = values(e, 'P1476')[0] as { text?: string } | undefined;
    const languages = this.codes(e, 'P364', ['P218', 'P305']);
    const count = (p: string) => {
      const n = Number((values(e, p)[0] as { amount?: string } | undefined)?.amount);
      return Number.isFinite(n) && n > 0 ? n : null;
    };

    const fields: Partial<SourcedFields> = {
      title: name,
      originalTitle: original?.text ?? name,
      alternativeTitles: (e.aliases?.en ?? []).map((a) => a.value).slice(0, 10),
      overview: page?.extract?.trim() ?? '',
      releaseDate: first,
      runtimeMinutes: minutes(e),
      originalLanguage: languages[0] ?? null,
      spokenLanguages: languages,
      originCountries: this.codes(e, 'P495', ['P297'], HISTORIC_COUNTRIES),
      cast: this.names(e, 'P161', 10).map((n) => ({ name: n, character: null })),
      crew: [
        ...this.names(e, 'P57', 4).map((n) => ({ name: n, job: 'Director' })),
        ...this.names(e, 'P58', 4).map((n) => ({ name: n, job: 'Writer' })),
      ],
      collectionName: this.names(e, 'P179', 1)[0] ?? null,
    };
    if (mediaType === 'series') {
      const seriesType: SeriesInfo['seriesType'] = types.includes(MINISERIES)
        ? 'miniseries'
        : genres.some((g) => g.slug === 'documentary')
          ? 'documentary_series'
          : genres.some((g) => g.slug === 'animation')
            ? 'animation'
            : 'tv_series';
      const last = values(e, 'P582').map(parseWikidataTime)[0] ?? null;
      fields.series = {
        status: last ? 'Ended' : null,
        seriesType,
        firstAirDate: first,
        lastAirDate: last,
        numberOfSeasons: count('P2437'),
        numberOfEpisodes: count('P1113'),
        creators: this.names(e, 'P170', 4),
        networks: this.names(e, 'P449', 3),
      };
    }

    const imdbId = strings(e, 'P345').find((x) => /^tt\d+$/.test(x));
    const tmdbId = Number(strings(e, mediaType === 'movie' ? 'P4947' : 'P4983')[0]);
    const article = e.sitelinks?.enwiki?.title;
    return {
      source: 'wikimedia',
      mediaType,
      externalIds: { wikidataId: e.id, ...(imdbId && { imdbId }), ...(tmdbId > 0 && { tmdbId }) },
      fields,
      genres,
      keywords: themesFromCategories(categories),
      ratings: criticScores(e),
      isAdult: genreLabels.some((g) => /pornograph/i.test(g)),
      detailLevel: 'full',
      open: {
        articleUrl: article ? `https://en.wikipedia.org/wiki/${encodeURIComponent(article.replace(/ /g, '_'))}` : null,
        sitelinks: Object.keys(e.sitelinks ?? {}).filter((k) => k.endsWith('wiki') && k !== 'commonswiki').length,
      },
    };
  }
}
