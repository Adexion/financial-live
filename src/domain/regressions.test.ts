import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlnToGrosze, parseAmountToGroszeStrict } from './types.ts';
import {
  categorizeTransaction,
  applyUserRules,
  normalizeMerchantKey,
  upsertUserRule,
  withCategory,
  DEFAULT_CATEGORIES,
  withAddedDefaultCategories,
} from './categorizer.ts';
import { parseBankCsv, normalizeDate } from './csvParser.ts';

test('amounts with thousand separators parse correctly', () => {
  assert.equal(parsePlnToGrosze('1.234,56'), 123456);
  assert.equal(parsePlnToGrosze('1,234.56'), 123456);
  assert.equal(parsePlnToGrosze('1 234,56 PLN'), 123456);
  assert.equal(parsePlnToGrosze('−5,00'), -500);
  assert.equal(parsePlnToGrosze('+1200'), 120000);
  assert.ok(isNaN(parseAmountToGroszeStrict('Saldo końcowe')));
  assert.ok(isNaN(parseAmountToGroszeStrict('')));
});

test('unparseable dates are rejected instead of becoming today', () => {
  assert.equal(normalizeDate('suma'), '');
  assert.equal(normalizeDate('2026-10-14 12:30:00'), '2026-10-14');
});

test('short keywords match whole words only', () => {
  assert.equal(categorizeTransaction('PARKING MIEJSKI', 'oplata', -500).category, 'Auto i Paliwo');
  assert.notEqual(categorizeTransaction('T-MOBILE', 'abonament', -5000).category, 'Dom i Remont');
  assert.notEqual(categorizeTransaction('Kawiarnia Pod Okonem', 'CARD TRANSACTION', -1500).category, 'Dom i Remont');
  assert.equal(categorizeTransaction('ING Bank Slaski', 'rata', -50000).category, 'Koszty Stałe i Abonamenty');
});

test('CSV footer rows are skipped and salary is not a refund', () => {
  const csv = `Data;Odbiorca;Tytuł;Kwota
2026-10-01;Pracodawca SA;Wynagrodzenie;8 000,00
2026-10-02;Biedronka;Zakupy;-50,00
Suma;;;7 950,00`;
  const parsed = parseBankCsv(csv);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[0].isRefund, false);
});

test('identical rows without balance are kept as separate payments, re-import is deduped', () => {
  const csv = `Data;Odbiorca;Tytuł;Kwota
2026-10-01;Kawiarnia;Kawa;-12,00
2026-10-01;Kawiarnia;Kawa;-12,00`;
  const first = parseBankCsv(csv);
  assert.equal(first.newImported, 2);
  const again = parseBankCsv(csv, new Set(first.transactions.map((t) => t.id)));
  assert.equal(again.newImported, 0);
  assert.equal(again.duplicatesSkipped, 2);
});

test('split debit/credit columns and mBank-style preamble', () => {
  const csv = `mBank S.A.;Lista operacji
#Za okres:;01.10.2026;31.10.2026

#Data operacji;#Opis operacji;#Odbiorca;#Obciążenia;#Uznania
01.10.2026;Zakupy;LIDL;50,00;
02.10.2026;Zwrot;ALLEGRO;;20,00`;
  const parsed = parseBankCsv(csv);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[0].amountInGrosze, -5000);
  assert.equal(parsed.transactions[1].amountInGrosze, 2000);
});

test('"Kwota obciążenia / Kwota uznania" headers use split mode; empty/zero rows skipped', () => {
  const csv = `Data operacji;Kontrahent;Opis;Kwota obciążenia;Kwota uznania
2026-10-01;LIDL;Zakupy;50,00;
2026-10-02;ALLEGRO;Zwrot;;20,00
2026-10-03;BANK;Info;0,00;`;
  const parsed = parseBankCsv(csv);
  assert.deepEqual(parsed.transactions.map((t) => t.amountInGrosze), [-5000, 2000]);
});

