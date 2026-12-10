import type { DatabaseState, Transaction } from '../domain/types.ts';

/**
 * Client for server.ts. URLs are RELATIVE on purpose: under Home Assistant ingress the app
 * lives at /api/hassio_ingress/<token>/, so an absolute "/api/db" would hit Home Assistant itself.
 */
const apiUrl = (endpoint: string) => new URL(`api/${endpoint}`, document.baseURI).toString();

export interface ServerConfig {
  llmEnabled: boolean;
  llmModel: string | null;
  llmBatchSize?: number;
}

export class ServerConflictError extends Error {
  constructor() {
    super('Dane na serwerze zmieniły się na innym urządzeniu');
  }
}

/** null = no server (e.g. `vite dev`), the app then keeps working on localStorage only. */
export async function fetchServerConfig(): Promise<ServerConfig | null> {
  try {
    const res = await fetch(apiUrl('config'));
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.includes('application/json')) return null;
    return (await res.json()) as ServerConfig;
  } catch {
    return null;
  }
}

export interface BackupFileInfo {
  name: string;
  savedAt: string;
  sizeBytes: number;
}

export interface ServerBackupInfo {
  database: BackupFileInfo | null;
  snapshotCount: number;
  keep: number;
  latestSnapshot: BackupFileInfo | null;
  oldestSnapshot: BackupFileInfo | null;
  haAddon: boolean;
}

export async function fetchBackupInfo(): Promise<ServerBackupInfo> {
  const res = await fetch(apiUrl('backups'), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as ServerBackupInfo;
}

/** Returns the stored database with its revision, or null when the server has none yet. */
export async function loadServerDb(): Promise<{ db: DatabaseState; revision: string } | null> {
  const res = await fetch(apiUrl('db'), { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET db: HTTP ${res.status}`);
  return { db: (await res.json()) as DatabaseState, revision: res.headers.get('etag') ?? '' };
}

/**
 * Saves the shared database. `baseRevision` = revision this device last saw ('*' = explicit
 * overwrite chosen by the user, null = never loaded: only allowed while the server is empty).
 * cloudSync (Google account of THIS device) is per-device state and is not shared.
 * Throws ServerConflictError when another device saved in the meantime.
 */
export async function saveServerDb(db: DatabaseState, baseRevision: string | null): Promise<string> {
  const { cloudSync: _perDevice, ...shared } = db;
  // Unknown revision -> no If-Match: the server accepts it only if it has no database yet (else 409)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (baseRevision) headers['If-Match'] = baseRevision;
  const res = await fetch(apiUrl('db'), {
    method: 'PUT',
    headers,
    body: JSON.stringify(shared),
  });
  if (res.status === 409) throw new ServerConflictError();
  if (!res.ok) throw new Error(`PUT db: HTTP ${res.status}`);
  const body = (await res.json()) as { revision: string };
  return body.revision;
}

export interface AiCategorizeResult {
  assignments: Record<string, string>;
  errors: string[];
}

const MAX_RATE_LIMIT_WAITS = 15;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One request per batch, so a slow local model never hits the ingress/browser timeout.
 * A provider rate limit (HTTP 429, e.g. Groq free tier tokens/minute) is waited out and the
 * same batch retried, so one click goes through a whole year of transactions.
 * onBatch gets the batch's assignments and the IDs the model actually looked at.
 */
export async function aiCategorize(
  transactions: Transaction[],
  categoryNames: string[],
  batchSize: number,
  onBatch: (assignments: Record<string, string>, checkedIds: string[], done: number) => void,
  onWait: (seconds: number) => void = () => {},
  /** the user's learned merchant rules, so the model follows their preferences */
  examples: { pattern: string; category: string }[] = []
): Promise<AiCategorizeResult> {
  const all: AiCategorizeResult = { assignments: {}, errors: [] };
  let waits = 0;
  for (let i = 0; i < transactions.length; ) {
    const batch = transactions.slice(i, i + batchSize);
    const res = await fetch(apiUrl('llm/categorize'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        categories: categoryNames,
        examples,
        transactions: batch.map((t) => ({
          id: t.id,
          recipient: t.recipient,
          title: t.title,
          amount: t.amountInGrosze / 100,
        })),
      }),
    });
    if (res.status === 429 && waits < MAX_RATE_LIMIT_WAITS) {
      const body = await res.json().catch(() => ({}));
      const requested = Math.ceil(Number(body.retryAfterSec) || 20);
      if (requested > 70) {
        // daily / hourly quota: waiting in a busy button makes no sense
        throw new Error(`limit dzienny dostawcy AI, spróbuj ponownie za ok. ${Math.ceil(requested / 60)} min`);
      }
      const seconds = Math.max(requested, 3);
      waits++;
      onWait(seconds);
      await sleep(seconds * 1000);
      continue; // same batch again
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    waits = 0;
    const result = (await res.json()) as AiCategorizeResult;
    Object.assign(all.assignments, result.assignments);
    all.errors.push(...result.errors);
    i += batch.length;
    // the server returns only known IDs with an allowed category (incl. "Inne Wydatki"): exactly
    // what the model really classified; lines it skipped stay unchecked and are sent next time
    onBatch(result.assignments, Object.keys(result.assignments), i);
  }
  return all;
}
