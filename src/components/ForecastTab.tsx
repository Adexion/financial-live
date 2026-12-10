import React, { useMemo, useState } from 'react';
import { CalendarDays, Info, RotateCcw, TrendingUp, Wallet, PiggyBank } from 'lucide-react';
import type { CategoryContract, Transaction } from '../domain/types.ts';
import { formatGrosze, parsePlnToGrosze } from '../domain/types.ts';
import { buildForecast, FORECAST_GROUP_LABELS, type CategoryForecast, type ForecastGroup } from '../domain/forecasting.ts';

interface ForecastTabProps {
  transactions: Transaction[];
  categories: CategoryContract[];
  /** month selected in the top bar (YYYY-MM); the forecast is for the month after it */
  month: string;
  onUpdateCategories?: (updatedCategories: CategoryContract[]) => void;
}

const GROUP_ORDER: ForecastGroup[] = ['FIXED', 'LOANS', 'TAXES', 'LIFE'];

const monthName = (month: string, style: 'long' | 'short' = 'long') => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('pl-PL', style === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' });
};
const zl = (grosze: number) => formatGrosze(grosze).replace(/,\d\d(?=\s*zł)/, '');

const Tile: React.FC<{ label: string; value: string; hint: string; tone: 'neutral' | 'good' | 'bad'; icon: React.ReactNode }> = ({
  label,
  value,
  hint,
  tone,
  icon,
}) => (
  <div className="p-3 rounded-2xl bg-white dark:bg-[#1a1c22] border border-slate-200 dark:border-slate-800 shadow-sm">
    <div className="flex items-center gap-1.5 text-[10px] uppercase font-semibold text-slate-500">
      {icon}
      {label}
    </div>
    <div
      className={`mt-1 text-lg font-bold ${
        tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'bad' ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'
      }`}
    >
      {value}
    </div>
    <div className="text-[10px] text-slate-500 leading-snug">{hint}</div>
  </div>
);

