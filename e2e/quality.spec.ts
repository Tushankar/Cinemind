import { createRequire } from 'node:module';
import type { AxeResults } from 'axe-core';
import { expect, fitsWidth, isPhone, test } from './viewer.js';

const axe = createRequire(import.meta.url).resolve('axe-core');
const PAGES = ['/for-you', '/discover', '/explore', '/search', '/assistant', '/watchlist', '/history', '/ratings', '/taste', '/taste?tab=choices', '/taste?tab=teach', '/taste?tab=log', '/settings'];

for (const path of PAGES) {
  test(`${path} is accessible, fits the screen and is easy to press`, async ({ page, viewer }) => {
    await viewer.rate('Harbour of Rain', 9);
    await viewer.rate('Orchard Summer', 3);
    await page.emulateMedia({ reducedMotion: 'reduce' }); // colours are judged at rest, not halfway through a fade
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
    await expect(page.getByRole('status', { name: /^Loading/ })).toHaveCount(0);
    await page.waitForTimeout(400);
    await fitsWidth(page);

    await page.addScriptTag({ path: axe });
    const { violations } = await page.evaluate(() => (window as unknown as { axe: { run: (o: object) => Promise<AxeResults> } }).axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }));
    expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join(' | ')}`)).toEqual([]);

    if (isPhone(page)) {
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('main button, main a, nav a, header button, header a')].flatMap((el) => {
          const [box, after] = [el.getBoundingClientRect(), getComputedStyle(el, '::after')];
          const hidden = !box.width || el.closest('[inert], [aria-hidden=true]') || getComputedStyle(el).visibility === 'hidden' || getComputedStyle(el).opacity === '0';
          const inText = getComputedStyle(el).display === 'inline'; // a link inside a sentence follows its line height
          const height = after.position === 'absolute' && after.content !== 'none' ? Math.max(box.height, parseFloat(after.height) || 0) : box.height;
          return !hidden && !inText && height < 43.5 ? [`${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40)} ${Math.round(height)}px`] : [];
        }),
      );
      expect([...new Set(small)], 'too small for a finger').toEqual([]);
    }
  });
}