test('rows saved with the previous ID format are still recognized as duplicates', async () => {
  const { sha256 } = await import('./sha256.ts');
  const legacy = sha256('2026-10-01|-5000|lidl|none');
  const parsed = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-01;LIDL;Zakupy;-50,00`, new Set([legacy]));
  assert.equal(parsed.newImported, 0);
  assert.equal(parsed.duplicatesSkipped, 1);
});

test('no rule is learned from generic titles or amount-dependent merchants', () => {
  assert.equal(normalizeMerchantKey('Brak danych odbiorcy', 'Płatność web - kod mobilny 12345'), '');
  assert.equal(normalizeMerchantKey('', 'PRZELEW NA TELEFON 600123123'), '');
  assert.equal(normalizeMerchantKey('Apteka Sąsiedzka Zabrze', ''), '');
  assert.deepEqual(upsertUserRule([], '', 'Supermarkety', 'manual'), []);
});

test('card payments without recipient get a merchant key from the title', () => {
  const none = 'Brak danych odbiorcy';
  assert.equal(normalizeMerchantKey(none, 'AUCHAN POLSKA SP. Z O.O.  KATOWICE POL 2026-10-01'), 'AUCHAN');
  assert.equal(normalizeMerchantKey(none, 'ZABKA Z1234 K.1  ZABRZE POL 2026-10-02'), 'ZABKA');
  assert.equal(normalizeMerchantKey(none, 'PAYPAL *NETFLIX COM  4029357733 NLD 2026-10-03'), 'NETFLIX');
  assert.equal(normalizeMerchantKey(none, 'PODATEK OD ODSETEK'), '');
  assert.equal(normalizeMerchantKey(none, 'KAPITALIZACJA ODS.'), '');
});

test('the city never becomes (part of) a merchant key', () => {
  const none = 'Brak danych odbiorcy';
  assert.equal(normalizeMerchantKey(none, 'Allegro Poznan POL 2026-10-04'), 'ALLEGRO');
  assert.equal(normalizeMerchantKey(none, '123 KATOWICE POL 2026-10-01'), '');
  assert.equal(normalizeMerchantKey(none, 'ROSSMANN 123 KATOWICE POL 2026-10-01'), 'ROSSMANN');
  assert.equal(normalizeMerchantKey(none, 'ROSSMANN 123  KATOWICE POL 2026-10-01'), 'ROSSMANN');
  assert.equal(normalizeMerchantKey(none, 'ZABKA Z1234 K.1 ZABRZE POL 2026-10-02'), 'ZABKA');
  assert.equal(normalizeMerchantKey(none, 'STACJA PALIW ORLEN NR 123  GLIWICE POL 2026-10-02'), 'ORLEN');
  assert.equal(normalizeMerchantKey(none, 'SKLEP SPOZYWCZY 12  ZABRZE POL 2026-10-02'), '');
  // merchant names containing generic words still learn
  assert.equal(normalizeMerchantKey(none, 'PRZELEWY24*SKLEP XYZ  POZNAN POL 2026-10-02'), 'XYZ');
  // Curve card prefix is noise: the merchant after it is the key
  assert.equal(normalizeMerchantKey(none, 'CRV*AMIC 1234  ZABRZE POL 2026-10-02'), 'AMIC');
  // recipients keep letter+digit names
  assert.equal(normalizeMerchantKey('4F SPORT', ''), '4F SPORT');
});

test('a real double charge is found even with other payments in between', async () => {
  const { analyzeCadenceAndAnomalies } = await import('./cadenceGuard.ts');
  const { DEFAULT_CATEGORIES } = await import('./categorizer.ts');
  const txs = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-01;;LPP RESERVED 123  KATOWICE POL 2026-10-01;-99,99
2026-10-01;;SMYK SPOLKA AKCYJNA 12  KATOWICE POL 2026-10-01;-45,00
2026-10-01;;LPP RESERVED 123  KATOWICE POL 2026-10-01;-99,99`).transactions;
  const { anomalies } = analyzeCadenceAndAnomalies(txs, DEFAULT_CATEGORIES);
  assert.equal(anomalies.filter((x) => x.type === 'DOUBLE_CHARGE').length, 1);
});

