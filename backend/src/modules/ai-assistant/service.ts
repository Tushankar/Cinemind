import { Types } from 'mongoose';
import { logger } from '../../config/logger.js';
import { enqueue } from '../../jobs/runner.js';
import type { AssistantMessageDto, ConversationDto, TitleRef } from '../../shared/contracts.js';
import { AppError, notFound } from '../../shared/errors.js';
import { countryLabel } from '../../shared/labels.js';
import { KeyedMutex, normalizeTitle } from '../../utils/misc.js';
import { mediaModel, type MediaDoc } from '../catalogue/models.js';
import { embedTexts, openaiConfigured } from '../embeddings/openai.js';
import { embedTitles } from '../embeddings/service.js';
import { importDiscovery, liveSearch, tmdb } from '../ingestion/service.js';
import { loadOpinions, opinionLine, retrieveOpinions, type Opinion } from '../rag/personal.js';
import { recommend, slateDto, type RecommendResult } from '../recommendations/service.js';
import { loadProfile } from '../taste-profile/service.js';
import { parseIntent, toIntentDto, withoutEchoes, type Intent } from './intent.js';
import { Conversation, type ConversationDoc, type StoredMessage } from './model.js';
import { answerAboutViewer, toSuggestions } from './viewer.js';

const RESULTS = 6;
const MAX_MESSAGES = 200;
const LIVE_FETCH_MS = 15_000;
/** Enough of the viewer's own opinions to resolve a reference, few enough to stay cheap. */
const OPINIONS = 12;
const locks = new KeyedMutex();

async function findAnchor(title: string, year: number | null): Promise<MediaDoc | null> {
  const text = normalizeTitle(title);
  if (!text) return null;
  const lookup = async () =>
    (await Promise.all((['movie', 'series'] as const).map((t) => mediaModel(t).find({ searchTitles: text, isAdult: false }).lean<MediaDoc[]>()))).flat();
  const matches = await lookup();
  if (!matches.length || (year !== null && !matches.some((m) => m.releaseYear === year))) {
    await liveSearch(title, null).catch((err: unknown) => logger.warn({ err }, 'Anchor lookup failed'));
    matches.splice(0, matches.length, ...(await lookup()));
  }
  // Same-named titles are common. The stated year decides; otherwise the best known one is the likeliest.
  return matches.sort((a, b) => Number(b.releaseYear === year) - Number(a.releaseYear === year) || b.popularity - a.popularity)[0] ?? null;
}

/** Without TMDB nothing is looked up live while recommending, so a thin catalogue is widened here, within a time limit. */
async function widenCatalogue(intent: Intent): Promise<void> {
  const country = intent.countries[0];
  if (!country) return;
  const mediaType = intent.mediaTypes.some((t) => t === 'series' || t === 'miniseries') ? 'series' : 'movie';
  const work = importDiscovery({ mediaType, country, tier: 'well_known', limit: 40 }).then(
    () => enqueue('embed_titles', {}, { key: 'all' }),
    (err: unknown) => logger.warn({ err: err instanceof Error ? err.message : err }, 'Could not widen the catalogue'),
  );
  await Promise.race([work, new Promise((r) => setTimeout(r, LIVE_FETCH_MS).unref())]);
}

function defaultReply(intent: Intent, anchors: MediaDoc[], missing: string[], found: number): string {
  const notes = missing.length ? ` I could not find ${missing.join(' or ')} in the catalogue, so I left that out.` : '';
  if (!found) {
    const where = intent.countries.length ? ` from ${intent.countries.map(countryLabel).join(' or ')}` : '';
    return `Nothing in the catalogue${where} fits all of that yet. Try loosening one of the constraints below.${notes}`;
  }
  const like = anchors.length ? ` close to ${anchors.map((a) => `${a.title}${a.releaseYear ? ` (${a.releaseYear})` : ''}`).join(' and ')}` : '';
  return `Here ${found === 1 ? 'is one title' : `are ${found} titles`}${like} that fit, ranked for your taste.${notes}`;
}

async function toMessageDto(userId: string, m: StoredMessage): Promise<AssistantMessageDto> {
  const id = m.recommendationSetId ? String(m.recommendationSetId) : null;
  return {
    id: String(m._id),
    role: m.role,
    content: m.content,
    basedOn: m.basedOn,
    suggestions: m.suggestions,
    intent: m.intent && toIntentDto(m.intent),
    recommendations: id ? await slateDto(userId, id) : [],
    recommendationSetId: id,
    createdAt: m.createdAt.toISOString(),
  };
}

/** One short embedding call. Null when the provider is down: retrieval then works from words alone. */
async function embedOne(text: string): Promise<number[] | null> {
  try {
    return (await embedTexts([text]))[0] ?? null;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'Could not embed the message');
    return null;
  }
}

async function relevantOpinions(userId: string, message: string): Promise<Opinion[]> {
  const all = await loadOpinions(userId);
  return retrieveOpinions(all, message, all.length > OPINIONS ? await embedOne(message) : null, OPINIONS);
}

