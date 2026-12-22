/** One address for the browser, as in production: /api goes to the API, everything else to the built web app. */
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { addTitle, startHarness } from '../backend/tests/helpers/app.js';
import { startFakeGoogle } from '../backend/tests/helpers/google.js';
import { mediaModel } from '../backend/src/modules/catalogue/models.js';
import { embedTitles } from '../backend/src/modules/embeddings/service.js';
import { seedModelConfigs } from '../backend/src/modules/recommendations/config-store.js';
import { SAMPLE } from './sample.js';

const PORT = 3100;
const WEB = 3101;

const h = await startHarness('e2e');
const google = await startFakeGoogle();
h.setEnv({ ...google.env, OPENAI_API_KEY: 'stub', TMDB_API_READ_ACCESS_TOKEN: 'stub', ALLOW_PUBLIC_REGISTRATION: 'true', WEB_ORIGIN: `http://localhost:${PORT}` });
await seedModelConfigs();
const docs = [];
for (const [i, s] of SAMPLE.entries()) {
  const doc = await addTitle(s);
  await mediaModel(doc.mediaType).updateOne({ _id: doc._id }, { $set: { posterPath: `/p${i}.jpg`, backdropPath: `/b${i}.jpg` } });
  docs.push(doc);
}
await embedTitles(docs);

/** Stands in for the model. What the real one understands is checked by `npm run check:assistant`. */
h.outside.ai.viewing_request = ({ message }) => {
  const text = String(message);
  const places = [
    ...(/korean/i.test(text) ? [{ about: 'country', code: 'KR', stance: /not korean/i.test(text) ? 'not' : 'only' }] : []),
    ...(/except india/i.test(text) ? [{ about: 'country', code: 'IN', stance: 'not' }] : []),
  ];
  return {
    kind: 'find_titles', summary: text.slice(0, 60), mediaTypes: [], genres: /thriller/i.test(text) ? ['thriller'] : [], excludeGenres: [], places, yearFrom: null, yearTo: null, runtimeMax: null,
    pacing: null, traits: [], avoidTraits: [], anchors: [], includeWatched: false, subject: null, remember: [],
  };
};

/** One film that is not in the sample catalogue, to be found by a live search. */
h.outside.tmdb = (path, params) => {
  if (!path.startsWith('/search/')) return { results: [] };
  const asked = params.get('query')!.toLowerCase();
  const results = asked.startsWith('edge of') ? [{ id: 137113, media_type: 'movie', title: 'Edge of Tomorrow', release_date: '2014-05-27', original_language: 'en', genre_ids: [28, 878], overview: 'A soldier relives one day.', poster_path: '/p0.jpg', vote_average: 7.6, vote_count: 14000 }] : [];
  return { results };
};

const next = createRequire(path.resolve('frontend/package.json')).resolve('next/dist/bin/next');
const web = spawn(process.execPath, [next, 'start', '-p', String(WEB)], { cwd: 'frontend', stdio: ['ignore', 'ignore', 'inherit'] });
web.on('exit', (code) => {
  if (code) console.error('The web app did not start. Build it first: npm run build -w frontend');
});

createServer((req, res) => {
  // A browser that leaves a page drops its requests halfway. That ends the request, not the server.
  req.on('error', () => res.destroy());
  res.on('error', () => undefined);
  if (req.url!.startsWith('/api/')) return void h.app(req, res);
  const onward = request({ host: '127.0.0.1', port: WEB, path: req.url, method: req.method, headers: req.headers }, (r) => {
    r.on('error', () => res.destroy());
    res.writeHead(r.statusCode!, r.headers);
    r.pipe(res);
  });
  onward.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  res.on('close', () => onward.destroy());
  req.pipe(onward);
}).listen(PORT);

const stop = () => {
  web.kill();
  void h.stop().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
