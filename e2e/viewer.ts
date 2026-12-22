import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';

export { expect };
export const PASSWORD = 'a long enough phrase';
/** A one-colour picture, so no artwork is fetched from outside. */
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#33506b"/></svg>';

interface Card { id: string; mediaType: 'movie' | 'series'; title: string }
export class Viewer {
  constructor(readonly page: Page) {}
  private async call<T>(method: 'get' | 'post' | 'patch', path: string, data?: object): Promise<T> {
    const res = await this.page.request[method](`/api/v1${path}`, { ...(data && { data }), headers: { origin: 'http://localhost:3100' } });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return ((await res.json()) as { data: T }).data;
  }
  find = async (title: string) => (await this.call<{ items: Card[] }>('get', `/search?q=${encodeURIComponent(title)}&limit=1`)).items[0]!;
  async rate(title: string, rating: number) {
    const m = await this.find(title);
    await this.call('post', '/feedback', { idempotencyKey: randomUUID(), target: { mediaType: m.mediaType, mediaId: m.id }, eventType: 'rating', rating });
  }
  hide = (exclusions: object) => this.call('patch', '/taste/profile', { idempotencyKey: randomUUID(), exclusions });
  picks = async () => (await this.call<{ items: { media: Card }[] }>('get', '/recommendations/for-you?limit=12')).items.map((i) => i.media.title);
  readonly email = `${randomUUID()}@example.org`;
  async signUp() {
    await this.call('post', '/auth/register', { email: this.email, password: PASSWORD, displayName: 'Sam', region: 'US' });
    await this.call('post', '/onboarding/complete', { idempotencyKey: randomUUID(), liked: [], disliked: [], genres: ['thriller'], languages: [], traits: [], pacing: null, exclusions: { genres: [], languages: [] } });
  }
}

/** `page` is cut off from the internet and fails the test on any browser error, unless the test `expectsErrors`, such as a refused login. `viewer` is signed in and past onboarding. */
export const test = base.extend<{ viewer: Viewer; expectsErrors: boolean }>({
  expectsErrors: [false, { option: true }],
  page: async ({ page, expectsErrors }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    await page.context().route(/^https?:\/\/(?!localhost)/, (route) =>
      route.request().url().startsWith('https://image.tmdb.org/') ? route.fulfill({ contentType: 'image/svg+xml', body: PICTURE, headers: { 'access-control-allow-origin': '*' } }) : route.abort(),
    );
    await use(page);
    if (!expectsErrors) expect(problems, 'errors in the browser').toEqual([]);
  },
  viewer: async ({ page }, use) => {
    const v = new Viewer(page);
    await v.signUp();
    await use(v);
  },
});
export const isPhone = (page: Page) => page.viewportSize()!.width < 800;
/** Nothing may stick out sideways. */
export const fitsWidth = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
