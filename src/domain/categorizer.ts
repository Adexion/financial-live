import type { Transaction, CategoryContract, UserCategoryRule } from './types.ts';


export interface CategorizationResult {
  category: string;
  isInternalTransfer: boolean;
  isFixedCost: boolean;
  isCashWithdrawal: boolean;
  isB2BCost: boolean;
  isSavingsDeposit?: boolean;
  isSavingsInterest?: boolean;
  ruleMatched: string;
}

// Default initial category definitions with cadence contracts
export const DEFAULT_CATEGORIES: CategoryContract[] = [
  {
    id: 'supermarkety',
    name: 'Supermarkety',
    icon: 'ShoppingCart',
    color: '#10B981', // Emerald
    type: 'LIFE_COST',
    cadenceDays: 4, // Max once every 4 days
    maxMonthlyOccurrences: 8,
    sameDayAsOneEvent: true,
    customTargetBudgetGrosze: 120000, // 1 200.00 zł
  },
  {
    id: 'jedzenie_dostawa',
    name: 'Jedzenie i Dostawa',
    icon: 'UtensilsCrossed',
    color: '#F59E0B', // Amber
    type: 'LIFE_COST',
    cadenceDays: 7, // Max once every 7 days (e.g. weekend dining)
    maxMonthlyOccurrences: 4,
    sameDayAsOneEvent: false,
    customTargetBudgetGrosze: 40000, // 400.00 zł
  },
  {
    id: 'ecommerce',
    name: 'E-commerce i Zakupy',
    icon: 'Package',
    color: '#8B5CF6', // Violet
    type: 'LIFE_COST',
    cadenceDays: 7,
    maxMonthlyOccurrences: 4,
    sameDayAsOneEvent: true,
    customTargetBudgetGrosze: 60000, // 600.00 zł
  },
  {
    id: 'auto_paliwo',
    name: 'Auto i Paliwo',
    icon: 'Fuel',
    color: '#EF4444', // Red
    type: 'LIFE_COST',
    cadenceDays: 14,
    maxMonthlyOccurrences: 2,
    sameDayAsOneEvent: true,
    customTargetBudgetGrosze: 40000, // 400.00 zł
  },
  {
    id: 'drogerie_apteki',
    name: 'Drogerie i Apteki',
    icon: 'HeartPulse',
    color: '#EC4899', // Pink
    type: 'LIFE_COST',
    cadenceDays: 14,
    maxMonthlyOccurrences: 2,
    sameDayAsOneEvent: true,
    customTargetBudgetGrosze: 20000, // 200.00 zł
  },
  {
    id: 'dom_remont',
    name: 'Dom i Remont',
    icon: 'Hammer',
    color: '#6366F1', // Indigo
    type: 'LIFE_COST',
    cadenceDays: 30,
    maxMonthlyOccurrences: 1,
    sameDayAsOneEvent: true,
    customTargetBudgetGrosze: 30000, // 300.00 zł
  },
  {
    id: 'koszty_stale',
    name: 'Koszty Stałe i Abonamenty',
    icon: 'CalendarClock',
    color: '#3B82F6', // Blue
    type: 'FIXED_COST',
    cadenceDays: 30,
    maxMonthlyOccurrences: 15,
    sameDayAsOneEvent: false,
  },
  {
    id: 'koszty_firmowe',
    name: 'Koszty Firmowe (JDG)',
    icon: 'Briefcase',
    color: '#06B6D4', // Cyan
    type: 'B2B_COST',
    cadenceDays: 30,
    maxMonthlyOccurrences: 10,
    sameDayAsOneEvent: false,
  },
  {
    id: 'bankomat_blik',
    name: 'Wypłata gotówki z bankomatu',
    icon: 'Banknote',
    color: '#64748B', // Slate
    type: 'CASH',
    cadenceDays: 14,
    maxMonthlyOccurrences: 2,
    sameDayAsOneEvent: true,
  },
  {
    id: 'przelew_wewnetrzny',
    name: 'Przelew Wewnętrzny',
    icon: 'ArrowLeftRight',
    color: '#94A3B8',
    type: 'INTERNAL',
    cadenceDays: 1,
    maxMonthlyOccurrences: 99,
    sameDayAsOneEvent: true,
  },
  {
    id: 'przychody',
    name: 'Przychody / B2B',
    icon: 'TrendingUp',
    color: '#22C55E',
    type: 'INCOME',
    cadenceDays: 30,
    maxMonthlyOccurrences: 2,
    sameDayAsOneEvent: true,
  },
  {
    id: 'konto_oszczednosciowe',
    name: 'Konto Oszczędnościowe & Lokaty',
    icon: 'PiggyBank',
    color: '#059669',
    type: 'SAVINGS',
    cadenceDays: 30,
    maxMonthlyOccurrences: 10,
    sameDayAsOneEvent: true,
  },
  // cadenceDays 0 = no "broken rhythm" alerts (not habits bought every few days);
  // maxMonthlyOccurrences is the realistic monthly count the forecast plans with (0 would mean "4" there)
  { id: 'rozrywka_podroze', name: 'Rozrywka i Podróże', icon: 'Ticket', color: '#EC4899', type: 'LIFE_COST', cadenceDays: 0, maxMonthlyOccurrences: 2, sameDayAsOneEvent: true },
  { id: 'uslugi_zdrowie', name: 'Usługi i Zdrowie', icon: 'Scissors', color: '#14B8A6', type: 'LIFE_COST', cadenceDays: 0, maxMonthlyOccurrences: 1, sameDayAsOneEvent: true },
  { id: 'dzieci', name: 'Dzieci', icon: 'Baby', color: '#F97316', type: 'LIFE_COST', cadenceDays: 0, maxMonthlyOccurrences: 2, sameDayAsOneEvent: true },
  { id: 'zwierzeta', name: 'Zwierzęta', icon: 'PawPrint', color: '#A16207', type: 'LIFE_COST', cadenceDays: 0, maxMonthlyOccurrences: 1, sameDayAsOneEvent: true },
  { id: 'raty_kredyty', name: 'Raty i Kredyty', icon: 'Landmark', color: '#6366F1', type: 'FIXED_COST', cadenceDays: 0, maxMonthlyOccurrences: 1, sameDayAsOneEvent: false },
  { id: 'podatki_oplaty', name: 'Podatki i Opłaty Bankowe', icon: 'Receipt', color: '#64748B', type: 'LIFE_COST', cadenceDays: 0, maxMonthlyOccurrences: 1, sameDayAsOneEvent: false },
  {
    id: 'inne_wydatki',
    name: 'Inne Wydatki',
    icon: 'MoreHorizontal',
    color: '#A1A1AA',
    type: 'LIFE_COST',
    cadenceDays: 7,
    maxMonthlyOccurrences: 5,
    sameDayAsOneEvent: true,
  },
];

