import { expect, test } from './viewer.js';

test('the lens in the bar can be dragged to another page', async ({ page, viewer }) => {
  await viewer.rate('Harbour of Rain', 9);
  await page.goto('/for-you');
  const bar = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true });
  const from = (await bar.getByRole('link', { name: 'For you' }).boundingBox())!;
  const to = (await bar.getByRole('link', { name: 'Taste' }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  // Holding it is only looking. Letting go decides.
  await expect(page).toHaveURL(/for-you/);
  await page.mouse.up();
  await expect(page).toHaveURL(/taste/);
  await expect(bar.getByRole('link', { name: 'Taste' })).toHaveAttribute('data-lit');
});

test('open menus stay on the screen', async ({ page, viewer }) => {
  await viewer.rate('Harbour of Rain', 9);
  await page.goto('/for-you');
  await expect(page.getByRole('region', { name: 'Your best picks' })).toBeVisible();
  const width = page.viewportSize()!.width;
  for (const name of ['List', 'Type', 'Tonight']) {
    await page.getByRole('combobox', { name }).click();
    const list = page.getByRole('listbox', { name });
    await expect(list.getByRole('option').first()).toBeVisible();
    await expect.poll(async () => { const b = (await list.boundingBox())!; return b.x >= 0 && b.x + b.width <= width; }, { message: `${name} fits` }).toBe(true);
    await page.keyboard.press('Escape');
  }
});

test('a switch can be dragged, and the keyboard still works', async ({ page, viewer }) => {
  expect(viewer).toBeTruthy();
  await page.goto('/settings');
  const toggle = page.getByRole('switch').first();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const at = (await toggle.boundingBox())!;
  await page.mouse.move(at.x + 16, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 42, at.y + at.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
});