test('card payments at different merchants are not flagged as double charges', async () => {
  const { analyzeCadenceAndAnomalies } = await import('./cadenceGuard.ts');
  const { DEFAULT_CATEGORIES } = await import('./categorizer.ts');
  const [a, b] = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-01;;LPP RESERVED 123  KATOWICE POL 2026-10-01;-99,99
2026-10-01;;SMYK SPOLKA AKCYJNA 12  KATOWICE POL 2026-10-01;-99,99`).transactions;
  const { anomalies } = analyzeCadenceAndAnomalies([a, b], DEFAULT_CATEGORIES);
  assert.equal(anomalies.filter((x) => x.type === 'DOUBLE_CHARGE').length, 0);
});

test('a month view only analyses that month', async () => {
  const { analyzeCadenceAndAnomalies, referenceDateForMonth } = await import('./cadenceGuard.ts');
  const { DEFAULT_CATEGORIES } = await import('./categorizer.ts');
  const txs = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-09-10;;LPP RESERVED 1  KATOWICE POL 2026-09-10;-99,99
2026-09-10;;LPP RESERVED 1  KATOWICE POL 2026-09-10;-99,99
2026-10-10;;SMYK 1  KATOWICE POL 2026-10-10;-45,00`).transactions;
  const doubles = (m: string) =>
    analyzeCadenceAndAnomalies(txs, DEFAULT_CATEGORIES, undefined, m).anomalies.filter((a) => a.type === 'DOUBLE_CHARGE').length;
  assert.equal(doubles('2026-09'), 1);
  assert.equal(doubles('2026-10'), 0);
  // a past month is judged as of its last day, the running month as of today
  assert.equal(referenceDateForMonth('2026-09', new Date(2026, 11, 10)).getDate(), 30);
  assert.equal(referenceDateForMonth('2026-12', new Date(2026, 11, 10)).getDate(), 10);
});

test('new default categories are added to an existing database once, before "Inne Wydatki"', async () => {
  const { DEFAULT_CATEGORIES, withAddedDefaultCategories } = await import('./categorizer.ts');
  const old = DEFAULT_CATEGORIES.filter((c) => !['rozrywka_podroze', 'uslugi_zdrowie', 'dzieci', 'raty_kredyty', 'podatki_oplaty'].includes(c.id));
  const migrated = withAddedDefaultCategories(old);
  assert.equal(migrated.length, old.length + 5);
  assert.equal(migrated[migrated.length - 1].name, 'Inne Wydatki');
  assert.equal(withAddedDefaultCategories(migrated), migrated); // idempotent, same reference
  // no new category plans with the "0 means 4" forecast fallback
  assert.ok(migrated.every((c) => c.maxMonthlyOccurrences > 0));
});

test('known shops land in their own categories, utility e-BOK is a fixed cost', () => {
  const cat = (title: string) => categorizeTransaction('Brak danych odbiorcy', title, -10000).category;
  assert.equal(cat('ebok.myorlen.pl  Warszawa POL 2026-12-04'), 'Koszty Stałe i Abonamenty');
  assert.equal(cat('ORLEN STACJA NR 123 ZABRZE POL 2026-12-04'), 'Auto i Paliwo');
  assert.equal(cat('SMYK SPOLKA AKCYJNA 01  KATOWICE POL 2026-12-06'), 'Dzieci');
  assert.equal(cat('HOME AND YOU 157  KATOWICE POL 2026-12-06'), 'Dom i Remont');
  assert.equal(cat('PAYPAL *PMNTSBVEATS  4029357733 NLD 2026-12-04'), 'Jedzenie i Dostawa');
  assert.equal(cat('Maxi Zoo Polska Sp  z Plac Teatralny 12 Zabrz e POL 2026-12-05'), 'Zwierzęta');
  assert.ok(withAddedDefaultCategories(DEFAULT_CATEGORIES.filter((c) => c.id !== 'zwierzeta')).some((c) => c.name === 'Zwierzęta'));
});