// Fixed costs keywords
const FIXED_COSTS_KEYWORDS = [
  'ING',
  'UNICREDIT',
  'WIESZOWANET',
  'PLUS GSM',
  'PWIK',
  'ZABRZANSKIE PRZEDSIĘBIORSTWO',
  'ZABRZANSKIE PRZEDSIĘBIORSTWO',
  'ZABRZANSKIE PRZEDSIEB',
  'TAURON',
  'URZAD MIEJSKI',
  'URZĄD MIEJSKI',
  'MICROSOFT',
  'YOUTUBE',
  'NETFLIX',
  'DEAGOSTINI',
  'GOOGLE PLAY',
  'UNIQA',
  'BANK MILLENNIUM',
  'TUZ UBEZPIECZENIA',
  'SPOTIFY',
  'DISNEY',
  'HBO',
  'CANAL+',
  'UPC',
  'PLAY',
  'ORANGE',
  'T-MOBILE',
  // utility bills (gas / electricity e-BOK), checked before ORLEN fuel stations
  'MYORLEN',
  'EBOK',
  'PGNIG',
  'PGE',
  'ENEA',
  'ENERGA',
  'FORTUM',
];

/** Known shops of categories added later; checked before the generic keyword groups. */
const MERCHANT_CATEGORY_KEYWORDS: Array<{ category: string; keywords: string[] }> = [
  { category: 'Dzieci', keywords: ['SMYK', 'ŚWIAT ZABAWEK', 'SWIAT ZABAWEK', 'TOYS', 'ZABAWKI', '5.10.15', 'COCCODRILLO'] },
  { category: 'Zwierzęta', keywords: ['MAXI ZOO', 'ZOOPLUS', 'KAKADU', 'ZOOLOGICZNY', 'WETERYNARI', 'VET'] },
  { category: 'Jedzenie i Dostawa', keywords: ['PMNTSBVEATS', 'UBEREATS', 'UBER *EATS', 'BOLT FOOD'] },
  { category: 'Dom i Remont', keywords: ['HOME AND YOU', 'HOMEANDYOU', 'HOME&YOU', 'AGATA MEBLE', 'BLACK RED WHITE', 'DUKA', 'SINSAY HOME'] },
];

