import { randomUUID } from 'node:crypto';
import { expect, fitsWidth, isPhone, PASSWORD, test } from './viewer.js';

test('a new viewer signs up, answers a few questions and gets picks that respect them', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Email').fill(`${randomUUID()}@example.org`);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/onboarding');

  await page.getByRole('button', { name: 'Start with genres' }).click();
  await page.getByRole('button', { name: 'Thriller', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'And which languages?' })).toBeVisible();
  await page.getByRole('button', { name: 'Korean', exact: true }).click();
  await page.getByRole('radio', { name: 'Never show me' }).click();
  await page.getByRole('button', { name: 'Hindi', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  const fast = page.getByRole('radio', { name: /^Fast/ });
  await fast.press('Space');
  await expect(fast).toBeChecked();
  await page.getByRole('radio', { name: /^Slow burn/ }).click();
  await expect(fast).not.toBeChecked();
  await page.getByText('Plot twists', { exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  const deck = page.getByRole('region', { name: 'Titles to answer' });
  for (const answer of ['Loved it', 'Not seen', 'Loved it']) {
    const title = await deck.getByRole('group').first().getAttribute('aria-label');
    await page.getByRole('button', { name: answer }).click();
    await expect(deck.getByRole('group', { name: title!, exact: true })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'See my first picks' }).click();
  await page.getByRole('button', { name: 'See all my picks' }).click();
  await page.waitForURL('**/for-you');
  await expect(page.getByRole('region', { name: 'Your best picks' }).getByRole('link', { name: 'See details' })).toBeVisible();

  // What was chosen is kept, and can be changed later.
  await page.goto('/explore');
  await expect(page.getByText('Hindi is hidden, as you asked.')).toBeVisible();
  await page.goto('/taste?tab=choices');
  await expect(page.getByRole('button', { name: 'Thriller, enjoyed' })).toBeVisible();
});

test('someone new can continue with Google, and come straight back in later', async ({ page }) => {
  const email = `${randomUUID()}@example.org`;
  const enter = async () => {
    await page.getByRole('link', { name: 'Continue with Google' }).click();
    await page.getByLabel('Account').fill(email);
    await page.getByRole('button', { name: 'Continue' }).click();
  };
  await page.goto('/register');
  await enter();
  await page.waitForURL('**/onboarding');
  await expect(page.getByRole('button', { name: 'Start with genres' })).toBeVisible();

  await page.request.patch('/api/v1/auth/me', { data: { onboardingStatus: 'skipped' }, headers: { origin: 'http://localhost:3100' } });
  await page.context().clearCookies();
  await page.goto('/login?next=/settings');
  await enter();
  await page.waitForURL('**/settings');
  await expect(page.getByText(email).first()).toBeVisible();
});

test.describe('signed out', () => {
  test.use({ expectsErrors: true }); // the browser reports every refused request

  test('signing out ends the session, and only the right password starts a new one', async ({ page, viewer }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');
    await page.getByLabel('Email').fill(viewer.email);
    await page.locator('#password').fill(`${PASSWORD} wrong`);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /password/i })).toBeVisible();
    await page.locator('#password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/for-you');
  });

  test('Google opens an existing account only after its password is given once', async ({ page, viewer }) => {
    const google = async () => {
      await page.context().clearCookies();
      await page.goto('/login');
      await page.getByRole('link', { name: 'Continue with Google' }).click();
      await page.getByLabel('Account').fill(viewer.email);
      await page.getByRole('button', { name: 'Continue' }).click();
    };
    await google();
    await expect(page.getByRole('status').filter({ hasText: 'You already have an account' })).toBeVisible();
    await fitsWidth(page);
    await page.getByLabel('Email').fill(viewer.email);
    await page.locator('#password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/for-you');
    await google();
    await page.waitForURL('**/for-you');
  });

  test('pages for signed-in viewers send everyone else to the login page', async ({ page }) => {
    await page.goto('/watchlist');
    await page.waitForURL('**/login**');
    if (!isPhone(page)) await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
