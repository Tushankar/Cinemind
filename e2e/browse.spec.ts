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
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('pomegranate');
    await expect(page.getByRole('option', { name: /Pomegranate/ })).toBeVisible();
    await page.keyboard.press('Enter');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Pomegranate' })).toBeVisible();
});

test.describe('a missing page', () => {
  test.use({ expectsErrors: true }); // the browser itself reports the 404
  test('says so and offers a way back', async ({ page }) => {
    expect((await page.goto('/nowhere-at-all'))!.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('main').or(page.locator('body')).getByRole('link').first()).toBeVisible();
  });
});