// B2B business costs keywords
const B2B_COSTS_KEYWORDS = [
  'JETBRAINS',
  'HOSTING',
  'FAKTUROWNIA',
  'INFAKT',
  'OVH',
  'HETZNER',
  'AWS',
  'GITHUB',
  'GOOGLE CLOUD',
  'KSIEGOWOSC',
  'KSIĘGOWOŚĆ',
  'DIGITALOCEAN',
  'SLACK',
  'ATLASSIAN',
  'JIRA',
  'DOMENA',
];

const WORD_CHARS = 'A-Z0-9ĄĆĘŁŃÓŚŹŻ';
const keywordRegexCache = new Map<string, RegExp>();

/**
 * Keyword match on word boundaries: the keyword must start a word, and short keywords (<= 4 chars)
 * must also end one. Prevents 'ING' matching "PARKING", 'OBI' matching "MOBILE",
 * 'ACTION' matching "TRANSACTION", 'OKO'/'CEL' matching inside unrelated words.
 */
export function hasKeyword(upperText: string, keyword: string): boolean {
  let re = keywordRegexCache.get(keyword);
  if (!re) {
    const kw = keyword.trim().toUpperCase();
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rightBoundary = kw.length <= 4 ? `(?![${WORD_CHARS}])` : '';
    re = new RegExp(`(?<![${WORD_CHARS}])${escaped}${rightBoundary}`);
    keywordRegexCache.set(keyword, re);
  }
  return re.test(upperText);
}

const MERCHANT_STOPWORDS = new Set([
  'ZAKUP', 'PRZY', 'UŻYCIU', 'UZYCIU', 'KARTY', 'KARTA', 'KARTĄ', 'PŁATNOŚĆ', 'PLATNOSC',
  'BLIK', 'TRANSAKCJA', 'PRZELEW', 'NR', 'REF', 'PL', 'POL', 'POLSKA', 'SP', 'Z', 'O', 'OO', 'SA',
  'WWW', 'COM', 'PAYU', 'PAYPRO', 'DOTPAY', 'TPAY', 'PRZELEWY24', 'OPERACJA', 'TYTUŁ', 'TYTUL',
  'PAYPAL', 'SPÓŁKA', 'SPOLKA', 'AKCYJNA', 'UL',
  'CRV', // Curve card prefix ("CRV*AMIC"): the merchant follows it
  // generic shop nouns: "STACJA PALIW ORLEN" must key on ORLEN, "SKLEP SPOZYWCZY" alone on nothing
  'STACJA', 'PALIW', 'PALIWA', 'SKLEP', 'SPOZYWCZY', 'SPOŻYWCZY', 'KIOSK', 'ZWROT', 'APTEKA', 'MARKET',
]);