test('cadence guard: purchase date from the card title, compared with the own norm, no extrapolation', async () => {
  const { analyzeCadenceAndAnomalies, purchaseDateOf } = await import('./cadenceGuard.ts');
  const row = (date: string, title: string, zl: number) =>
    ({ ...parseBankCsv(`Data;Odbiorca;Tytuł;Kwota\n${date};;${title};-${zl},00`).transactions[0], category: 'Dom i Remont' });
  // booked on 12-01, bought on 11-29: belongs to November
  assert.equal(purchaseDateOf(row('2026-12-01', 'IKEA Katowice  Katowice POL 2026-11-29', 100)), '2026-11-29');
  assert.equal(purchaseDateOf(row('2026-12-01', 'Przelew', 100)), '2026-12-01');

  // usual 300 zł/month in Dom i Remont; in December 3 shops for 612 zł by the 10th
  const history = ['2026-09', '2026-10', '2026-11'].map((m) => row(`${m}-15`, `IKEA Katowice  Katowice POL ${m}-14`, 300));
  const dec = [
    row('2026-12-08', 'IKEA Katowice  Katowice POL 2026-12-06', 465),
    row('2026-12-06', 'Action A032  Zabrze POL 2026-12-04', 107),
    row('2026-12-09', 'LAWENDOWA WERANDA ZABRZE POL 2026-12-08', 40),
  ];
  const cats = DEFAULT_CATEGORIES.map((c) => (c.name === 'Dom i Remont' ? { ...c, cadenceDays: 30, maxMonthlyOccurrences: 1 } : c));
  const { alerts } = analyzeCadenceAndAnomalies([...history, ...dec], cats, '2026-12-10T12:00:00');
  const dom = alerts.find((a) => a.categoryName === 'Dom i Remont');
  assert.ok(dom);
  // the excess is what was really spent above the norm to date (612 - 300*10/31), not a month-end projection
  assert.equal(dom.projectedExcessGrosze, 61200 - Math.round((30000 * 10) / 31));
  assert.equal(dom.actualMonthlyCount, 3);

  // within the norm: no alert
  const calm = analyzeCadenceAndAnomalies([...history, dec[1]], cats, '2026-12-10T12:00:00').alerts;
  assert.equal(calm.find((a) => a.categoryName === 'Dom i Remont'), undefined);
});

