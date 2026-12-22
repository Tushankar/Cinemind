import { expect, fitsWidth, isPhone, test } from './viewer.js';

test('ratings change what comes next', async ({ viewer }) => {
  const before = await viewer.picks();
  await viewer.rate('Orchard Summer', 10);
  await viewer.rate('Cherry Season', 10);
  await viewer.rate('Letters to Cadiz', 9);
  await viewer.rate('Before September', 9);
  await viewer.rate('Harbour of Rain', 2);
  await viewer.rate('Cold Pier', 2);
  const after = await viewer.picks();
  const romance = ['Paper Lanterns', 'Monsoon Wedding March', 'Platform Two', 'Pomegranate'];
  const place = (list: string[]) => romance.map((t) => (list.includes(t) ? list.indexOf(t) : 12)).reduce((a, b) => a + b, 0);
  expect(place(after)).toBeLessThan(place(before));
  expect(after.filter((t) => ['Orchard Summer', 'Cherry Season', 'Letters to Cadiz', 'Before September', 'Harbour of Rain', 'Cold Pier'].includes(t))).toEqual([]);
});

test('a title rated on For you leaves the list and stays gone after a reload', async ({ page, viewer }) => {
  await viewer.picks();
  await page.goto('/for-you');
  const best = page.getByRole('region', { name: 'Your best picks' });
  const title = await best.getByRole('heading', { level: 2 }).textContent();
  await best.getByRole('radio', { name: '8 out of 10' }).click({ force: true });
  await expect(page.getByText(`You gave ${title} 8 out of 10`)).toBeVisible();
  await expect(best.getByRole('heading', { level: 2, name: title!, exact: true })).toHaveCount(0);
  await page.reload();
  await expect(best.getByRole('heading', { level: 2 })).toBeVisible();
  await expect(page.getByRole('main').getByText(title!, { exact: true })).toHaveCount(0);
  expect(await viewer.picks()).not.toContain(title);
  // It is not lost: it is in the history, with its rating.
  await page.goto('/ratings');
  await expect(page.getByRole('main').getByText(title!, { exact: true }).first()).toBeVisible();
});

test('a language someone hides is gone everywhere until they bring it back', async ({ page, viewer }) => {
  await page.goto('/taste?tab=choices');
  const languages = page.getByRole('region', { name: 'Languages' }).or(page.locator('section', { has: page.getByRole('heading', { name: 'Languages' }) })).first();
  await languages.getByRole('radio', { name: 'Never show me' }).click();
  await languages.getByRole('button', { name: 'Korean', exact: true }).click();
  await expect(languages.getByRole('button', { name: 'Korean, hidden' })).toBeVisible();
  await expect.poll(async () => (await viewer.picks()).filter((t) => ['Harbour of Rain', 'The Ninth Witness'].includes(t))).toEqual([]);
  await page.goto('/explore');
  await expect(page.getByText('Korean is hidden, as you asked.')).toBeVisible();
  await expect(page.getByRole('main').getByText('The Ninth Witness', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Korean is hidden, as you asked.')).toBeVisible();
});

test('the swipe deck teaches and can be taken back', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  await page.goto('/taste?tab=teach');
  const deck = page.getByRole('region', { name: 'Titles to answer' });
  const first = await deck.getByRole('group').first().getAttribute('aria-label');
  const loved = page.getByRole('button', { name: 'Loved it' });
  if (isPhone(page)) {
    // The answers sit above the bottom bar, without scrolling.
    const [button, bar] = [await loved.boundingBox(), await page.getByRole('navigation', { name: 'Main' }).last().boundingBox()];
    expect(button!.y + button!.height).toBeLessThanOrEqual(bar!.y);
  }
  await loved.click();
  await expect(page.getByText(`Loved ${first}`).first()).toBeVisible();
  await page.getByRole('button', { name: 'Undo the last one' }).click();
  await expect(deck.getByRole('group', { name: first!, exact: true })).toBeVisible();
  await fitsWidth(page);
});

test('a learned preference can be opened, locked, turned down, forgotten and brought back', async ({ page, viewer }) => {
  await viewer.rate('Orchard Summer', 10);
  await viewer.rate('Cherry Season', 10);
  await page.goto('/taste');
  const liked = page.getByRole('list', { name: 'More of this' }).getByRole('button', { name: /^Romance/ });
  const anywhere = page.getByRole('button', { name: /^Romance/ });
  const memory = page.getByRole('dialog', { name: 'Romance' });
  await liked.click();
  await expect(memory.getByRole('link', { name: 'Orchard Summer' })).toBeVisible();
  await memory.getByRole('button', { name: 'Lock it as it is' }).click();
  await expect(memory.getByRole('button', { name: 'Locked' })).toBeVisible();
  await memory.getByRole('radio', { name: 'Less' }).click();
  await page.keyboard.press('Escape');
  await expect(memory).toHaveCount(0);
  await expect(liked).toHaveCount(0);
  await page.reload();
  await expect(anywhere.getByLabel('Locked')).toBeVisible();
  await anywhere.click();
  await memory.getByRole('button', { name: 'Forget it' }).click();
  await expect(anywhere).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(anywhere).toBeVisible();
});