/**
 * Titles that describe a payment TYPE, not a merchant ("Płatność web - kod mobilny", "Przelew na
 * telefon", interest, tax): learning a rule from them would move unrelated payments.
 * Whole words only, so merchant names like "PRZELEWY24" or "BLIKOWO" are not caught.
 */
const GENERIC_TITLE_RE = new RegExp(
  `(?<![${WORD_CHARS}])(?:PRZELEW|PŁATNOŚĆ WEB|PLATNOSC WEB|KOD MOBILNY|NA TELEFON|BLIK|ODSETKI|ODSETEK|ODS\\.|` +
    `PODATEK|KAPITALIZACJA|PROWIZJA|OPŁATA ZA|OPLATA ZA|WYPŁATA|WYPLATA|WPŁATA|WPLATA)(?![${WORD_CHARS}])`
);

/**
 * Card payment titles look like "AUCHAN POLSKA SP. Z O.O.  KATOWICE POL 2026-10-01": the merchant
 * is before the double space. Without a double space ("ROSSMANN 123 KATOWICE POL 2026-10-01") the
 * word right before "<COUNTRY> <date>" is the city and is dropped too, so a key never becomes a city.
 */
function merchantPartOfCardTitle(upperTitle: string): string {
  const doubleSpace = upperTitle.search(/\s{2,}/);
  if (doubleSpace > 0) return upperTitle.slice(0, doubleSpace);
  const countryDate = upperTitle.search(/\s[A-Z]{3}\s\d{4}-\d{2}-\d{2}/);
  if (countryDate <= 0) return upperTitle;
  const beforeCountry = upperTitle.slice(0, countryDate).trim();
  const lastSpace = beforeCountry.lastIndexOf(' ');
  return lastSpace > 0 ? beforeCountry.slice(0, lastSpace) : '';
}

/** Title tokens: store numbers like "Z1234" are noise. Recipients keep mixed tokens ("4F", "ORLEN24"). */
function merchantTokens(text: string, fromTitle: boolean): string[] {
  return text
    .split(new RegExp(`[^${WORD_CHARS}]+`))
    .filter((t) => t.length >= 2 && !(fromTitle ? /\d/ : /^\d+$/).test(t) && !MERCHANT_STOPWORDS.has(t));
}
const MISSING_RECIPIENT = 'Brak danych odbiorcy';

/** Transactions in this category are the ones offered to the AI. */
export const AI_CANDIDATE_CATEGORY = 'Inne Wydatki';

/** Merchants whose built-in rule depends on the amount: a single learned category would break it. */
const AMOUNT_CONDITIONAL_MERCHANTS = ['APTEKA SĄSIEDZKA', 'APTEKA SASIEDZKA'];

/**
 * Stable merchant key used by learned rules and anomaly grouping: first two meaningful words of
 * the recipient or, when the bank leaves the recipient empty (card payments), of the merchant
 * part of the title. Returns '' (= do not learn) for generic payment-type titles and for
 * merchants whose built-in rule depends on the amount.
 */
export function normalizeMerchantKey(recipient: string, title: string = ''): string {
  const hasRecipient = Boolean(recipient) && recipient !== MISSING_RECIPIENT;
  const upperTitle = title.toUpperCase();
  if (!hasRecipient && GENERIC_TITLE_RE.test(upperTitle)) return '';
  const source = hasRecipient ? recipient.toUpperCase() : merchantPartOfCardTitle(upperTitle);
  if (AMOUNT_CONDITIONAL_MERCHANTS.some((m) => source.includes(m))) return '';
  const tokens = merchantTokens(source, !hasRecipient);
  if (!tokens.some((t) => t.length >= 3)) return '';
  return tokens.slice(0, 2).join(' ');
}

/** Categories added after the first release: existing databases get them on load. */
const ADDED_CATEGORY_IDS = ['rozrywka_podroze', 'uslugi_zdrowie', 'dzieci', 'zwierzeta', 'raty_kredyty', 'podatki_oplaty'];

