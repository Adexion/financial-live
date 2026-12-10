import type { B2BProfile, Transaction } from './types.ts';

export interface B2BSplitResult {
  grossRevenueGrosze: number;
  netRevenueGrosze: number;
  vatOutputGrosze: number;
  pitDueGrosze: number;
  zusDueGrosze: number;
  totalTaxReserveGrosze: number;
  takeHomeDisposableIncomeGrosze: number;
  businessCostsGrosze: number;
  vatInputDeductedGrosze: number;
  taxesPaidToUsZusGrosze: number;
  remainingTaxReserveGrosze: number;
}

export const DEFAULT_B2B_PROFILE: B2BProfile = {
  name: 'Programista B2B (Ryczałt 12%)',
  vatRatePercent: 23,
  pitRatePercent: 12,
  zusFixedGrosze: 160000, // 1600.00 PLN (Duży ZUS z chorobowym)
  taxType: 'RYCZALT_12',
};

/**
 * Calculates monthly B2B breakdown, tax reserves, and business cost deductions
 */
export function calculateB2BMonthlySummary(
  transactions: Transaction[],
  b2bProfile: B2BProfile,
  yearMonth?: string // e.g. "2026-10"
): B2BSplitResult {
  let grossRevenueGrosze = 0;
  let businessCostsGrosze = 0;
  let taxesPaidToUsZusGrosze = 0;

  const filtered = yearMonth 
    ? transactions.filter(t => t.date.startsWith(yearMonth))
    : transactions;

  for (const t of filtered) {
    if (t.isInternalTransfer) continue;

    // Check if tax transfer to ZUS / US
    const text = `${t.recipient} ${t.title}`.toUpperCase();
    const isTaxOfficeOrZus = 
      text.includes('ZAKŁAD UBEZPIECZEŃ SPOŁECZNYCH') || 
      text.includes('ZUS') || 
      text.includes('URZĄD SKARBOWY') || 
      text.includes('URZAD SKARBOWY') || 
      text.includes('FIRST SKARBOWY') ||
      text.includes('PODATEK VAT') ||
      text.includes('PODATEK PIT') ||
      text.includes('MIKRORACHUNEK');

    if (t.amountInGrosze < 0 && isTaxOfficeOrZus) {
      taxesPaidToUsZusGrosze += Math.abs(t.amountInGrosze);
      continue;
    }

    // Revenue
    if (t.amountInGrosze > 0 && (t.category === 'Przychody / B2B' || text.includes('FAKTURA') || text.includes('B2B') || text.includes('KONTRAKT'))) {
      grossRevenueGrosze += t.amountInGrosze;
    }

    // B2B business cost
    if (t.amountInGrosze < 0 && (t.isB2BCost || t.category === 'Koszty Firmowe (JDG)')) {
      businessCostsGrosze += Math.abs(t.amountInGrosze);
    }
  }

  // Calculate Net Revenue from Gross (assuming Gross = Net * (1 + VAT%))
  // Net = Gross / (1 + vatRate/100)
  const vatMultiplier = 1 + (b2bProfile.vatRatePercent / 100);
  const netRevenueGrosze = grossRevenueGrosze > 0 
    ? Math.round(grossRevenueGrosze / vatMultiplier)
    : 0;
  
  const vatOutputGrosze = grossRevenueGrosze - netRevenueGrosze;

  // Calculate VAT input from business costs (e.g. 23% VAT on laptop, software)
  const vatInputDeductedGrosze = businessCostsGrosze > 0
    ? Math.round(businessCostsGrosze - (businessCostsGrosze / vatMultiplier))
    : 0;

  // Net VAT due after deductible business expenses
  const netVatDueGrosze = Math.max(0, vatOutputGrosze - vatInputDeductedGrosze);

  // PIT calculation:
  // If Ryczałt: PIT = netRevenue * pitRate (expenses do not reduce income base, but reduce VAT)
  // If Liniowy 19%: PIT = (netRevenue - businessCostsNet) * 19%
  let pitDueGrosze = 0;
  if (b2bProfile.taxType === 'LINIOWY_19') {
    const netBusinessCosts = businessCostsGrosze - vatInputDeductedGrosze;
    const taxableBase = Math.max(0, netRevenueGrosze - netBusinessCosts);
    pitDueGrosze = Math.round(taxableBase * (b2bProfile.pitRatePercent / 100));
  } else {
    // Ryczałt or default
    pitDueGrosze = Math.round(netRevenueGrosze * (b2bProfile.pitRatePercent / 100));
  }

  // ZUS: apply if revenue exists or default
  const zusDueGrosze = grossRevenueGrosze > 0 ? b2bProfile.zusFixedGrosze : 0;

  // Total Tax Reserve that must be set aside
  const totalTaxReserveGrosze = netVatDueGrosze + pitDueGrosze + zusDueGrosze;

  // Take-home disposable income for household
  // Disposable = Gross - Tax Reserve - Business Costs
  const takeHomeDisposableIncomeGrosze = Math.max(
    0,
    grossRevenueGrosze - totalTaxReserveGrosze - businessCostsGrosze
  );

  // Remaining tax reserve after actual tax transfers
  const remainingTaxReserveGrosze = Math.max(0, totalTaxReserveGrosze - taxesPaidToUsZusGrosze);

  return {
    grossRevenueGrosze,
    netRevenueGrosze,
    vatOutputGrosze: netVatDueGrosze,
    pitDueGrosze,
    zusDueGrosze,
    totalTaxReserveGrosze,
    takeHomeDisposableIncomeGrosze,
    businessCostsGrosze,
    vatInputDeductedGrosze,
    taxesPaidToUsZusGrosze,
    remainingTaxReserveGrosze,
  };
}

