import { expect, test } from '@playwright/test';
import type { EventDto, IndividualDto, PersonCard } from '@rodno/shared';
import { accessToken, api, TREE } from './helpers';

/**
 * Zmiana miejsca zdarzenia na osi czasu. Regresja: zdarzenie powiązane z miejscem z tabeli `places` (np. „Polska”) po edycji nazwy dalej pokazywało stare miejsce, bo zmieniała się tylko nazwa, a nie powiązanie.
 * Test dopisuje osobie tymczasowe zdarzenie RESI i na końcu je usuwa.
 */

const MARK = `E2E miejsce ${Date.now()}`;
let token: string;
let personId: string;
let eventId: string | null = null;

test.beforeAll(async () => {
  token = await accessToken();
  const tree = await api<{ id: string }>(token, `/trees/${encodeURIComponent(TREE)}`);
  personId =
    process.env.E2E_PERSON_ID ??
    (await api<PersonCard[]>(token, `/individuals?treeId=${tree.id}&search=Szejna&limit=1`))[0]!.id;
});

test.afterEach(async () => {
  if (eventId) await api(token, `/events/${eventId}`, { method: 'DELETE' }).catch(() => undefined);
  eventId = null;
});

test('API: zmiana nazwy miejsca podmienia też powiązane miejsce', async () => {
  const created = await api<EventDto>(token, `/individuals/${personId}/events`, {
    method: 'POST',
    body: { type: 'RESI', placeName: 'Polska', value: MARK },
  });
  eventId = created.id;

  const patched = await api<EventDto>(token, `/events/${created.id}`, { method: 'PATCH', body: { placeName: 'Lubanie' } });
  expect(patched.place?.name).toBe('Lubanie');

  const custom = `Testowo ${Date.now()}`;
  const renamed = await api<EventDto>(token, `/events/${created.id}`, { method: 'PATCH', body: { placeName: custom } });
  expect(renamed.place?.name).toBe(custom);

  const person = await api<IndividualDto>(token, `/individuals/${personId}`);
  expect(person.events.find((e) => e.id === created.id)?.place?.name).toBe(custom);
});

test('UI: edycja miejsca na osi czasu pokazuje nowe miejsce', async ({ page, context, baseURL }) => {
  const created = await api<EventDto>(token, `/individuals/${personId}/events`, {
    method: 'POST',
    body: { type: 'RESI', placeName: 'Polska', value: MARK },
  });
  eventId = created.id;

  await context.addCookies([{ name: 'rodno_token', value: token, url: baseURL! }]);
  const person = await api<IndividualDto>(token, `/individuals/${personId}`);
  await page.goto(`/pl/tree?p=${personId}`);

  // klik w kafelek osoby w drzewie otwiera panel szczegółów
  await page.locator('main').getByText(person.primaryName, { exact: true }).first().click();
  await page.getByRole('button', { name: 'Edytuj', exact: true }).click();
  await page.getByRole('button', { name: /Oś czasu/ }).first().click();

  const row = page.locator('li', { hasText: MARK });
  await expect(row).toContainText('⌖ Polska');
  await row.hover();
  await row.getByRole('button', { name: '✎' }).click();

  const newPlace = `Testowo ${Date.now()}`;
  await page.getByPlaceholder('np. Warszawa, Mazowieckie, Polska').fill(newPlace);
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();

  await expect(page.locator('li', { hasText: MARK })).toContainText(`⌖ ${newPlace}`);
});
