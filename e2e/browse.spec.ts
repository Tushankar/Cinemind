import { expect, isPhone, test } from './viewer.js';

test('Explore narrows by genre and country, and the link keeps it', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  await page.goto('/explore');
  const phone = isPhone(page);
  if (phone) await page.getByRole('button', { name: 'Filters' }).click();
  const filters = phone ? page.getByRole('dialog', { name: 'Filters' }) : page.getByRole('complementary', { name: 'Filters' });
  await filters.getByRole('button', { name: 'Romance' }).click();
  await filters.getByRole('button', { name: 'France' }).click();
  if (phone) await filters.getByRole('button', { name: /^Show/ }).click();
  const list = page.getByRole('main').getByRole('article');
  await expect(list).toHaveCount(1);
  await expect(list).toContainText('Orchard Summer');
  await expect(page).toHaveURL(/genres=romance/);
  await page.reload();
  await expect(list).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove France' }).click();
  await expect(list).toHaveCount(8);
});

test('saving, liking and watching a title all survive a reload', async ({ page, viewer }) => {
  const film = await viewer.find('The Locked Quay');
  await page.goto(`/movies/${film.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'The Locked Quay' })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/watchlist');
  await expect(page.getByRole('main').getByText('The Locked Quay', { exact: true })).toBeVisible();

  await page.goto(`/movies/${film.id}`);
  await page.getByRole('button', { name: 'Liked it' }).click();
  await expect(page.getByRole('button', { name: 'Watched', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Liked it' })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/history');
  await expect(page.getByRole('main').getByText('The Locked Quay', { exact: true })).toBeVisible();
  expect(await viewer.picks()).not.toContain('The Locked Quay');
});

test('a title is found by name from anywhere', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  await page.goto('/discover');
  if (isPhone(page)) {
    await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Search' }).click();
    await page.getByRole('searchbox').or(page.getByRole('combobox')).first().fill('pomegranate');
    await page.getByRole('main').getByRole('link', { name: /Pomegranate/ }).first().click();
  } else {
    // The shortcut only listens once the page has come to life.
    await expect(async () => {
      await page.keyboard.press('Control+k');
      await expect(page.getByRole('combobox')).toBeVisible({ timeout: 700 });
    }).toPass();
    await page.getByRole('combobox').fill('pomegranate');
    await expect(page.getByRole('option', { name: /Pomegranate/ })).toBeVisible();
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Pomegranate' })).toBeVisible();
});

test('a film that is not in the catalogue turns up by itself while typing', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  await page.goto('/search');
  await page.getByRole('main').getByRole('searchbox').or(page.getByRole('main').getByRole('combobox')).first().fill('edge of tomo');
  await page.getByRole('main').getByRole('link', { name: /Edge of Tomorrow/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edge of Tomorrow' })).toBeVisible();
});

test.describe('a missing page', () => {
  test.use({ expectsErrors: true }); // the browser itself reports the 404
  test('says so and offers a way back', async ({ page }) => {
    expect((await page.goto('/nowhere-at-all'))!.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('main').or(page.locator('body')).getByRole('link').first()).toBeVisible();
  });
});

test('pages end without an empty stretch, clear of the bottom bar', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  const seen: string[] = [];
  for (const path of ['/for-you', '/discover', '/explore']) {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('article').or(page.getByRole('main').getByRole('listitem')).first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const gap = await page.evaluate(() => {
      const bottoms = [...document.querySelectorAll('#main a, #main button, #main p, #main img')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.bottom);
      const credit = document.querySelector('footer')!;
      const bar = [...document.querySelectorAll('nav[aria-label="Main"]')].map((n) => n.querySelector('ul')!.getBoundingClientRect()).find((r) => r.height > 0 && r.top > innerHeight / 2);
      return { above: Math.round(credit.getBoundingClientRect().top - Math.max(...bottoms)), below: Math.round((bar?.top ?? innerHeight) - credit.querySelector('p')!.getBoundingClientRect().bottom) };
    });
    seen.push(`${path} ${JSON.stringify(gap)}`);
    expect.soft(gap.above, `${path} above the credit`).toBeLessThanOrEqual(72);
    expect.soft(gap.below, `${path} below the credit`).toBeGreaterThanOrEqual(8);
    expect.soft(gap.below, `${path} below the credit`).toBeLessThanOrEqual(48);
  }
  console.log(seen.join(' | '));
});
