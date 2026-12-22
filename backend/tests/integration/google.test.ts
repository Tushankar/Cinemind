import { createHash } from 'node:crypto';
import { generateKeyPair } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../../src/modules/users/model.js';
import { Client, PASSWORD, readCookies, startHarness, type Harness } from '../helpers/app.js';
import { startFakeGoogle } from '../helpers/google.js';

const SITE = 'http://localhost:3000';
let h: Harness;
let google: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => {
  h = await startHarness('google');
  google = await startFakeGoogle();
});
afterAll(async () => {
  await h.stop();
  await google.stop();
});
const setUp = (over: Record<string, string> = {}) => h.setEnv({ ...google.env, ALLOW_PUBLIC_REGISTRATION: 'true', ...over });
beforeEach(async () => {
  await h.reset();
  setUp();
  google.signWith = google.realKey;
});

/** Goes to Google and back in one browser. */
async function visit(c: Client, over: Record<string, unknown> = {}, opts: { start?: string; state?: string } = {}) {
  const out = await c.get(`/auth/google${opts.start ?? ''}`).expect(303);
  const to = new URL(out.headers.location!);
  c.cookies = readCookies(out.headers['set-cookie']);
  const code = google.codeFor({ sub: 'g-1', email: 'Mira@Example.org', name: 'Mira', nonce: to.searchParams.get('nonce'), ...over });
  const back = await c.get(`/auth/google/callback?code=${code}&state=${opts.state ?? to.searchParams.get('state')}`).expect(303);
  c.cookies = readCookies(back.headers['set-cookie']).filter((x) => !x.endsWith('='));
  return { to, back, location: back.headers.location!.replace(SITE, '') };
}

describe('signing in with Google', () => {
  it('is offered only when it is set up', async () => {
    const c = new Client(h.app);
    expect((await c.get('/auth/options').expect(200)).body.data).toEqual({ google: true });
    h.setEnv();
    expect((await c.get('/auth/options').expect(200)).body.data).toEqual({ google: false });
    await c.get('/auth/google').expect(503);
  });

  it('creates the account, starts a session and finds the same account next time', async () => {
    const c = new Client(h.app);
    const { to, back, location } = await visit(c, {}, { start: '?region=IN' });
    expect(to.searchParams.get('redirect_uri')).toBe(`${SITE}/api/v1/auth/google/callback`);
    expect(to.href).not.toContain('shh');
    // Google checks this pair itself; here it proves the right verifier was sent.
    expect(createHash('sha256').update(google.asked.get('code_verifier')!).digest('base64url')).toBe(to.searchParams.get('code_challenge'));
    expect(location).toBe('/onboarding');
    expect(back.headers['set-cookie']).toEqual(expect.arrayContaining([expect.stringMatching(/^cinemind_access=.+HttpOnly/), expect.stringMatching(/^cinemind_refresh=.+HttpOnly/)]));
    const me = (await c.get('/auth/me').expect(200)).body.data;
    expect(me).toMatchObject({ email: 'mira@example.org', displayName: 'Mira', role: 'admin', preferences: { region: 'IN' } });

    await c.patch('/auth/me', { onboardingStatus: 'skipped' }).expect(200);
    // The address changed at Google, but it is still the same person.
    expect((await visit(new Client(h.app), { email: 'new@example.org' }, { start: '?next=/library' })).location).toBe('/library');
    expect(await User.countDocuments()).toBe(1);
  });

  it('gives an account without a password no way in by password', async () => {
    await visit(new Client(h.app));
    for (const password of ['undefined', 'null', PASSWORD]) await new Client(h.app).post('/auth/login', { email: 'mira@example.org', password }).expect(401);
  });

  it('joins an existing account only after its password is given', async () => {
    await new Client(h.app).register('mira@example.org');
    const c = new Client(h.app);
    expect((await visit(c)).location).toBe('/login?google=link');
    await c.get('/auth/me').expect(401);
    await c.post('/auth/login', { email: 'mira@example.org', password: 'nope nope nope' }).expect(401);
    expect((await visit(new Client(h.app))).location).toBe('/login?google=link');
    await c.post('/auth/login', { email: 'mira@example.org', password: PASSWORD }).expect(200);
    expect((await visit(new Client(h.app))).location).toBe('/onboarding');
    expect(await User.countDocuments()).toBe(1);
  });

  it('never joins a waiting Google account to someone else', async () => {
    await new Client(h.app).register('mira@example.org');
    await new Client(h.app).register('other@example.org');
    const c = new Client(h.app);
    await visit(c);
    await c.post('/auth/login', { email: 'other@example.org', password: PASSWORD }).expect(200);
    expect(await User.countDocuments({ googleId: { $exists: true } })).toBe(0);
  });

  it('keeps registration closed to newcomers', async () => {
    setUp({ ALLOW_PUBLIC_REGISTRATION: 'false' });
    await new Client(h.app).register();
    expect((await visit(new Client(h.app))).location).toBe('/login?google=closed');
    expect(await User.countDocuments()).toBe(1);
  });

  it('refuses anything it cannot trust', async () => {
    const forged = await generateKeyPair('RS256');
    const refused: [Record<string, unknown>, string][] = [
      [{ aud: 'another-app' }, 'failed'],
      [{ iss: 'https://evil.example' }, 'failed'],
      [{ nonce: 'someone-elses' }, 'failed'],
      [{ email_verified: false }, 'failed'],
    ];
    for (const [over, reason] of refused) expect((await visit(new Client(h.app), over)).location).toBe(`/login?google=${reason}`);
    google.signWith = forged.privateKey;
    expect((await visit(new Client(h.app))).location).toBe('/login?google=failed');
    google.signWith = google.realKey;
    expect((await visit(new Client(h.app), {}, { state: 'guessed' })).location).toBe('/login?google=expired');
    // A link opened in a browser that never started: this would sign the victim in to an attacker's account.
    expect((await new Client(h.app).get('/auth/google/callback?code=abc&state=x').expect(303)).headers.location).toBe(`${SITE}/login?google=expired`);
    expect((await new Client(h.app).get('/auth/google/callback?error=access_denied').expect(303)).headers.location).toBe(`${SITE}/login?google=cancelled`);
    expect(await User.countDocuments()).toBe(0);
  });

  it('only ever returns to this site, and its own cookies are not a session', async () => {
    const c = new Client(h.app);
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example']) {
      expect((await visit(new Client(h.app), {}, { start: `?next=${encodeURIComponent(next)}` })).back.headers.location).toMatch(/^http:\/\/localhost:3000\/onboarding$/);
    }
    const out = await c.get('/auth/google').expect(303);
    const sealed = readCookies(out.headers['set-cookie'])[0]!.split('=')[1]!;
    await c.get('/auth/me').set('Authorization', `Bearer ${sealed}`).expect(401);
  });
});
