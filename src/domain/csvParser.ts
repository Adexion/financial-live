import type { Transaction } from './types.ts';
import { parseAmountToGroszeStrict } from './types.ts';
import { categorizeTransaction } from './categorizer.ts';
import { sha256 } from './sha256.ts';

export interface CsvParseResult {
  transactions: Transaction[];
  duplicatesSkipped: number;
  newImported: number;
  totalParsedRows: number;
  detectedSeparator: string;
  detectedEncoding: string;
}

/**
 * Robust CSV Line Splitter that respects quoted fields containing separators or newlines
 */
export function splitCsvLine(line: string, separator: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === separator && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Decode byte array into string handling UTF-8 and Windows-1250
 */
export function decodeCsvBytes(bytes: Uint8Array, preferredEncoding?: string): { text: string; encoding: string } {
  // If preferred encoding is specified
  if (preferredEncoding) {
    try {
      const decoder = new TextDecoder(preferredEncoding);
      return { text: decoder.decode(bytes), encoding: preferredEncoding };
    } catch {
      // Fallback
    }
  }

  // Check UTF-8 BOM
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const decoder = new TextDecoder('utf-8');
    return { text: decoder.decode(bytes.slice(3)), encoding: 'utf-8-bom' };
  }

  // Try decoding as UTF-8 first
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return { text: decoder.decode(bytes), encoding: 'utf-8' };
  } catch {
    // If fatal error in UTF-8, it is likely Windows-1250 (common in Polish banks like PKO BP, ING, Pekao, Santander, mBank)
    try {
      const decoder = new TextDecoder('windows-1250');
      return { text: decoder.decode(bytes), encoding: 'windows-1250' };
    } catch {
      // Fallback to standard utf-8 without fatal
      const decoder = new TextDecoder('utf-8');
      return { text: decoder.decode(bytes), encoding: 'utf-8-fallback' };
    }
  }
}

/**
 * Standardize dates (e.g. DD.MM.YYYY, DD-MM-YYYY, YYYY-MM-DD, YYYY/MM/DD) to YYYY-MM-DD
 */