/** Appends newly introduced default categories missing in a stored database (before "Inne Wydatki"). */
export function withAddedDefaultCategories(categories: CategoryContract[]): CategoryContract[] {
  const known = new Set(categories.flatMap((c) => [c.id, c.name]));
  const missing = DEFAULT_CATEGORIES.filter((c) => ADDED_CATEGORY_IDS.includes(c.id) && !known.has(c.id) && !known.has(c.name));
  if (missing.length === 0) return categories;
  const inneIndex = categories.findIndex((c) => c.name === AI_CANDIDATE_CATEGORY);
  const at = inneIndex >= 0 ? inneIndex : categories.length;
  return [...categories.slice(0, at), ...missing, ...categories.slice(at)];
}

/** Derive behavioural flags from a category name (used for learned rules and manual edits). */
export function flagsForCategory(category: string): Omit<CategorizationResult, 'category' | 'ruleMatched'> {
  const isSavings = category === 'Konto Oszczędnościowe & Lokaty';
  return {
    isInternalTransfer: category === 'Przelew Wewnętrzny' || isSavings,
    isFixedCost: category === 'Koszty Stałe i Abonamenty' || category === 'Raty i Kredyty',
    isCashWithdrawal: category === 'Wypłata gotówki z bankomatu',
    isB2BCost: category === 'Koszty Firmowe (JDG)',
    isSavingsDeposit: isSavings,
    isSavingsInterest: false,
  };
}

/** Returns a copy of the transaction moved to another category, with consistent flags. */
export function withCategory(tx: Transaction, category: string): Transaction {
  const flags = flagsForCategory(category);
  // a category change (manual or rule) resets the AI marker: back in "Inne" it may be asked again
  const { aiChecked: _aiChecked, ...rest } = tx;
  return {
    ...rest,
    category,
    ...flags,
    accountType: flags.isSavingsDeposit ? 'SAVINGS' : tx.accountType === 'SAVINGS' ? 'CHECKING' : tx.accountType,
    isRefund: tx.amountInGrosze > 0 && !flags.isInternalTransfer && category !== 'Przychody / B2B',
  };
}

/** Applies learned user rules (they win over built-in keyword rules). */
export function applyUserRules(transactions: Transaction[], rules: UserCategoryRule[] = []): Transaction[] {
  if (rules.length === 0) return transactions;
  const byPattern = new Map(rules.map((r) => [r.pattern, r.category]));
  return transactions.map((tx) => {
    const category = byPattern.get(normalizeMerchantKey(tx.recipient, tx.title));
    return category && category !== tx.category ? withCategory(tx, category) : tx;
  });
}

/** Adds or replaces the rule for a merchant key. Empty keys are ignored (nothing stable to learn). */
export function upsertUserRule(
  rules: UserCategoryRule[] = [],
  pattern: string,
  category: string,
  source: UserCategoryRule['source']
): UserCategoryRule[] {
  if (!pattern) return rules;
  const rest = rules.filter((r) => r.pattern !== pattern);
  return [...rest, { pattern, category, source, createdAt: new Date().toISOString() }];
}

