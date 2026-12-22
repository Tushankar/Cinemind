import { expect, test } from './viewer.js';

test('can be installed', async ({ page }) => {
  await page.goto('/login');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = (await (await page.request.get(href!)).json()) as { name: string; display: string; start_url: string; icons: { src: string; sizes: string; purpose?: string }[] };
  expect(manifest).toMatchObject({ name: 'CineMind', display: 'standalone', start_url: '/for-you' });
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const { src } of manifest.icons) expect((await page.request.get(src)).headers()['content-type']).toBe('image/png');
});

test.describe('without a connection', () => {
  test.use({ expectsErrors: true });
  test('opens a page of its own and never stores personal answers', async ({ page, viewer, context }) => {
    expect(viewer).toBeTruthy();
    await page.goto('/for-you');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    });
    await page.reload();
    await expect(page.getByRole('region', { name: 'Your best picks' })).toBeVisible();
    const stored = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => r.url)))).flat());
    expect(stored.some((u) => u.endsWith('/offline'))).toBe(true);
    expect(stored.filter((u) => u.includes('/api/'))).toEqual([]);

    await context.setOffline(true);
    await page.goto('/watchlist');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/offline|connection/i);
    await context.setOffline(false);
    await page.goto('/watchlist');
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText(/offline|connection/i);
  });
});