const owned = async (userId: string, id: string) => {
  const c = await Conversation.findOne({ _id: id, userId, isArchived: false }).lean<ConversationDoc>();
  if (!c) throw notFound('Conversation');
  return c;
};

export async function createConversation(userId: string): Promise<ConversationDto> {
  const c = (await Conversation.create({ userId })).toObject<ConversationDoc>();
  return { id: String(c._id), title: c.title, updatedAt: c.updatedAt.toISOString(), messages: [] };
}

export async function listConversations(userId: string): Promise<Omit<ConversationDto, 'messages'>[]> {
  const rows = await Conversation.find({ userId, isArchived: false, 'messages.0': { $exists: true } }).sort({ updatedAt: -1 }).limit(50).select('title updatedAt').lean<ConversationDoc[]>();
  return rows.map((c) => ({ id: String(c._id), title: c.title, updatedAt: c.updatedAt.toISOString() }));
}

export async function getConversation(userId: string, id: string): Promise<ConversationDto> {
  const c = await owned(userId, id);
  return { id, title: c.title, updatedAt: c.updatedAt.toISOString(), messages: await Promise.all(c.messages.map((m) => toMessageDto(userId, m))) };
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  const r = await Conversation.deleteOne({ _id: id, userId });
  if (!r.deletedCount) throw notFound('Conversation');
}

export async function sendMessage(userId: string, id: string, content: string): Promise<AssistantMessageDto[]> {
  if (!openaiConfigured()) {
    throw new AppError('PROVIDER_KEY_MISSING', 'The assistant needs an AI provider. Set OPENAI_API_KEY in backend/.env. Everything else works without it.');
  }
  return locks.run(id, async () => {
    const conversation = await owned(userId, id);
    const now = new Date();
    const [opinions, { state }] = await Promise.all([relevantOpinions(userId, content), loadProfile(userId)]);
    const read = await parseIntent(content, conversation.activeIntent, opinions.map(opinionLine));
    const { kind, remember } = read;
    let { intent } = read;
    const aboutTitles = kind === 'find_titles';
    const suggestions = await toSuggestions(remember, state.exclusions, findAnchor);

    let reply: string;
    let basedOn: TitleRef[] = [];
    let result: RecommendResult | null = null;
    if (kind === 'about_viewer') {
      ({ reply, basedOn } = await answerAboutViewer(userId, content, opinions));
    } else if (kind === 'other') {
      reply = suggestions.length
        ? 'Good to know. Shall I remember this?'
        : 'I can help you find something to watch, or tell you what I have learned about your taste. Try a mood, a country, a pace, or a title you loved.';
    } else {
      const looked = await Promise.all(intent.anchors.map(async (a) => ({ a, doc: await findAnchor(a.title, a.year) })));
      const anchors = looked.flatMap((x) => (x.doc ? [x.doc] : []));
      const known = anchors.map((a) => ({ mediaType: a.mediaType, genres: a.genres.map((g) => g.slug), traits: a.storyTraits.tags.map((t) => t.key) }));
      intent = withoutEchoes(intent, known, content, conversation.activeIntent);
      const missing = looked.filter((x) => !x.doc).map((x) => x.a.title);
      const unembedded = anchors.filter((a) => a.embeddingStatus.state === 'pending');
      if (unembedded.length) await embedTitles(unembedded).catch((err: unknown) => logger.warn({ err }, 'Could not embed the anchor title'));

      const subjectVector = intent.subject ? await embedOne(intent.subject) : null;

      // Explanations cost a model call, so they are written only for the slate the viewer will see.
      const run = (explainWithAi: boolean) =>
        recommend(userId, { source: 'assistant', mode: 'assistant', limit: RESULTS, request: intent, anchors, explainWithAi, query: content, conversationId: id, ...(subjectVector && { subjectVector }), save: explainWithAi });
      // Counting results is not enough: a subject or an unknown title can be missing while other films fill the list.
      const gap = intent.subject !== null || missing.length > 0;
      if (!tmdb.isConfigured() && intent.countries.length && (gap || (await run(false)).set.items.length < RESULTS)) await widenCatalogue(intent);
      result = await run(true);
      reply = missing.length || !result.reply ? defaultReply(intent, anchors, missing, result.set.items.length) : result.reply;
    }

    const messages: StoredMessage[] = [
      { _id: new Types.ObjectId(), role: 'user', content, intent: null, recommendationSetId: null, basedOn: [], suggestions: [], createdAt: now },
      {
        _id: new Types.ObjectId(),
        role: 'assistant',
        content: reply,
        intent: aboutTitles ? intent : null,
        recommendationSetId: result?.set.id ? new Types.ObjectId(result.set.id) : null,
        basedOn,
        suggestions,
        createdAt: new Date(),
      },
    ];
    await Conversation.updateOne(
      { _id: id, userId },
      {
        $push: { messages: { $each: messages, $slice: -MAX_MESSAGES } },
        $set: {
          ...(aboutTitles && { activeIntent: intent }),
          ...(conversation.messages.length === 0 && { title: (aboutTitles && intent.summary) || content.slice(0, 60) }),
        },
      },
    );
    return Promise.all(messages.map((m) => toMessageDto(userId, m)));
  });
}
