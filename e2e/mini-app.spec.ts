import { expect, test, type Page } from '@playwright/test';

test('dark Telegram theme preserves a readable participant view', async ({
  page,
}, testInfo) => {
  await mockTelegram(page, 'dark');
  await page.goto('/e/Circle26');
  await expect(
    page.getByRole('button', { name: 'Get my invite link' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(
    page.getByRole('heading', { name: /Grow your circle/ }),
  ).toHaveCSS('color', 'rgb(224, 232, 217)');
  await expect(page.locator('html')).toHaveCSS(
    'background-color',
    'rgb(23, 37, 29)',
  );
  await page.screenshot({
    path: testInfo.outputPath('dark.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test('a new admin receives actionable community setup guidance', async ({
  page,
}) => {
  await mockTelegram(page);
  await page.route('**/api/chats', (route) => route.fulfill({ json: [] }));
  await page.goto('/admin');
  await expect(
    page.getByRole('heading', { name: 'Your first community starts here' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Refresh communities' }),
  ).toBeVisible();
});

// Fixtures are intercepted inside the test browser. Production code always
// talks to the real API and has no demo identity or authentication bypass.
const chat = {
  id: '-100123',
  title: 'The Sunday Circle',
  type: 'supergroup',
  username: 'sundaycircle',
  botStatus: 'active',
  canInvite: true,
  canPost: true,
};
const eventId = '00000000-0000-4000-8000-000000000001';
const event = {
  id: eventId,
  shortId: 'Circle26',
  chatId: chat.id,
  title: 'Good people, growing together',
  startsAt: new Date(Date.now() - 86400000).toISOString(),
  endsAt: new Date(Date.now() + 6 * 86400000).toISOString(),
  cutoffAt: new Date(Date.now() + 6 * 86400000).toISOString(),
  createdAt: new Date().toISOString(),
  status: 'active',
  minStayHours: 24,
  winnerCount: 3,
  prizeText:
    'A little thank-you for our top three connectors.\n1st: community gift box · 2nd & 3rd: Sunday coffee on us',
  useJoinRequests: true,
  chat,
  _count: { participants: 24, referrals: 96 },
};
const summary = {
  participants: 24,
  verified: 68,
  pending: 21,
  left: 7,
  rejected: 0,
  winners: [],
  joinsByDay: [
    { date: '2026-11-25', joins: 8, verified: 8 },
    { date: '2026-11-26', joins: 14, verified: 14 },
    { date: '2026-11-27', joins: 11, verified: 11 },
    { date: '2026-11-28', joins: 24, verified: 19 },
    { date: '2026-11-29', joins: 18, verified: 12 },
    { date: '2026-11-30', joins: 21, verified: 4 },
  ],
};
const names = [
  'Amelia Chen',
  'Noah Williams',
  'Sofia Patel',
  'Oliver Kim',
  'Isla Thompson',
];
const leaderboard = names.map((name, index) => ({
  participantId: String(index),
  userId: String(index + 1),
  rank: index + 1,
  name,
  username: name.toLowerCase().split(' ')[0],
  verified: [18, 15, 12, 9, 7][index],
  pending: [4, 3, 6, 1, 2][index],
  left: 0,
  rejected: 0,
  reachedAt: null,
}));

async function mockTelegram(page: Page, theme: 'light' | 'dark' = 'light') {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.Telegram = { WebApp: { initData: 'test-browser-only', initDataUnsafe: {}, colorScheme: '${theme}', ready(){}, expand(){}, openTelegramLink(url){ window.__sharedUrl = url; }, shareMessage(id, done){ if(done) done(true); }, BackButton: { show(){},hide(){},onClick(){},offClick(){} } } };`,
    }),
  );
  let hasLink = false;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    let body: unknown;
    if (path === '/me') body = { id: '1', firstName: 'Amelia', hasChats: true };
    else if (path === '/chats') body = [chat];
    else if (
      path === `/chats/${chat.id}/events` &&
      route.request().method() === 'POST'
    )
      body = { ...event, ...route.request().postDataJSON(), status: 'draft' };
    else if (path === `/chats/${chat.id}/events`) body = [event];
    else if (path === `/events/${eventId}`) body = event;
    else if (path.endsWith('/summary')) body = summary;
    else if (path.endsWith('/leaderboard')) body = leaderboard;
    else if (path === '/e/Circle26') body = { ...event, winners: [] };
    else if (path.endsWith('/me'))
      body = {
        inviteLink: hasLink ? 'https://t.me/+circle-personal' : null,
        rank: 3,
        verified: 12,
        pending: 6,
        left: 0,
        rejected: 0,
        nextPrizeDistance: 0,
      };
    else if (path.endsWith('/link')) {
      hasLink = true;
      body = { inviteLink: 'https://t.me/+circle-personal' };
    } else if (path.endsWith('/share')) body = { id: 'prepared-share-id' };
    else if (path.endsWith('/end') || path.endsWith('/cancel'))
      body = { ...event, status: 'ended' };
    else
      return route.fulfill({
        status: 404,
        json: { error: { message: `Unknown fixture route: ${path}` } },
      });
    await route.fulfill({ json: body });
  });
}

test('a regular browser explains how to open the Mini App', async ({
  page,
}) => {
  await page.route('https://telegram.org/js/telegram-web-app.js', (route) =>
    route.fulfill({ body: '' }),
  );
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: 'Open in Telegram' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: /Every connection/ }),
  ).toBeVisible();
});

test('admin can view the dashboard and confirm ending early', async ({
  page,
}, testInfo) => {
  await mockTelegram(page);
  await page.goto(`/admin/events/${eventId}`);
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByText('Amelia Chen')).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('admin.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'End invites early' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Keep event' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test('event form validates dates and saves a real-shaped draft request', async ({
  page,
}) => {
  await mockTelegram(page);
  await page.goto(`/admin/chats/${chat.id}/new`);
  await page.getByLabel('Event name').fill('Our winter welcome');
  await page.getByLabel('Starts', { exact: true }).fill('2027-01-02T10:00');
  await page.getByLabel('Ends', { exact: true }).fill('2027-01-01T10:00');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(
    page.getByText('End time must be after start time.'),
  ).toBeVisible();
  await page.getByLabel('Ends', { exact: true }).fill('2027-01-09T10:00');
  const saved = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && request.url().includes('/events'),
  );
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await saved).postDataJSON()).toMatchObject({
    title: 'Our winter welcome',
    minStayHours: 24,
    winnerCount: 3,
  });
  await expect(page).toHaveURL(new RegExp(`/admin/events/${eventId}$`));
});

test('participant gets a link and shares a native Telegram card', async ({
  page,
}, testInfo) => {
  await mockTelegram(page);
  await page.goto('/e/Circle26');
  await expect(
    page.getByRole('heading', { name: /Grow your circle/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Get my invite link' }).click();
  await expect(page.getByLabel('Your invite link')).toHaveValue(
    'https://t.me/+circle-personal',
  );
  await page.getByRole('button', { name: 'Share invite' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Your invite is on its way.',
  );
  await page.screenshot({
    path: testInfo.outputPath('participant.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test('authentication errors give a clear recovery message', async ({
  page,
}) => {
  await mockTelegram(page);
  await page.route('**/api/me', (route) =>
    route.fulfill({
      status: 401,
      json: {
        error: { message: 'Open the Mini App again in Telegram to sign in.' },
      },
    }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText(
    'Open the Mini App again',
  );
});
