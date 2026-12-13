import { expect, test } from '@playwright/test';

test.describe('landing', () => {
  test.use({ locale: 'es-CO' });

  test('detects English from the browser language', async ({ browser }) => {
    const ctx = await browser.newContext({ locale: 'en-US' });
    const page = await ctx.newPage();
    await page.goto('/compas/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await ctx.close();
  });

  test('loads, toggles language and opens the app', async ({ page }) => {
    await page.goto('/compas/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('.cta')).toHaveText('Abrir la app');
    await page.locator('#lang').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.cta')).toHaveText('Open the app');
    await page.reload();
    await expect(page.locator('.cta')).toHaveText('Open the app');
    await page.locator('.cta').click();
    await expect(page).toHaveURL(/\/compas\/app\/$/);
    await expect(page.getByTestId('new-project')).toBeVisible();
  });
});

test.describe('app', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/compas/app/');
    await page.evaluate(() => localStorage.setItem('compas.lang', 'es'));
    await page.reload();
  });

  test('empty state', async ({ page }) => {
    await expect(page.getByTestId('empty')).toBeVisible();
  });

  for (const type of ['street', 'field', 'stage'] as const) {
    test(`create ${type} project, persists, delete`, async ({ page }) => {
      const name = `Show ${type}`;
      await page.getByTestId('new-project').click();
      await page.getByTestId('name-input').fill(name);
      await page.getByTestId(`venue-${type}`).click();
      await page.getByTestId('create-submit').click();
      await expect(page.getByTestId('project-title')).toHaveText(name);
      const canvas = page.getByTestId('venue-canvas');
      await expect(canvas).toBeVisible();
      const box = (await canvas.boundingBox())!;
      expect(box.width).toBeGreaterThan(100);

      await page.reload();
      await expect(page.getByTestId('project-title')).toHaveText(name);
      await page.getByTestId('back').click();
      await page.reload();
      await expect(page.getByTestId('project-item')).toHaveCount(1);
      await expect(page.getByTestId('project-item')).toContainText(name);

      await page.getByTestId('project-menu').click();
      await page.getByTestId('delete').click();
      await page.getByTestId('confirm-delete').click();
      await expect(page.getByTestId('empty')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('empty')).toBeVisible();
    });
  }

  test('dialog traps focus and returns it to the opener', async ({ page }) => {
    const fab = page.getByTestId('new-project');
    await fab.focus();
    await fab.click();
    const dialog = page.getByTestId('create-dialog');
    await expect(dialog).toBeVisible();
    const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside()).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(fab).toBeFocused();
  });

  test('rename dialog returns focus to the row menu button', async ({ page }) => {
    await page.getByTestId('new-project').click();
    await page.getByTestId('create-submit').click();
    await page.getByTestId('back').click();
    const menu = page.getByTestId('project-menu');
    await menu.click();
    await page.getByTestId('rename').click();
    await expect(page.getByTestId('rename-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
  });

  test('create dialog validates venue dimensions', async ({ page }) => {
    await page.getByTestId('new-project').click();
    const submit = page.getByTestId('create-submit');
    await expect(submit).toBeEnabled();
    await page.getByTestId('width-input').fill('1');
    await expect(page.getByTestId('width-error')).toBeVisible();
    await expect(submit).toBeDisabled();
    await page.getByTestId('width-input').fill('');
    await expect(page.getByTestId('width-error')).toContainText('Obligatorio');
    await page.getByTestId('width-input').fill('16');
    await page.getByTestId('length-input').fill('99999');
    await expect(page.getByTestId('length-error')).toBeVisible();
    await expect(submit).toBeDisabled();
    await page.getByTestId('length-input').fill('400');
    await expect(page.getByTestId('length-error')).toHaveCount(0);
    await expect(submit).toBeEnabled();
    await page.getByTestId('venue-stage').click();
    await page.getByTestId('depth-input').fill('2');
    await expect(page.getByTestId('depth-error')).toBeVisible();
    await expect(submit).toBeDisabled();
    await page.getByTestId('venue-field').click();
    await expect(submit).toBeEnabled();
  });

  test('Escape closes the create dialog', async ({ page }) => {
    await page.getByTestId('new-project').click();
    await expect(page.getByTestId('name-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('create-dialog')).toHaveCount(0);
  });

  test('unknown project id returns to the list', async ({ page }) => {
    await page.goto('/compas/app/#/p/does-not-exist');
    await expect(page.getByTestId('empty')).toBeVisible();
    await expect(page).toHaveURL(/#\/$/);
  });

  test('rename project', async ({ page }) => {
    await page.getByTestId('new-project').click();
    await page.getByTestId('name-input').fill('Uno');
    await page.getByTestId('create-submit').click();
    await page.getByTestId('back').click();
    await page.getByTestId('project-menu').click();
    await page.getByTestId('rename').click();
    await page.getByTestId('rename-input').fill('Dos');
    await page.getByTestId('rename-submit').click();
    await expect(page.getByTestId('project-item')).toContainText('Dos');
  });

  test('settings: language and theme persist', async ({ page }) => {
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('lang-en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByTestId('theme-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('manifest is served with correct scope', async ({ page }) => {
    const res = await page.request.get('/compas/app/manifest.webmanifest');
    const m = await res.json();
    expect(m.scope).toBe('/compas/app/');
    expect(m.icons.length).toBeGreaterThanOrEqual(3);
  });
});
