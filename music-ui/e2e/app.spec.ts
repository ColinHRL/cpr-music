import { expect, test } from '@playwright/test';

function createTrack(scheduleId: number, title: string, artist: string) {
  return {
    album: '',
    artist,
    cat_num: '',
    composer: '',
    conductor: '',
    date: '2026-12-13',
    icon_path: '',
    image_url: '',
    in_key: '',
    info_url_line_2: '',
    info_url_line_3: '',
    label: '',
    label_num: '',
    line_1: '',
    line_2: '',
    line_3: '',
    link_path: '',
    opus: '',
    orchestra: '',
    runtime: '00:03:00',
    schedule_id: scheduleId,
    soloist1: '',
    soloist2: '',
    soloist3: '',
    soloist4: '',
    soloist5: '',
    soloist6: '',
    time: '12:00:00',
    title,
  };
}

test.beforeEach(async ({ page }) => {
  await page.route('https://playlist.cprnetwork.org/**', async (route) => {
    const station = route.request().url().includes('KVOD')
      ? 'classical'
      : route.request().url().includes('KCFR')
        ? 'news'
        : 'indie';
    const title = `${station} current track`;
    const artist = `${station} artist`;

    await route.fulfill({
      json: [createTrack(100, title, artist), createTrack(99, `${station} previous`, 'Artist 2')],
    });
  });
  await page.route('https://stream*.cprnetwork.org/**', (route) => route.abort());
});

test('loads the player, playlist, and default volume', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle('Indie - CPR');
  await expect(page.getByRole('heading', { name: 'indie current track' })).toBeVisible();
  await expect(page.getByText('indie current track by indie artist')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveValue('0.5');
  await expect
    .poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.volume))
    .toBe(0.25);
});

test('switches stations and refreshes the playlist', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'indie current track' })).toBeVisible();

  await page.getByRole('button', { name: 'Classical' }).click();

  await expect(page).toHaveTitle('Classical - CPR');
  await expect(page.getByRole('button', { name: 'Classical' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'classical current track' })).toBeVisible();
  await expect(page.getByText('classical current track by classical artist')).toBeVisible();
});