export function normalizeDate(rawDate: string): string {
  const cleaned = rawDate.trim().replace(/"/g, '');
  
  // Format YYYY-MM-DD, optionally followed by time ("2026-10-14 12:30:00")
  const iso = cleaned.match(/^(\d{4}-\d{2}-\d{2})(?:[ T].*)?$/);
  if (iso) {
    return iso[1];
  }
  
  // Format DD.MM.YYYY or DD-MM-YYYY or DD/MM/YYYY
  const partsDmy = cleaned.match(/^(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{4})$/);
  if (partsDmy) {
    const day = partsDmy[1].padStart(2, '0');
    const month = partsDmy[2].padStart(2, '0');
    const year = partsDmy[3];
    return `${year}-${month}-${day}`;
  }

  // Format YYYY.MM.DD
  const partsYmd = cleaned.match(/^(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})$/);
  if (partsYmd) {
    const year = partsYmd[1];
    const month = partsYmd[2].padStart(2, '0');
    const day = partsYmd[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // Unparseable: caller must skip the row (previously silently became "today")
  return '';
}

const SAVINGS_FILE_RE = /oszczędn|oszczedn|lokat|moje cele|skarbonk|depozyt|\boko\b/i;

/**
 * Parses raw CSV string, auto-identifies columns, calculates SHA-256 deduplication key,
 * runs auto-categorization and returns clean transactions.
 */
export function parseBankCsv(
  csvContent: string,
  existingTransactionIds: Set<string> = new Set(),
  detectedEncoding: string = 'utf-8'
): CsvParseResult {
  const lines = csvContent.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length === 0) {
    return {
      transactions: [],
      duplicatesSkipped: 0,
      newImported: 0,
      totalParsedRows: 0,
      detectedSeparator: ';',
      detectedEncoding: 'utf-8',
    };
  }

  // Detect separator: count ';' vs ',' in the first few non-empty lines
  let semicolonCount = 0;
  let commaCount = 0;
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    semicolonCount += (lines[i].match(/;/g) || []).length;
    commaCount += (lines[i].match(/,/g) || []).length;
  }
  const separator = semicolonCount >= commaCount ? ';' : ',';

  // Find header row: look for keywords in first 10 rows
  let headerIndex = -1;
  let dateCol = -1;
  let recipientCol = -1;
  let titleCol = -1;
  let amountCol = -1;
  let balanceCol = -1;
  let debitCol = -1;
  let creditCol = -1;

  // mBank and others put a long account preamble before the header, so scan further down
  for (let i = 0; i < Math.min(60, lines.length); i++) {
    const columns = splitCsvLine(lines[i], separator).map(c => c.toLowerCase().replace(/['"#]/g, '').trim());

    const dIdx = columns.findIndex(c => c.startsWith('data') || c === 'date' || c.includes('booking date'));
    const aIdx = columns.findIndex(c =>
      (c.includes('kwota') || c.includes('amount') || c.includes('wartość') || c.includes('wartosc')) &&
      !c.includes('blokad') && !c.includes('waluta')
    );
    const debIdx = columns.findIndex(c => c.includes('obciążen') || c.includes('obciazen') || c.includes('wypływ') || c.includes('debit'));
    const credIdx = columns.findIndex(c => c.includes('uznani') || c.includes('wpływ') || c.includes('wplyw') || c.includes('credit'));
    // Split mode also covers "Kwota obciążenia;Kwota uznania" where the generic amount match hits one of them
    const hasSplitAmount =
      debIdx !== -1 && credIdx !== -1 && debIdx !== credIdx &&
      (aIdx === -1 || aIdx === debIdx || aIdx === credIdx);

    if (dIdx !== -1 && (aIdx !== -1 || hasSplitAmount)) {
      if (hasSplitAmount) {
        debitCol = debIdx;
        creditCol = credIdx;
      }
      headerIndex = i;
      dateCol = dIdx;
      amountCol = hasSplitAmount ? -1 : aIdx;
      
      recipientCol = columns.findIndex(c => 
        c.includes('odbiorca') || c.includes('nadawca') || c.includes('kontrahent') || c.includes('partner') || c.includes('payee')
      );
      titleCol = columns.findIndex(c => 
        c.includes('tytuł') || c.includes('tytul') || c.includes('opis') || c.includes('szczegóły') || c.includes('szczegoly') || c.includes('title')
      );
      balanceCol = columns.findIndex(c => 
        c.includes('saldo') || c.includes('balance') || c.includes('dostępne') || c.includes('dostepne')
      );
      break;
    }
  }

  // Fallbacks if no explicit header found
  if (headerIndex === -1) {
    headerIndex = 0;
    dateCol = 0;
    recipientCol = 1;
    titleCol = 2;
    amountCol = 3;
    balanceCol = 4;
  } else {
    if (recipientCol === -1) recipientCol = dateCol === 0 ? 1 : 0;
    if (titleCol === -1) titleCol = recipientCol === 1 ? 2 : 1;
  }

  const transactions: Transaction[] = [];
  let duplicatesSkipped = 0;
  let totalParsed = 0;

  // Savings statement detection looks only at the preamble/header, not at transaction rows
  const preamble = lines.slice(0, headerIndex + 1).join('\n');
  const isSavingsFile = SAVINGS_FILE_RE.test(preamble);

  // Identical rows without a balance column are real, separate payments (two coffees on the same day).
  // Number repeated payloads so they get distinct, stable IDs: re-importing the same file yields
  // the same IDs, so dedup across imports still works.
  const payloadOccurrences = new Map<string, number>();

  for (let i = headerIndex + 1; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;

    const cells = splitCsvLine(rawLine, separator).map(c => c.replace(/^["']|["']$/g, '').trim());
    const rawDate = cells[dateCol];
    if (!rawDate) continue;

    let amountInGrosze: number;
    if (amountCol !== -1) {
      amountInGrosze = parseAmountToGroszeStrict(cells[amountCol] ?? '');
    } else {
      const debit = parseAmountToGroszeStrict(cells[debitCol] ?? '');
      const credit = parseAmountToGroszeStrict(cells[creditCol] ?? '');
      amountInGrosze =
        !isNaN(credit) && credit !== 0 ? Math.abs(credit) :
        !isNaN(debit) && debit !== 0 ? -Math.abs(debit) :
        NaN; // both empty / zero: nothing happened on this row
    }

    const normalizedDate = normalizeDate(rawDate);
    // Skip footers, summaries and broken rows instead of importing them as "today" / 0 zł
    if (!normalizedDate || isNaN(amountInGrosze)) continue;

    const recipient = recipientCol !== -1 && cells[recipientCol] ? cells[recipientCol] : 'Brak danych odbiorcy';
    const title = titleCol !== -1 && cells[titleCol] ? cells[titleCol] : '';
    const parsedBalance = balanceCol !== -1 && cells[balanceCol] ? parseAmountToGroszeStrict(cells[balanceCol]) : NaN;
    const balanceAfterInGrosze = isNaN(parsedBalance) ? null : parsedBalance;

    // Deduplication Key: SHA-256(Data + Kwota_w_groszach + Odbiorca + Tytuł + Saldo [+ #n])
    const basePayload = `${normalizedDate}|${amountInGrosze}|${recipient.trim().toLowerCase()}|${title.trim().toLowerCase()}|${balanceAfterInGrosze ?? 'none'}`;
    // With a balance column, an identical row really is the same operation (two payments would
    // leave different balances), so only number repeats when the bank exports no balance.
    const occurrence = balanceAfterInGrosze === null ? (payloadOccurrences.get(basePayload) ?? 0) + 1 : 1;
    payloadOccurrences.set(basePayload, occurrence);
    const uniqueId = sha256(occurrence === 1 ? basePayload : `${basePayload}#${occurrence}`);

    totalParsed++;

    // IDs from before the title was part of the key (backups made with the previous version)
    const legacyId = occurrence === 1
      ? sha256(`${normalizedDate}|${amountInGrosze}|${recipient.trim().toLowerCase()}|${balanceAfterInGrosze ?? 'none'}`)
      : null;

    if (existingTransactionIds.has(uniqueId) || (legacyId && existingTransactionIds.has(legacyId))) {
      duplicatesSkipped++;
      continue;
    }

    // Categorization
    const catResult = categorizeTransaction(recipient, title, amountInGrosze);

    const effectiveCategory = (isSavingsFile && catResult.category === 'Inne Wydatki') 
      ? 'Konto Oszczędnościowe & Lokaty' 
      : catResult.category;

    const isSavings = catResult.isSavingsDeposit || catResult.isSavingsInterest || isSavingsFile || effectiveCategory === 'Konto Oszczędnościowe & Lokaty';

    transactions.push({
      id: uniqueId,
      date: normalizedDate,
      recipient,
      title,
      amountInGrosze,
      balanceAfterInGrosze,
      category: effectiveCategory,
      isInternalTransfer: catResult.isInternalTransfer,
      isFixedCost: catResult.isFixedCost,
      isCashWithdrawal: catResult.isCashWithdrawal,
      isB2BCost: catResult.isB2BCost,
      isSavingsDeposit: catResult.isSavingsDeposit ?? isSavings,
      isSavingsInterest: catResult.isSavingsInterest ?? false,
      accountType: isSavings ? 'SAVINGS' : 'CHECKING',
      b2bVatRatePercent: 23,
      // Salary / B2B income is income, not a refund; refunds are positive amounts in expense categories
      isRefund: amountInGrosze > 0 && !catResult.isInternalTransfer && !isSavings && effectiveCategory !== 'Przychody / B2B',
    });

    existingTransactionIds.add(uniqueId);
  }

  return {
    transactions,
    duplicatesSkipped,
    newImported: transactions.length,
    totalParsedRows: totalParsed,
    detectedSeparator: separator,
    detectedEncoding,
  };
}