test('forecast = per-category average of complete months, running month not extrapolated', async () => {
  const { buildForecast } = await import('./forecasting.ts');
  const txs = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-08-10;BIEDRONKA;zakupy;-5000,00
2026-09-10;BIEDRONKA;zakupy;-300,00
2026-10-10;BIEDRONKA;zakupy;-600,00
2026-10-12;BIEDRONKA;zwrot;100,00
2026-11-10;BIEDRONKA;zakupy;-900,00
2026-11-11;TAURON;prąd;-250,00
2026-11-15;Klient Sp. z o.o.;Faktura FV/11;10000,00
2026-12-03;BIEDRONKA;zakupy;-1200,00`).transactions.map((t) =>
    t.title === 'zwrot' ? { ...t, category: 'Supermarkety', isRefund: true } : t.title.startsWith('Faktura') ? { ...t, category: 'Przychody / B2B' } : t
  );
  const f = buildForecast(txs, DEFAULT_CATEGORIES, '2026-12', new Date(2026, 11, 10, 12));
  assert.equal(f.targetMonth, '2027-01');
  assert.deepEqual(f.historyMonths, ['2026-09', '2026-10', '2026-11']); // August is outside the window
  const shop = f.rows.find((r) => r.category === 'Supermarkety');
  assert.deepEqual(shop?.monthlyGrosze, [30000, 50000, 90000]); // the refund lowers October
  assert.equal(shop?.averageGrosze, Math.round(170000 / 3));
  assert.equal(shop?.currentMonthGrosze, 120000); // December so far, not ×3
  assert.equal(f.rows.find((r) => r.category === 'Koszty Stałe i Abonamenty')?.group, 'FIXED');
  assert.equal(f.incomeAverageGrosze, Math.round(1000000 / 3));

  // a plan replaces the average in the totals
  const cats = DEFAULT_CATEGORIES.map((c) => (c.name === 'Supermarkety' ? { ...c, customTargetBudgetGrosze: 40000 } : c));
  const planned = buildForecast(txs, cats, '2026-12', new Date(2026, 11, 10, 12));
  assert.equal(planned.totalPlanGrosze, 40000 + Math.round(25000 / 3));

  // a past month is complete: it is part of its own history
  assert.deepEqual(buildForecast(txs, DEFAULT_CATEGORIES, '2026-11', new Date(2026, 11, 10, 12)).historyMonths, ['2026-09', '2026-10', '2026-11']);
});

test('monthly ZUS is detected from transfers, corrections ignored', async () => {
  const { detectMonthlyZus } = await import('./b2bCalculator.ts');
  const txs = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-09-15;ZUS;Składki 09/2026 społeczne;-1500,00
2026-09-15;ZUS;Składka zdrowotna 09/2026;-420,00
2026-10-15;Zakład Ubezpieczeń Społecznych;Składki 10/2026;-1920,00
2026-11-14;ZUS;Składki 11/2026;-1950,00
2026-11-20;ZUS;Wyrównanie składek;-80,20
2026-11-21;Sklep ZUSAMMEN;Zakupy;-20,00`).transactions;
  const zus = detectMonthlyZus(txs);
  assert.equal(zus?.monthlyGrosze, 192000); // median of 1920 / 1920 / 1950
  assert.deepEqual(zus?.monthsUsed, ['2026-09', '2026-10', '2026-11']);
  assert.equal(detectMonthlyZus(txs.filter((t) => !/ZUS|Zakład/.test(t.recipient))), null);

  // recipient-less contribution titles count; an accountant mentioning ZUS and ZUS interest do not
  const other = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-15;;Składka zdrowotna 10/2026;-420,00
2026-10-15;;Składki społeczne 10/2026;-1500,00
2026-10-20;Biuro Rachunkowe Kowalska;Księgowość + ZUS 10/2026;-300,00
2026-10-21;ZUS;Odsetki za zwłokę;-12,00`).transactions;
  assert.equal(detectMonthlyZus(other)?.monthlyGrosze, 192000);

  // a partial latest month (health not yet paid) does not lower the result
  const partial = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-15;ZUS;Składki 10/2026;-1920,00
2026-11-15;ZUS;Składki 11/2026;-1920,00
2026-12-15;ZUS;Składki społeczne 12/2026;-1500,00`).transactions;
  assert.equal(detectMonthlyZus(partial)?.monthlyGrosze, 192000);
});

test('learned user rules override built-in categories and fix flags', () => {
  const [tx] = parseBankCsv(`Data;Odbiorca;Tytuł;Kwota
2026-10-01;FRYZJER ANNA 123;usluga;-80,00`).transactions;
  assert.equal(tx.category, 'Inne Wydatki');
  const key = normalizeMerchantKey(tx.recipient, tx.title);
  assert.equal(key, 'FRYZJER ANNA');
  const rules = upsertUserRule([], key, 'Koszty Stałe i Abonamenty', 'manual');
  const [updated] = applyUserRules([tx], rules);
  assert.equal(updated.category, 'Koszty Stałe i Abonamenty');
  assert.equal(updated.isFixedCost, true);
  assert.equal(withCategory(updated, 'Inne Wydatki').isFixedCost, false);
});
