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
});
