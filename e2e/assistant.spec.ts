import { expect, test } from './viewer.js';

test('answers from the catalogue, shows how it read the request, and keeps the conversation', async ({ page, viewer }) => {
  await viewer.rate('Harbour of Rain', 9);
  await page.goto('/assistant');
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('A Korean thriller');
  await box.press('Enter');
  const log = page.getByRole('log');
  await expect(log.getByText('Looked for: thriller and from South Korea.')).toBeVisible();
  const offered = log.getByRole('article').getByRole('heading');
  await expect(offered.filter({ hasText: 'The Ninth Witness' })).toHaveCount(1);
  // Already rated, so already seen. It may be named as a reason, never offered.
  await expect(offered.filter({ hasText: 'Harbour of Rain' })).toHaveCount(0);

  await box.fill('same, but not Korean');
  await box.press('Enter');
  await expect(log.getByText('Left out: titles from South Korea.')).toBeVisible();
  await page.reload();
  await expect(log.getByText('Left out: titles from South Korea.')).toBeVisible();
  await expect(log.getByText('A Korean thriller', { exact: true })).toBeVisible();
});
