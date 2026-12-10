import type { CategoryContract, Transaction } from './types.ts';

/**
 * Next-month forecast from the user's own recent months: per category, the average NET spending
 * (expenses minus refunds) of the last complete months in the data. No extrapolation of a running
 * month and no sums over the whole history.
 */

export type ForecastGroup = 'FIXED' | 'LOANS' | 'TAXES' | 'LIFE';

export const FORECAST_GROUP_LABELS: Record<ForecastGroup, string> = {
  FIXED: 'Rachunki i abonamenty',
  LOANS: 'Raty i kredyty',
  TAXES: 'ZUS, podatki i firma',
  LIFE: 'Życie codzienne',
};

/** Money moved between own accounts or received: not a cost to forecast. */
const NOT_A_COST = new Set(['Przelew Wewnętrzny', 'Konto Oszczędnościowe & Lokaty', 'Przychody / B2B']);

export function forecastGroupOf(category: string): ForecastGroup {
  if (category === 'Koszty Stałe i Abonamenty') return 'FIXED';
  if (category === 'Raty i Kredyty') return 'LOANS';
  if (category === 'Podatki i Opłaty Bankowe' || category === 'Koszty Firmowe (JDG)') return 'TAXES';
  return 'LIFE';
}

export interface CategoryForecast {
  category: string;
  group: ForecastGroup;
  /** net spending per history month, aligned with ForecastResult.historyMonths */
  monthlyGrosze: number[];
  averageGrosze: number;
  /** spent so far in the running month (null when the selected month is already complete) */
  currentMonthGrosze: number | null;
  /** user's own plan for this category, if set */
  planGrosze: number | null;
}

export interface ForecastResult {
  targetMonth: string; // YYYY-MM
  historyMonths: string[]; // oldest first
  runningMonth: string | null; // selected month when it is not over yet
  rows: CategoryForecast[];
  groupTotals: Record<ForecastGroup, { averageGrosze: number; planGrosze: number }>;
  incomeAverageGrosze: number;
  totalAverageGrosze: number;
  totalPlanGrosze: number;
}

const shiftMonth = (month: string, delta: number): string => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1, 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const localMonth = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * @param month the month the user is looking at (YYYY-MM); the forecast is for the month after it
 * @param now   today (tests pass a fixed date)
 */
export function buildForecast(
  transactions: Transaction[],
  categories: CategoryContract[],
  month: string,
  now: Date = new Date(),
  historyLength = 3
): ForecastResult {
  const runningMonth = month >= localMonth(now) ? month : null;
  const monthsWithData = new Set(transactions.map((t) => t.date.slice(0, 7)));
  // complete months only: a running month would understate every category
  const lastComplete = runningMonth ? shiftMonth(month, -1) : month;
  const historyMonths = Array.from({ length: historyLength }, (_, i) => shiftMonth(lastComplete, -i))
    .filter((m) => monthsWithData.has(m))
    .reverse();

  const netByCategoryMonth = new Map<string, Map<string, number>>();
  let incomeTotal = 0;
  for (const t of transactions) {
    const m = t.date.slice(0, 7);
    const inHistory = historyMonths.includes(m);
    if (!inHistory && m !== runningMonth) continue;
    if (t.isInternalTransfer) continue;
    if (t.category === 'Przychody / B2B') {
      if (inHistory && t.amountInGrosze > 0) incomeTotal += t.amountInGrosze;
      continue;
    }
    if (NOT_A_COST.has(t.category)) continue;
    const perMonth = netByCategoryMonth.get(t.category) ?? new Map<string, number>();
    // expenses are negative; refunds in the same category reduce the cost
    perMonth.set(m, (perMonth.get(m) ?? 0) - t.amountInGrosze);
    netByCategoryMonth.set(t.category, perMonth);
  }

  const order = new Map(categories.map((c, i) => [c.name, i]));
  const planOf = new Map(categories.map((c) => [c.name, c.customTargetBudgetGrosze]));
  const rows: CategoryForecast[] = [];
  for (const [category, perMonth] of netByCategoryMonth) {
    const monthlyGrosze = historyMonths.map((m) => Math.max(0, perMonth.get(m) ?? 0));
    const averageGrosze = historyMonths.length
      ? Math.round(monthlyGrosze.reduce((s, v) => s + v, 0) / historyMonths.length)
      : 0;
    const currentMonthGrosze = runningMonth ? Math.max(0, perMonth.get(runningMonth) ?? 0) : null;
    if (averageGrosze === 0 && !currentMonthGrosze) continue;
    const plan = planOf.get(category);
    rows.push({
      category,
      group: forecastGroupOf(category),
      monthlyGrosze,
      averageGrosze,
      currentMonthGrosze,
      planGrosze: typeof plan === 'number' && plan >= 0 ? plan : null,
    });
  }
  rows.sort(
    (a, b) => (order.get(a.category) ?? 999) - (order.get(b.category) ?? 999) || b.averageGrosze - a.averageGrosze
  );

  const groupTotals = {
    FIXED: { averageGrosze: 0, planGrosze: 0 },
    LOANS: { averageGrosze: 0, planGrosze: 0 },
    TAXES: { averageGrosze: 0, planGrosze: 0 },
    LIFE: { averageGrosze: 0, planGrosze: 0 },
  } satisfies ForecastResult['groupTotals'];
  for (const r of rows) {
    groupTotals[r.group].averageGrosze += r.averageGrosze;
    groupTotals[r.group].planGrosze += r.planGrosze ?? r.averageGrosze;
  }
  const totalAverageGrosze = rows.reduce((s, r) => s + r.averageGrosze, 0);
  const totalPlanGrosze = rows.reduce((s, r) => s + (r.planGrosze ?? r.averageGrosze), 0);

  return {
    targetMonth: shiftMonth(month, 1),
    historyMonths,
    runningMonth,
    rows,
    groupTotals,
    incomeAverageGrosze: historyMonths.length ? Math.round(incomeTotal / historyMonths.length) : 0,
    totalAverageGrosze,
    totalPlanGrosze,
  };
}
