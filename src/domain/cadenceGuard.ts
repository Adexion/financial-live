import type { Transaction, CategoryContract, CadenceGuardAlert, FinancialAnomaly } from './types.ts';
import { formatGrosze } from './types.ts';
import { normalizeMerchantKey } from './categorizer.ts';

/**
 * Who was paid. Card payments often have no recipient (merchant sits in the title), so comparing
 * raw recipients made every card payment "the same merchant" and produced false double charges.
 */
const merchantOf = (t: Transaction) =>
  normalizeMerchantKey(t.recipient, t.title) ||
  // no stable key: compare the text without dates / reference numbers, which differ per row
  `${t.recipient}|${t.title}`.replace(/\d[\d\-./]*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const merchantLabel = (t: Transaction) =>
  t.recipient && t.recipient !== 'Brak danych odbiorcy' ? t.recipient : t.title;

const CARD_DATE_RE = /(\d{4}-\d{2}-\d{2})\s*$/;

/** Card payments are booked 1-3 days later; their title ends with the real purchase date. */
export function purchaseDateOf(t: Transaction): string {
  const match = CARD_DATE_RE.exec(t.title.trim());
  if (!match) return t.date;
  const lagDays = (Date.parse(t.date) - Date.parse(match[1])) / 86_400_000;
  return lagDays >= 0 && lagDays <= 10 ? match[1] : t.date;
}

export interface CadenceAnalysisResult {
  alerts: CadenceGuardAlert[];
  anomalies: FinancialAnomaly[];
  totalProjectedExcessGrosze: number;
}

/** Last day of a past month, today for the running month (local time, no UTC shift). */
export function referenceDateForMonth(month: string, now: Date = new Date()): Date {
  const [year, monthNo] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNo, 0, 12);
  return now < lastDay && now.getFullYear() === year && now.getMonth() === monthNo - 1 ? now : lastDay;
}

/**
 * Cadence Guard Engine: Analyzes purchase frequencies, broken rhythms,
 * budget leaks, double charges, and subscription price spikes.
 */