/** The institution as the recipient (or ZUS's NRB "60000002 6…" anywhere in the text). */
const ZUS_RECIPIENT_RE = /(^|[^A-ZĄĆĘŁŃÓŚŹŻ])ZUS([^A-ZĄĆĘŁŃÓŚŹŻ]|$)|ZAK[ŁL]AD UBEZPIECZE[ŃN] SPO[ŁL]ECZNYCH/;
const ZUS_ACCOUNT_RE = /\d{2}\s?6000\s?0002\s?6/;
/** Contribution titles, accepted only when the recipient is not some other named party. */
const ZUS_TITLE_RE =
  /SK[ŁL]ADK\w*\s+(ZDROWOTN|SPO[ŁL]ECZN|EMERYT|RENT|WYPADK|FUNDUSZ PRACY)|(^|[^A-ZĄĆĘŁŃÓŚŹŻ])(DRA|ZUS)([^A-ZĄĆĘŁŃÓŚŹŻ]|$)/;
/** One-off corrections and interest are not the monthly contribution. */
const ZUS_ONE_OFF_RE = /WYR[ÓO]WNANIE|KOREKTA|ZWROT|NADP[ŁL]AT|ODSETK/;

function isZusPayment(t: Transaction): boolean {
  const recipient = t.recipient.toUpperCase();
  const title = t.title.toUpperCase();
  if (ZUS_ONE_OFF_RE.test(`${recipient} ${title}`)) return false;
  if (ZUS_RECIPIENT_RE.test(recipient) || ZUS_ACCOUNT_RE.test(`${recipient} ${title}`)) return true;
  // no named recipient (empty column or just an account number): trust a contribution title
  const anonymousRecipient = !/[A-ZĄĆĘŁŃÓŚŹŻ]{3}/.test(recipient.replace('BRAK DANYCH ODBIORCY', ''));
  return anonymousRecipient && ZUS_TITLE_RE.test(title);
}

export interface ZusDetection {
  monthlyGrosze: number;
  monthsUsed: string[]; // YYYY-MM
  paymentCount: number;
}

/**
 * Typical monthly ZUS contribution from the imported transfers: the median of the latest (up to 3)
 * monthly totals. Social and health contributions paid separately add up per month.
 * Null when no regular ZUS payments are found (e.g. the business account was not imported).
 */
export function detectMonthlyZus(transactions: Transaction[]): ZusDetection | null {
  const byMonth = new Map<string, { total: number; count: number }>();
  for (const t of transactions) {
    if (t.amountInGrosze >= 0 || !isZusPayment(t)) continue;
    const month = t.date.slice(0, 7);
    const entry = byMonth.get(month) ?? { total: 0, count: 0 };
    entry.total += Math.abs(t.amountInGrosze);
    entry.count += 1;
    byMonth.set(month, entry);
  }
  if (byMonth.size === 0) return null;
  // latest 3 months; a month far below the others is partial (e.g. health contribution not paid yet)
  const recent = [...byMonth.keys()].sort().slice(-3);
  const max = Math.max(...recent.map((m) => byMonth.get(m)!.total));
  const latest = recent.filter((m) => byMonth.get(m)!.total >= max * 0.8);
  // lower middle: a month with a doubled payment (late + current) must not win
  const totals = latest.map((m) => byMonth.get(m)!.total).sort((a, b) => a - b);
  return {
    monthlyGrosze: totals[Math.floor((totals.length - 1) / 2)],
    monthsUsed: latest,
    paymentCount: latest.reduce((sum, m) => sum + byMonth.get(m)!.count, 0),
  };
}
