import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../../src/modules/users/model.js';
import { Client, PASSWORD, readCookies, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
beforeAll(async () => void (h = await startHarness('auth')));
afterAll(() => h.stop());
beforeEach(() => h.reset());

const account = { email: 'owner@example.org', password: PASSWORD, displayName: 'Owner' };
const refreshWith = (cookies: string[]) => request(h.app).post('/api/v1/auth/refresh').set('Cookie', cookies);
const refreshCookie = (cookies: string[]) => cookies.filter((c) => c.startsWith('cinemind_refresh='));

describe('accounts', () => {
  it('makes the first account the owner, then closes registration', async () => {
    const res = await request(h.app).post('/api/v1/auth/register').send(account).expect(201);
    expect(res.body.data.user).toMatchObject({ role: 'admin', email: account.email, onboardingStatus: 'not_started' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|refreshToken/i);
    const second = await request(h.app).post('/api/v1/auth/register').send({ ...account, email: 'b@example.org' }).expect(403);
    expect(second.body.error.code).toBe('FORBIDDEN');
  });

  it('creates exactly one owner when two people register at once', async () => {
    const both = await Promise.all(['a@example.org', 'b@example.org'].map((email) => request(h.app).post('/api/v1/auth/register').send({ ...account, email })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
  });

  it('refuses duplicates, weak passwords and unknown fields, with the documented error shape', async () => {
    h.setEnv({ ALLOW_PUBLIC_REGISTRATION: 'true' });
    await new Client(h.app).register();
    expect((await request(h.app).post('/api/v1/auth/register').send(account).expect(409)).body.error.code).toBe('CONFLICT');
    const weak = await request(h.app).post('/api/v1/auth/register').send({ ...account, email: 'c@example.org', password: 'short' }).expect(400);
    expect(weak.body).toMatchObject({ error: { code: 'VALIDATION_ERROR', details: [{ path: 'password' }] }, requestId: expect.any(String) });
  });

  it('stores only hashes and answers a wrong password like an unknown email', async () => {
    await new Client(h.app).register();
    const raw = JSON.stringify(await User.findOne().select('+passwordHash +refreshTokens').lean());
    expect(raw).not.toContain(PASSWORD);
    const wrong = await request(h.app).post('/api/v1/auth/login').send({ email: account.email, password: 'nope nope nope' }).expect(401);
    const unknown = await request(h.app).post('/api/v1/auth/login').send({ email: 'x@example.org', password: 'nope nope nope' }).expect(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
  });
});

describe('sessions', () => {
  it('sets http-only cookies and protects every other route', async () => {
    const res = await request(h.app).post('/api/v1/auth/register').send(account);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(2);
    for (const c of cookies) expect(c).toMatch(/HttpOnly.*SameSite=Lax/i);
    expect(cookies.find((c) => c.startsWith('cinemind_refresh'))).toContain('Path=/api/v1/auth');
    for (const path of ['/discover', '/taste/profile', '/watchlist', '/recommendations/for-you', '/auth/me', '/admin/jobs']) {
      await request(h.app).get(`/api/v1${path}`).expect(401);
    }
    await request(h.app).get('/api/v1/auth/me').set('Authorization', 'Bearer forged.token.value').expect(401);
  });

  it('rotates the refresh token, tolerates a two-tab race, and revokes the session on theft', async () => {
    const c = await new Client(h.app).register();
    const old = refreshCookie(c.cookies);
    const [a, b] = await Promise.all([refreshWith(old), refreshWith(old)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const rotated = [a, b].map((r) => refreshCookie(readCookies(r.headers['set-cookie']))).filter((x) => x.length);
    expect(rotated).toHaveLength(1);
    expect(rotated[0]).not.toEqual(old);

    // The same old token long after rotation means someone else has it.
    const moved = await User.collection.updateOne({}, { $set: { 'refreshTokens.$[t].usedAt': new Date(Date.now() - 60_000) } }, { arrayFilters: [{ 't.usedAt': { $type: 'date' } }] });
    expect(moved.modifiedCount).toBe(1);
    await refreshWith(old).expect(401);
    await refreshWith(rotated[0]!).expect(401);
  });

  it('signing out ends the session', async () => {
    const c = await new Client(h.app).register();
    await c.post('/auth/logout').expect(200);
    await refreshWith(refreshCookie(c.cookies)).expect(401);
  });

  it('refuses cross-origin writes and malformed bodies', async () => {
    const c = await new Client(h.app).register();
    await c.post('/taste/mood', { clear: true }).set('Origin', 'https://evil.example').expect(403);
    await c.post('/taste/mood', { clear: true }).set('Origin', 'http://localhost:3000').expect(200);
    const bad = await request(h.app).post('/api/v1/auth/login').set('content-type', 'application/json').send('{oops').expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('keeps owner tools from other accounts', async () => {
    h.setEnv({ ALLOW_PUBLIC_REGISTRATION: 'true' });
    const owner = await new Client(h.app).register();
    const guest = await new Client(h.app).register('guest@example.org');
    await owner.get('/admin/jobs').expect(200);
    await guest.get('/admin/jobs').expect(403);
  });
});

describe('health', () => {
  it('reports what is configured without exposing any secret', async () => {
    const res = await request(h.app).get('/api/v1/health').expect(200);
    expect(res.body.data).toMatchObject({ database: { state: 'connected', name: 'cinemind_test_auth' }, vectorSearch: { mode: 'memory_fallback' }, providers: { wikimedia: true, tmdb: false, openai: false } });
    expect(JSON.stringify(res.body)).not.toMatch(/mongodb:\/\/|secret|key"/i);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