export function analyzeCadenceAndAnomalies(
  allTransactions: Transaction[],
  categories: CategoryContract[],
  referenceDateStr?: string, // default current date
  /** YYYY-MM: analyse that month (pace as of its last day, or today for the running month) */
  month?: string
): CadenceAnalysisResult {
  const refDate = referenceDateStr ? new Date(referenceDateStr) : month ? referenceDateForMonth(month) : new Date();
  // nothing after the analysed month may influence it (e.g. a later price is not a spike "now")
  const transactions = month ? allTransactions.filter((t) => t.date <= `${month}-31`) : allTransactions;
  const currentYear = refDate.getFullYear();
  const currentMonth = refDate.getMonth(); // 0-indexed
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const dayOfMonth = Math.max(1, refDate.getDate());
  const yearMonthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;

  const monthKey = (offset: number) => {
    const d = new Date(currentYear, currentMonth - offset, 1, 12);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  // Expenses by the day of the purchase (card rows are booked days later), excluding transfers
  const expenses = transactions
    .filter((t) => t.amountInGrosze < 0 && !t.isInternalTransfer)
    .map((t) => ({ t, day: purchaseDateOf(t) }));
  const monthsWithData = new Set(transactions.map((t) => purchaseDateOf(t).slice(0, 7)));
  // up to 3 previous months present in the imported data: the user's own norm
  const historyMonths = [1, 2, 3].map(monthKey).filter((m) => monthsWithData.has(m));

  const alerts: CadenceGuardAlert[] = [];
  let totalProjectedExcessGrosze = 0;

  // 1. Spending pace per category vs the user's norm (or vs the contract, without history)
  for (const cat of categories) {
    if (cat.type !== 'LIFE_COST') continue; // Cadence guard monitors living costs
    if (!cat.cadenceDays || cat.cadenceDays <= 0) continue;
    const inCategory = expenses.filter(({ t }) => t.category === cat.name || t.category === cat.id);
    const summarize = (rows: typeof inCategory) => ({
      spent: rows.reduce((sum, r) => sum + Math.abs(r.t.amountInGrosze), 0),
      events: cat.sameDayAsOneEvent ? new Set(rows.map((r) => r.day)).size : rows.length,
    });

    const now = summarize(
      inCategory.filter((r) => r.day.startsWith(yearMonthPrefix) && Number(r.day.slice(8, 10)) <= dayOfMonth)
    );
    if (now.events === 0) continue;
    const actualIntervalDays = Number((dayOfMonth / now.events).toFixed(1));

    if (historyMonths.length > 0) {
      const history = historyMonths.map((m) => summarize(inCategory.filter((r) => r.day.startsWith(m))));
      const usualMonthly = Math.round(history.reduce((s, h) => s + h.spent, 0) / history.length);
      const usualEventsMonthly = history.reduce((s, h) => s + h.events, 0) / history.length;
      const usualToDate = Math.round((usualMonthly * dayOfMonth) / daysInMonth);
      const usualEventsToDate = Math.round((usualEventsMonthly * dayOfMonth) / daysInMonth);
      const overspend = now.spent - usualToDate;
      // one bigger shopping early in the month is not a broken habit
      const isOver =
        (now.spent > usualMonthly && now.spent - usualMonthly >= 5000) ||
        (dayOfMonth >= 7 && overspend >= Math.max(10000, usualToDate * 0.3));
      if (!isOver) continue;

      totalProjectedExcessGrosze += overspend;
      alerts.push({
        id: `cadence-alert-${cat.id}`,
        categoryId: cat.id,
        categoryName: cat.name,
        actualIntervalDays,
        contractIntervalDays: cat.cadenceDays,
        actualMonthlyCount: now.events,
        contractMaxCount: cat.maxMonthlyOccurrences,
        projectedExcessGrosze: overspend,
        projectedExcessOccurrences: Math.max(0, now.events - usualEventsToDate),
        severity: now.spent > usualMonthly || overspend >= usualToDate * 0.6 ? 'CRITICAL' : 'WARNING',
        message: `Więcej niż zwykle: „${cat.name}”`,
        details: `Do ${dayOfMonth}. dnia wydałeś ${formatGrosze(now.spent)} (${now.events} dni z zakupami). Zwykle do tego dnia ok. ${formatGrosze(usualToDate)} i ${usualEventsToDate} dni z zakupami (średnio ${formatGrosze(usualMonthly)}/mies. z ${historyMonths.length} poprzednich mies.). To ${formatGrosze(overspend)} ponad Twoją normę.`,
        usual: { usualToDateGrosze: usualToDate, usualEventsToDate },
      });
      continue;
    }

    // No history yet: only what already happened against the contract, never an extrapolation
    const excessOccurrences = Math.max(0, now.events - cat.maxMonthlyOccurrences);
    if (excessOccurrences === 0) continue;
    const projectedExcessGrosze = Math.round((now.spent / now.events) * excessOccurrences);
    totalProjectedExcessGrosze += projectedExcessGrosze;
    alerts.push({
      id: `cadence-alert-${cat.id}`,
      categoryId: cat.id,
      categoryName: cat.name,
      actualIntervalDays,
      contractIntervalDays: cat.cadenceDays,
      actualMonthlyCount: now.events,
      contractMaxCount: cat.maxMonthlyOccurrences,
      projectedExcessGrosze,
      projectedExcessOccurrences: excessOccurrences,
      severity: excessOccurrences >= 2 ? 'CRITICAL' : 'WARNING',
      message: `Złamany rytm w kategorii „${cat.name}”`,
      details: `Już ${now.events} razy w tym miesiącu, a limit to ${cat.maxMonthlyOccurrences}. Nadmiarowe zakupy kosztowały ok. ${formatGrosze(projectedExcessGrosze)}.`,
    });
  }

  // 2. Financial Anomalies: Double Charges & Subscription Spikes
  const anomalies: FinancialAnomaly[] = [];

  // Double charges check: same merchant and same amount within 48h. Grouped first, so other
  // payments made in between (common on a busy day) do not hide a real double charge.
  const expenseGroups = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.amountInGrosze >= 0 || t.isInternalTransfer) continue;
    const key = `${merchantOf(t)}|${t.amountInGrosze}`;
    const group = expenseGroups.get(key) || [];
    group.push(t);
    expenseGroups.set(key, group);
  }
  const pairs: [Transaction, Transaction][] = [];
  expenseGroups.forEach((group) => {
    group.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < group.length - 1; i++) pairs.push([group[i], group[i + 1]]);
  });

  for (const [t1, t2] of pairs) {
    if (t1.id !== t2.id) {
      const d1 = new Date(t1.date).getTime();
      const d2 = new Date(t2.date).getTime();
      const diffHours = Math.abs(d2 - d1) / (1000 * 60 * 60);

      if (diffHours <= 48) {
        anomalies.push({
          id: `anomaly-double-${t1.id}`,
          type: 'DOUBLE_CHARGE',
          title: `Podejrzenie podwójnego obciążenia: ${merchantLabel(t1)}`,
          description: `Wykryto dwie identyczne transakcje na kwotę ${formatGrosze(t1.amountInGrosze)} w odstępie poniżej 48h (${t1.date} i ${t2.date}).`,
          date: t2.date,
          amountGrosze: Math.abs(t1.amountInGrosze),
          relatedTransactionIds: [t1.id, t2.id],
        });
      }
    }
  }

  // Subscription spikes check: fixed cost with same recipient having >15% higher price than prior occurrences
  const fixedCostTxs = transactions.filter(t => t.isFixedCost || t.category === 'Koszty Stałe i Abonamenty');
  const groupedByRecipient = new Map<string, Transaction[]>();
  for (const t of fixedCostTxs) {
    const key = merchantOf(t);
    const list = groupedByRecipient.get(key) || [];
    list.push(t);
    groupedByRecipient.set(key, list);
  }

  groupedByRecipient.forEach((txList, recipientName) => {
    if (txList.length >= 2) {
      txList.sort((a, b) => a.date.localeCompare(b.date));
      const latest = txList[txList.length - 1];
      const previous = txList[txList.length - 2];

      const latestAmt = Math.abs(latest.amountInGrosze);
      const prevAmt = Math.abs(previous.amountInGrosze);

      if (prevAmt > 0 && latestAmt > prevAmt * 1.15) {
        const percentIncrease = Math.round(((latestAmt - prevAmt) / prevAmt) * 100);
        anomalies.push({
          id: `anomaly-sub-spike-${latest.id}`,
          type: 'SUBSCRIPTION_SPIKE',
          title: `Skok ceny subskrypcji: ${merchantLabel(latest)}`,
          description: `Koszt wzrósł o ${percentIncrease}% (z ${formatGrosze(prevAmt)} na ${formatGrosze(latestAmt)}).`,
          date: latest.date,
          amountGrosze: latestAmt - prevAmt,
          relatedTransactionIds: [latest.id, previous.id],
        });
      }
    }
  });

  return {
    alerts,
    // a month view shows only anomalies that happened in that month
    anomalies: month ? anomalies.filter((a) => a.date.startsWith(month)) : anomalies,
    totalProjectedExcessGrosze,
  };
}