export const ForecastTab: React.FC<ForecastTabProps> = ({ transactions, categories, month, onUpdateCategories }) => {
  const forecast = useMemo(() => buildForecast(transactions, categories, month), [transactions, categories, month]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const historyLabel = forecast.historyMonths.map((m) => monthName(m, 'short')).join(', ');
  const leftover = forecast.incomeAverageGrosze - forecast.totalPlanGrosze;

  const savePlan = (category: string, grosze: number | null) => {
    if (!onUpdateCategories) return;
    onUpdateCategories(
      categories.map((c) => {
        if (c.name !== category) return c;
        const { customTargetBudgetGrosze: _old, ...rest } = c;
        return grosze === null ? rest : { ...rest, customTargetBudgetGrosze: grosze };
      })
    );
  };

  const commitDraft = (row: CategoryForecast) => {
    const raw = drafts[row.category];
    if (raw === undefined) return;
    setDrafts(({ [row.category]: _done, ...rest }) => rest);
    if (!raw.trim()) return savePlan(row.category, null);
    const grosze = parsePlnToGrosze(raw);
    if (!isNaN(grosze) && grosze >= 0) savePlan(row.category, grosze);
  };

  if (forecast.historyMonths.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto px-4 py-6 text-center text-sm text-slate-500">
        Za mało danych do prognozy: potrzebny jest co najmniej jeden pełny miesiąc transakcji przed {monthName(month)}.
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
      <section className="p-4 rounded-3xl bg-white dark:bg-[#1a1c22] border border-slate-200 dark:border-slate-800 shadow-sm space-y-1">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
          <CalendarDays className="w-4 h-4" />
          Prognoza na {monthName(forecast.targetMonth)}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Każda kategoria to <strong>średnia z Twoich pełnych miesięcy: {historyLabel}</strong>. W kolumnie „Plan” możesz
          wpisać własną kwotę, a podsumowanie pokaże, ile zostaje.
        </p>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Tile
          label="Wpływy (średnio)"
          value={zl(forecast.incomeAverageGrosze)}
          hint="Przychody z kategorii „Przychody / B2B”, bez przelewów między Twoimi kontami"
          tone="neutral"
          icon={<Wallet className="w-3.5 h-3.5" />}
        />
        <Tile
          label="Wydatki wg planu"
          value={zl(forecast.totalPlanGrosze)}
          hint={
            forecast.totalPlanGrosze === forecast.totalAverageGrosze
              ? 'Tyle co średnio (bez własnych planów)'
              : `Średnio wydajesz ${zl(forecast.totalAverageGrosze)}`
          }
          tone="neutral"
          icon={<TrendingUp className="w-3.5 h-3.5" />}
        />
        <Tile
          label="Zostaje"
          value={zl(leftover)}
          hint={leftover >= 0 ? 'Wpływy minus wydatki wg planu' : 'Plan przekracza średnie wpływy'}
          tone={leftover >= 0 ? 'good' : 'bad'}
          icon={<PiggyBank className="w-3.5 h-3.5" />}
        />
      </div>

      {GROUP_ORDER.map((group) => {
        const rows = forecast.rows.filter((r) => r.group === group);
        if (rows.length === 0) return null;
        const totals = forecast.groupTotals[group];
        return (
          <section
            key={group}
            className="rounded-3xl bg-white dark:bg-[#1a1c22] border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
          >
            <div className="px-4 py-2.5 flex items-center justify-between bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">{FORECAST_GROUP_LABELS[group]}</h3>
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                {zl(totals.planGrosze)}
                {totals.planGrosze !== totals.averageGrosze && (
                  <span className="ml-1 text-[10px] font-medium text-slate-500">(średnio {zl(totals.averageGrosze)})</span>
                )}
              </span>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row) => {
                const draft = drafts[row.category];
                const value = draft ?? (row.planGrosze !== null ? (row.planGrosze / 100).toFixed(0) : '');
                const over = row.currentMonthGrosze !== null && row.currentMonthGrosze > (row.planGrosze ?? row.averageGrosze);
                return (
                  <li key={row.category} className="px-4 py-2.5 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{row.category}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {forecast.historyMonths.map((m, i) => `${monthName(m, 'short')} ${zl(row.monthlyGrosze[i])}`).join(' · ')}
                      </div>
                      {!!row.currentMonthGrosze && forecast.runningMonth && (
                        <div className={`text-[10px] ${over ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-500'}`}>
                          {monthName(forecast.runningMonth, 'short')} do dziś: {zl(row.currentMonthGrosze)}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-500">średnio</div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{zl(row.averageGrosze)}</div>
                    </div>
                    <div className="shrink-0 w-24">
                      <label className="sr-only" htmlFor={`plan-${row.category}`}>
                        Plan dla {row.category}
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          id={`plan-${row.category}`}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          placeholder="plan"
                          value={value}
                          disabled={!onUpdateCategories}
                          onChange={(e) => setDrafts((d) => ({ ...d, [row.category]: e.target.value }))}
                          onBlur={() => commitDraft(row)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                          className="w-full p-1.5 rounded-xl bg-slate-100 dark:bg-[#23262d] border border-slate-200 dark:border-slate-700 text-xs font-bold text-right text-slate-900 dark:text-white"
                        />
                        {row.planGrosze !== null && (
                          <button
                            type="button"
                            onClick={() => savePlan(row.category, null)}
                            className="p-1 rounded-full text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label={`Usuń plan dla ${row.category}`}
                            title="Usuń plan (wróć do średniej)"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed flex gap-2">
        <Info className="w-4 h-4 shrink-0 text-indigo-500 mt-0.5" />
        <span>
          Jak czytać: „średnio” to tyle, ile w tej kategorii wydałeś przeciętnie w {historyLabel} (zwroty pomniejszają
          wydatki). Pusty „Plan” oznacza, że prognoza przyjmuje średnią. Czerwony „do dziś” znaczy, że w bieżącym miesiącu
          już wydałeś więcej niż plan. Przelewy między własnymi kontami i oszczędności nie są liczone jako wydatki.
        </span>
      </section>
    </div>
  );
};
