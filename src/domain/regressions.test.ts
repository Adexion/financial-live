import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlnToGrosze, parseAmountToGroszeStrict } from './types.ts';
import { categorizeTransaction, applyUserRules, normalizeMerchantKey, upsertUserRule, withCategory } from './categorizer.ts';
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
