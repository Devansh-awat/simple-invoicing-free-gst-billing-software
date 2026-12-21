import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

/** Settings → Document templates → New template. Nothing here is saved, so no other spec is affected. */
async function newTemplate(page: Page) {
  await page.goto('/settings/templates');
  await page.getByRole('button', { name: 'New template' }).click();
  await expect(page.locator('#tpl-html')).not.toHaveValue('');
}

const preview = (page: Page) => page.frameLocator('iframe[title="Template preview"]');

test.describe('Document templates', () => {
  test('the starter shows the GST on a tax invoice, and none on a delivery challan', async ({ authedPage: page }) => {
    await newTemplate(page);
    for (const text of ['Taxable value', 'CGST', 'SGST', 'Total GST', 'Place of supply', 'Authorised Signatory']) {
      await expect(preview(page).getByText(text).first()).toBeVisible();
    }
    // An untouched starter follows the types ticked.
    await page.getByLabel('Tax Invoice', { exact: true }).uncheck();
    await page.getByLabel('Delivery Challan', { exact: true }).check();
    await expect(preview(page).getByText('Delivery Challan')).toBeVisible();
    await expect(preview(page).getByText('CGST')).toHaveCount(0);
    await expect(page.locator('#tpl-html-problem')).toHaveCount(0);
  });

  test('a tax invoice template without the GST amounts is refused under the HTML box', async ({ authedPage: page }) => {
    await newTemplate(page);
    await page.fill('#tpl-html', '<h1>{{ document.title }}</h1><p>{{ totals.grand_total }}</p>');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#tpl-html-problem')).toContainText('A tax invoice must show the GST amounts. Add {{ totals.total_tax }}');
  });

  test('on a phone the quick preview shows the whole width of the page', async ({ authedPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await newTemplate(page);
    const amount = preview(page).getByRole('columnheader', { name: 'Amount' });
    await expect(amount).toBeVisible();
    await expect(async () => {
      const box = (await page.locator('.tpl-preview').boundingBox())!;
      const cell = (await amount.boundingBox())!;
      expect(cell.x + cell.width).toBeLessThanOrEqual(box.x + box.width);
    }).toPass();
  });

  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    test(`a refused press shows its message at ${width}x${height}, every time`, async ({ authedPage: page }) => {
      await page.setViewportSize({ width, height });
      await newTemplate(page);
      const problem = page.locator('#tpl-html-problem');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const press = async (name: string, text: string) => {
        await button(name).scrollIntoViewIfNeeded();
        await expect(problem).not.toBeInViewport();
        await button(name).click();
        await expect(problem).toContainText(text);
        await expect(problem).toBeInViewport({ ratio: 1 });
        await expect(problem).toBeFocused();
      };

      // Edited, so ticking a type without GST no longer swaps the starter, and the GST rows are refused.
      await page.locator('#tpl-html').press('End');
      await page.locator('#tpl-html').pressSequentially(' ');
      await page.getByLabel('Delivery Challan', { exact: true }).check();
      const refused = 'is a GST variable';
      for (const name of ['Save', 'Save', 'Check', 'Preview PDF']) await press(name, refused);

      // Nothing ticked: the page can say so itself.
      await page.getByLabel('Delivery Challan', { exact: true }).uncheck();
      await expect(problem).toHaveCount(0);
      await page.getByLabel('Tax Invoice', { exact: true }).uncheck();
      await press('Save', 'Tick at least one document type');
      await page.getByLabel('Tax Invoice', { exact: true }).check();
      await expect(problem).toHaveCount(0);

      await page.fill('#tpl-name', '');
      await press('Save', 'Give the template a name.');
      await page.fill('#tpl-name', 'Letterhead');

      await page.fill('#tpl-css', '</style>');
      await expect(problem).not.toContainText('Give the template a name.');
      await press('Check', "The CSS cannot contain '</style>'.");
      await page.fill('#tpl-css', '');
      await expect(problem).toHaveCount(0);

      // No answer from the server.
      await page.route('**/document-templates/', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
      await press('Save', '');
      await expect(problem).not.toBeEmpty();
    });

    test(`typing a mistake never moves the page or the focus at ${width}x${height}`, async ({ authedPage: page }) => {
      await page.setViewportSize({ width, height });
      await newTemplate(page);
      const html = page.locator('#tpl-html');
      const problem = page.locator('#tpl-html-problem');
      // The box near the bottom edge, so its message is below the screen.
      await html.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - window.innerHeight + 120));
      await html.evaluate((el: HTMLTextAreaElement) => { el.focus({ preventScroll: true }); el.setSelectionRange(0, 0); });
      await html.pressSequentially('a');
      const before = await page.evaluate(() => window.scrollY);
      await html.pressSequentially('{{ company.nmae }}');
      await expect(problem).toContainText("company.nmae");
      await expect(problem).not.toBeInViewport();
      await expect(html).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
      await html.pressSequentially('b');
      await expect(html).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
    });
  }
});
