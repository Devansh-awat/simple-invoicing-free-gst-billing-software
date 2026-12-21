import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** The seeded company, shown as a composition dealer. Nothing is saved, so no other spec is affected. */
async function showAsComposition(page: Page) {
  await page.route('**/api/company/', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const profile = await response.json();
    return route.fulfill({
      response,
      json: {
        ...profile,
        gst_registration_type: 'composition',
        composition_category: 'trader',
        composition_rate: 1,
        composition_rate_custom: false,
        composition_since: '2026-04-01',
      },
    });
  });
}

/** The card's title is the first thing under the sticky header, and not behind it. */
async function expectCardUnderHeader(page: Page) {
  const title = page.locator('#gst-registration .eyebrow');
  await expect(title).toHaveText('GST registration');
  await expect(async () => {
    const card = (await page.locator('#gst-registration').boundingBox())!;
    const header = (await page.locator('.page-header').boundingBox())!;
    const gap = card.y - (header.y + header.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(40);
  }).toPass();
  await expect(title).toBeInViewport();
}

test.describe('Composition scheme badge', () => {
  for (const [name, size] of [['phone', PHONE], ['desktop', DESKTOP]] as const) {
    test(`opens Settings at the GST registration card on a ${name}`, async ({ authedPage: page }) => {
      await page.setViewportSize(size);
      await showAsComposition(page);
      await page.goto('/');

      const badge = page.locator('.sidebar__scheme');
      if (size === PHONE) await page.click('.sidebar-toggle');
      await expect(badge).toContainText('Composition scheme · Trader of goods · 1%');
      await badge.click();
      await expect(page).toHaveURL('/settings/company#gst-registration');
      await expectCardUnderHeader(page);

      // Tapped again from further up the same page, it comes back to the card.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      if (size === PHONE) await page.click('.sidebar-toggle');
      await badge.click();
      await expectCardUnderHeader(page);
    });

    test(`a direct link opens at the GST registration card on a ${name}`, async ({ authedPage: page }) => {
      await page.setViewportSize(size);
      await page.goto('/settings/company#gst-registration');
      await expectCardUnderHeader(page);
    });
  }

  test('Settings still opens at the top without the hash', async ({ authedPage: page }) => {
    await page.goto('/settings/company');
    await expect(page.locator('#gst-registration')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});
