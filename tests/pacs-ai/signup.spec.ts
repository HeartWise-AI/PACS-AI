import { test, expect } from '@playwright/test';

/**
 * Sign-up needs the Cloudflare Turnstile site key inside the built viewer. A build
 * without it still looks fine to signed-in users, but nobody invited can register.
 * Nothing is submitted here.
 */
test.use({ storageState: { cookies: [], origins: [] }, locale: 'fr-CA' });

test('the sign-up page offers its verification', async ({ page }) => {
  await page.goto('/register');
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  await expect(
    page.locator('input[name="cf-turnstile-response"]'),
    'the verification widget is rendered (is APP_PUBLIC_TURNSTILE_SITE_KEY in the build?)'
  ).toBeAttached({ timeout: 20_000 });
  await expect(
    page.getByText(/vérification d'inscription est indisponible|verification is unavailable/i)
  ).toHaveCount(0);
});