export function categorizeTransaction(
  recipient: string,
  title: string,
  amountInGrosze: number
): CategorizationResult {
  const combined = `${recipient} ${title}`.toUpperCase();
  const absGrosze = Math.abs(amountInGrosze);

  // 1. Technical Internal Transfers check
  if (
    hasKeyword(combined,'PRZELEW WŁASNY') ||
    hasKeyword(combined,'PRZELEW WLASNY') ||
    hasKeyword(combined,'PRZELEW WEWNĘTRZNY WYCHODZĄCY') ||
    hasKeyword(combined,'PRZELEW WEWNETRZNY WYCHODZACY') ||
    hasKeyword(combined,'PRZELEW WEWNĘTRZNY') ||
    hasKeyword(combined,'PRZELEW WEWNETRZNY')
  ) {
    // Check if transfer is to savings account
    if (
      hasKeyword(combined,'OSZCZĘDNOŚC') ||
      hasKeyword(combined,'OSZCZEDNOSC') ||
      hasKeyword(combined,'OKO') ||
      hasKeyword(combined,'CEL') ||
      hasKeyword(combined,'SKARBONKA') ||
      hasKeyword(combined,'LOKAT')
    ) {
      return {
        category: 'Konto Oszczędnościowe & Lokaty',
        isInternalTransfer: true,
        isFixedCost: false,
        isCashWithdrawal: false,
        isB2BCost: false,
        isSavingsDeposit: true,
        isSavingsInterest: false,
        ruleMatched: 'Oszczędności: Przelew na konto oszczędnościowe / lokatę',
      };
    }

    return {
      category: 'Przelew Wewnętrzny',
      isInternalTransfer: true,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Reguła: Przelew Wewnętrzny',
    };
  }

  // 1b. Direct Savings Account / Lokaty / Kapitalizacja Odsetek / Wyciągi oszczędnościowe
  if (
    hasKeyword(combined,'KONTO OSZCZĘDNOŚCIOWE') ||
    hasKeyword(combined,'KONTO OSZCZEDNOSCIOWE') ||
    hasKeyword(combined,'OTWARTE KONTO OSZCZĘDNOŚCIOWE') ||
    hasKeyword(combined,'RACHUNEK OSZCZĘDNOŚCIOWY') ||
    hasKeyword(combined,'RACHUNEK OSZCZEDNOSCIOWY') ||
    hasKeyword(combined,'MOJE CELE') ||
    hasKeyword(combined,'CEL OSZCZĘDNOŚCIOWY') ||
    hasKeyword(combined,'LOKATA') ||
    hasKeyword(combined,'KAPITALIZACJA ODSETEK') ||
    hasKeyword(combined,'ODSETKI OD WKŁADU') ||
    hasKeyword(combined,'AUTOOSZCZĘDZANIE') ||
    hasKeyword(combined,'AUTO-OSZCZĘDZANIE') ||
    hasKeyword(combined,'SMART SAVER') ||
    hasKeyword(combined,'SKARBONKA') ||
    hasKeyword(combined,'KONTO SYSTEMATYCZNE') ||
    hasKeyword(combined,'PODUSZKA FINANSOWA') ||
    hasKeyword(combined,'ZYSK Z LOKATY') ||
    hasKeyword(combined,'ROZLICZENIE ODSETEK')
  ) {
    const isInterest = hasKeyword(combined,'KAPITALIZACJA') || hasKeyword(combined,'ODSETKI') || hasKeyword(combined,'ZYSK Z LOKATY');
    return {
      category: 'Konto Oszczędnościowe & Lokaty',
      isInternalTransfer: !isInterest,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      isSavingsDeposit: !isInterest,
      isSavingsInterest: isInterest,
      ruleMatched: isInterest ? 'Oszczędności: Kapitalizacja odsetek' : 'Oszczędności: Rachunek oszczędnościowy',
    };
  }

  // 2. SPECIAL RULE: "Apteka Sąsiedzka"
  // If recipient or description contains "Apteka Sąsiedzka" (or "Apteka Sasiedzka")
  // and expense is high and round (>= 1000 zł [100 000 groszy] and divisible by 100 zł [10 000 groszy], e.g. 1000, 2000, 4000 zł)
  // classify as "Wypłata gotówki z bankomatu". Smaller or non-round -> "Drogerie i Apteki".
  if (hasKeyword(combined,'APTEKA SĄSIEDZKA') || hasKeyword(combined,'APTEKA SASIEDZKA')) {
    const isHighRound = absGrosze >= 100000 && absGrosze % 10000 === 0;
    if (isHighRound) {
      return {
        category: 'Wypłata gotówki z bankomatu',
        isInternalTransfer: false,
        isFixedCost: false,
        isCashWithdrawal: true,
        isB2BCost: false,
        ruleMatched: 'Reguła Specjalna: Apteka Sąsiedzka (Wypłata bankomatowa)',
      };
    } else {
      return {
        category: 'Drogerie i Apteki',
        isInternalTransfer: false,
        isFixedCost: false,
        isCashWithdrawal: false,
        isB2BCost: false,
        ruleMatched: 'Reguła Specjalna: Apteka Sąsiedzka (Drogerie i Apteki standard)',
      };
    }
  }

  // 3. Fixed Costs & Subscriptions
  for (const kw of FIXED_COSTS_KEYWORDS) {
    if (hasKeyword(combined,kw)) {
      return {
        category: 'Koszty Stałe i Abonamenty',
        isInternalTransfer: false,
        isFixedCost: true,
        isCashWithdrawal: false,
        isB2BCost: false,
        ruleMatched: `Reguła: Koszty Stałe (${kw})`,
      };
    }
  }

  // 4. B2B Company Costs
  for (const kw of B2B_COSTS_KEYWORDS) {
    if (hasKeyword(combined,kw)) {
      return {
        category: 'Koszty Firmowe (JDG)',
        isInternalTransfer: false,
        isFixedCost: false,
        isCashWithdrawal: false,
        isB2BCost: true,
        ruleMatched: `Reguła: Koszt Firmowy JDG (${kw})`,
      };
    }
  }

  // 5. Living Costs by Keywords
  for (const { category, keywords } of MERCHANT_CATEGORY_KEYWORDS) {
    const kw = keywords.find((k) => hasKeyword(combined, k));
    if (kw) {
      return {
        category,
        isInternalTransfer: false,
        isFixedCost: false,
        isCashWithdrawal: false,
        isB2BCost: false,
        ruleMatched: `Słowo kluczowe: ${category} (${kw})`,
      };
    }
  }

  // Supermarkety (Biedronka, Lidl, Auchan, Kaufland, Dino, Żabka)
  if (
    hasKeyword(combined,'BIEDRONKA') ||
    hasKeyword(combined,'LIDL') ||
    hasKeyword(combined,'AUCHAN') ||
    hasKeyword(combined,'KAUFLAND') ||
    hasKeyword(combined,'DINO') ||
    hasKeyword(combined,'ŻABKA') ||
    hasKeyword(combined,'ZABKA') ||
    hasKeyword(combined,'CARREFOUR') ||
    hasKeyword(combined,'STOKROTKA') ||
    hasKeyword(combined,'NETTO')
  ) {
    return {
      category: 'Supermarkety',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Supermarkety',
    };
  }

  // E-commerce (Allegro, Amazon, Vinted, OLX, Temu)
  if (
    hasKeyword(combined,'ALLEGRO') ||
    hasKeyword(combined,'AMAZON') ||
    hasKeyword(combined,'VINTED') ||
    hasKeyword(combined,'OLX') ||
    hasKeyword(combined,'TEMU') ||
    hasKeyword(combined,'ALIEXPRESS') ||
    hasKeyword(combined,'ZALANDO')
  ) {
    return {
      category: 'E-commerce i Zakupy',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: E-commerce',
    };
  }

  // Jedzenie i Dostawa (Restauracje, Pyszne, Glovo, McDonald's, KFC, Pizza, Kebab)
  if (
    hasKeyword(combined,'PYSZNE') ||
    hasKeyword(combined,'GLOVO') ||
    hasKeyword(combined,'UBER EATS') ||
    hasKeyword(combined,'WOLT') ||
    hasKeyword(combined,'MCDONALD') ||
    hasKeyword(combined,'KFC') ||
    hasKeyword(combined,'PIZZA') ||
    hasKeyword(combined,'KEBAB') ||
    hasKeyword(combined,'BURGER') ||
    hasKeyword(combined,'RESTAURACJ') ||
    hasKeyword(combined,'KAWIARNIA') ||
    hasKeyword(combined,'SUSHI')
  ) {
    return {
      category: 'Jedzenie i Dostawa',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Jedzenie i Dostawa',
    };
  }

  // Dom i Remont (Castorama, Leroy Merlin, Obi, Ikea, Action, Pepco)
  if (
    hasKeyword(combined,'CASTORAMA') ||
    hasKeyword(combined,'LEROY MERLIN') ||
    hasKeyword(combined,'OBI') ||
    hasKeyword(combined,'IKEA') ||
    hasKeyword(combined,'ACTION') ||
    hasKeyword(combined,'PEPCO') ||
    hasKeyword(combined,'BRICO') ||
    hasKeyword(combined,'MRÓWKA') ||
    hasKeyword(combined,'MROWKA') ||
    hasKeyword(combined,'JYSK')
  ) {
    return {
      category: 'Dom i Remont',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Dom i Remont',
    };
  }

  // Auto i Paliwo (Orlen, BP, Shell, Circle K, Moya)
  if (
    hasKeyword(combined,'ORLEN') ||
    hasKeyword(combined,'BP') ||
    hasKeyword(combined,'SHELL') ||
    hasKeyword(combined,'CIRCLE K') ||
    hasKeyword(combined,'MOYA') ||
    hasKeyword(combined,'STACJA PALIW') ||
    hasKeyword(combined,'AUTOPAY') ||
    hasKeyword(combined,'PARKING')
  ) {
    return {
      category: 'Auto i Paliwo',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Auto i Paliwo',
    };
  }

  // Drogerie i Apteki (Rossmann, Hebe, DOZ, Apteka)
  if (
    hasKeyword(combined,'ROSSMANN') ||
    hasKeyword(combined,'HEBE') ||
    hasKeyword(combined,'DOZ') ||
    hasKeyword(combined,'APTEKA') ||
    hasKeyword(combined,'SUPER-PHARM') ||
    hasKeyword(combined,'SEPHORA')
  ) {
    return {
      category: 'Drogerie i Apteki',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Drogerie i Apteki',
    };
  }

  // Wypłaty BLIK / Gotówka
  if (
    hasKeyword(combined,'WYPŁATA BLIK') ||
    hasKeyword(combined,'WYPLATA BLIK') ||
    hasKeyword(combined,'BLIK BANKOMAT') ||
    hasKeyword(combined,'BANKOMAT') ||
    hasKeyword(combined,'EURONET') ||
    hasKeyword(combined,'PLANET CASH')
  ) {
    return {
      category: 'Wypłata gotówki z bankomatu',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: true,
      isB2BCost: false,
      ruleMatched: 'Słowo kluczowe: Wypłata z bankomatu / BLIK',
    };
  }

  // Positive income
  if (amountInGrosze > 0) {
    return {
      category: 'Przychody / B2B',
      isInternalTransfer: false,
      isFixedCost: false,
      isCashWithdrawal: false,
      isB2BCost: false,
      ruleMatched: 'Kwota dodatnia (Przychód)',
    };
  }

  return {
    category: 'Inne Wydatki',
    isInternalTransfer: false,
    isFixedCost: false,
    isCashWithdrawal: false,
    isB2BCost: false,
    ruleMatched: 'Domyślna kategoria',
  };
}

/**
 * Smart Matching for refunds:
 * Links refund transactions (e.g., positive income from Allegro or store)
 * to original matching negative expense in the same category or merchant.
 */
export function calculateCategoryNetTotals(
  transactions: Transaction[],
  categoryId: string
): { totalSpentGrosze: number; totalRefundsGrosze: number; netSpentGrosze: number } {
  let totalSpentGrosze = 0;
  let totalRefundsGrosze = 0;

  for (const tx of transactions) {
    if (tx.isInternalTransfer) continue;
    
    // Check if directly assigned or refund
    if (tx.category === categoryId) {
      if (tx.amountInGrosze < 0) {
        totalSpentGrosze += Math.abs(tx.amountInGrosze);
      } else {
        totalRefundsGrosze += tx.amountInGrosze;
      }
    }
  }

  return {
    totalSpentGrosze,
    totalRefundsGrosze,
    netSpentGrosze: Math.max(0, totalSpentGrosze - totalRefundsGrosze),
  };
}
