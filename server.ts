/**
 * FinGuard server: serves the built SPA, stores the database on disk (so every device
 * sees the same data) and proxies AI categorization to any OpenAI-compatible LLM endpoint
 * (Ollama, LM Studio, Groq, Gemini OpenAI-compat, ...). Runs standalone or as a Home Assistant add-on.
 */
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

const HA_OPTIONS_FILE = '/data/options.json';
const DATA_DIR = process.env.DATA_DIR || (fs.existsSync('/data') ? '/data' : path.resolve('data'));
const DB_FILE = path.join(DATA_DIR, 'finguard-db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUPS_TO_KEEP = 30;
const PORT = Number(process.env.PORT || 8099);
const STATIC_DIR = process.env.STATIC_DIR || path.resolve('dist');
const LLM_BATCH_SIZE = 40;
const LLM_MAX_ITEMS_PER_REQUEST = 120; // the client sends batches; this only caps abuse
const LLM_TIMEOUT_MS = 90_000;

const IS_HA_ADDON = fs.existsSync(HA_OPTIONS_FILE);
// Home Assistant ingress proxy address (requests come only through HA, after HA login)
const HA_INGRESS_IPS = new Set(['172.30.32.2', '::ffff:172.30.32.2']);
const BASIC_AUTH_PASSWORD = process.env.FINGUARD_PASSWORD || '';
// Standalone without a password listens on localhost only; set FINGUARD_PASSWORD for LAN / docker use
const HOST = process.env.HOST || (IS_HA_ADDON || BASIC_AUTH_PASSWORD ? '0.0.0.0' : '127.0.0.1');
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function readLlmConfig(): LlmConfig {
  let options: Record<string, string> = {};
  try {
    options = JSON.parse(fs.readFileSync(HA_OPTIONS_FILE, 'utf8'));
  } catch {
    // Not running as a Home Assistant add-on: environment variables only
  }
  return {
    baseUrl: (options.llm_base_url || process.env.LLM_BASE_URL || '').replace(/\/+$/, ''),
    model: options.llm_model || process.env.LLM_MODEL || '',
    apiKey: options.llm_api_key || process.env.LLM_API_KEY || '',
  };
}

const revisionOf = (content: string) => `"${crypto.createHash('sha256').update(content).digest('hex').slice(0, 32)}"`;

function readDb(): { content: string; revision: string } | null {
  if (!fs.existsSync(DB_FILE)) return null;
  const content = fs.readFileSync(DB_FILE, 'utf8');
  return { content, revision: revisionOf(content) };
}

function writeDbDurably(json: string): void {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  // One snapshot of the previous state per (local) day with changes, so a bad import can be rolled back
  if (fs.existsSync(DB_FILE)) {
    const localDay = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
    const daily = path.join(BACKUP_DIR, `finguard-db-${localDay}.json`);
    if (!fs.existsSync(daily)) {
      fs.copyFileSync(DB_FILE, daily);
      // keep the time of the saved state (not of the copy), so the backup panel tells the truth
      const { atime, mtime } = fs.statSync(DB_FILE);
      fs.utimesSync(daily, atime, mtime);
    }
    const backups = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('finguard-db-')).sort();
    for (const old of backups.slice(0, Math.max(0, backups.length - BACKUPS_TO_KEEP))) {
      fs.rmSync(path.join(BACKUP_DIR, old));
    }
  }
  // write + fsync + rename + fsync(dir): survives a power cut (typical for a Raspberry Pi / HA box)
  const tmp = `${DB_FILE}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, DB_FILE);
    const dirFd = fs.openSync(DATA_DIR, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

interface LlmTxInput {
  id: string;
  recipient: string;
  title: string;
  amount: number;
}

async function callLlm(cfg: LlmConfig, prompt: string, jsonMode: boolean): Promise<Response> {
  return fetch(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      // reasoning models burn most of a free tokens/minute quota on thinking; this task needs little
      ...(/gpt-oss/i.test(cfg.model) ? { reasoning_effort: 'low' } : {}),
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
  });
}

/** Provider rate limit: passed to the client as 429 + retryAfterSec so it waits and retries. */
class RateLimitError extends Error {
  readonly retryAfterSec: number;
  constructor(body: string, retryAfterHeader: string | null) {
    super(`LLM rate limit: ${body.slice(0, 200)}`);
    // Groq: "Please try again in 12.34s" in the body, retry-after header in seconds
    const fromBody = /try again in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(body);
    const seconds = fromBody
      ? Number(fromBody[1] ?? 0) * 3600 + Number(fromBody[2] ?? 0) * 60 + Number(fromBody[3])
      : Number(retryAfterHeader);
    this.retryAfterSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 20;
  }
}

interface LlmExample {
  pattern: string;
  category: string;
}

const LLM_MAX_EXAMPLES = 40;

/** Only short strings with a known category: examples go into the prompt verbatim. */
function sanitizeExamples(raw: unknown, categories: string[]): LlmExample[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(categories);
  return raw
    .filter(
      (e): e is LlmExample =>
        typeof e?.pattern === 'string' && typeof e?.category === 'string' && e.pattern.length > 0 &&
        e.pattern.length <= 60 && allowed.has(e.category)
    )
    .slice(0, LLM_MAX_EXAMPLES)
    .map((e) => ({ pattern: e.pattern.replace(/[\r\n"]/g, ' '), category: e.category }));
}

async function categorizeBatch(
  cfg: LlmConfig,
  items: LlmTxInput[],
  categories: string[],
  examples: LlmExample[] = []
): Promise<Record<string, string>> {
  const prompt = [
    'Jesteś asystentem budżetu domowego w Polsce. Przypisz każdej transakcji bankowej jedną kategorię.',
    `Dozwolone kategorie (użyj DOKŁADNIE tych nazw): ${categories.map((c) => `"${c}"`).join(', ')}.`,
    ...(examples.length
      ? [
          'Tak ten użytkownik przypisał już sprzedawców (nazwa sprzedawcy -> kategoria). Traktuj to jako wzór ' +
            'jego preferencji, również dla podobnych sprzedawców:',
          ...examples.map((e) => `- ${e.pattern} -> ${e.category}`),
        ]
      : []),
    'Kwota ujemna = wydatek, dodatnia = wpływ.',
    'Wybierz NAJBARDZIEJ PRAWDOPODOBNĄ kategorię, także gdy nie masz 100% pewności - lepsza trafna ' +
      'kategoria z dużym prawdopodobieństwem niż "Inne Wydatki". Rozpoznawaj firmy po nazwie, skrótach i ' +
      'adresie (np. SBX = Starbucks, AMIC/ORLEN/BP/SHELL/CIRCLE K/MOYA = stacja paliw, parkingi i strefy ' +
      'płatnego parkowania = auto, sąd/urząd/opłata skarbowa = opłaty urzędowe, rehabilitacja/przychodnia/' +
      'fryzjer = usługi i zdrowie, galerie handlowe i sklepy odzieżowe = zakupy).',
    'Uważaj na pułapki: ebok.myorlen.pl / PGNiG / Tauron / PGE / Enea = rachunek za gaz lub prąd (koszty ' +
      'stałe), NIE paliwo ani zakupy; SMYK / sklepy z zabawkami = dzieci; Home&You / JYSK / IKEA / Agata / ' +
      'Action = dom; PAYPAL *PMNTSBVEATS / Uber Eats / Bolt Food / Pyszne / Glovo = jedzenie z dostawą; ' +
      'Maxi Zoo / zooplus / Kakadu / weterynarz = zwierzęta (jeśli jest taka kategoria). Kategoria zakupów ' +
      'internetowych tylko dla sklepów ogólnych (Allegro, Amazon, Temu, odzież), nie dla rzeczy, które mają ' +
      'własną kategorię.',
    '"Inne Wydatki" tylko wtedy, gdy z opisu nie da się nic wywnioskować, np. przelew do osoby prywatnej ' +
      'bez tytułu albo sam numer referencyjny.',
    'Odpowiedz wyłącznie obiektem JSON w formacie {"<id>": "<kategoria>", ...} bez komentarzy.',
    'Transakcje:',
    ...items.map((t) => JSON.stringify({ id: t.id, odbiorca: t.recipient, tytul: t.title, kwota_zl: t.amount })),
  ].join('\n');

  let response = await callLlm(cfg, prompt, true);
  if (response.status === 400) {
    // Some OpenAI-compatible servers reject response_format; the prompt already demands JSON
    response = await callLlm(cfg, prompt, false);
  }
  if (response.status === 429) {
    throw new RateLimitError(await response.text(), response.headers.get('retry-after'));
  }
  if (!response.ok) {
    throw new Error(`LLM HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content ?? '';
  const jsonText = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1);
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;

  const allowed = new Set(categories);
  const ids = new Set(items.map((t) => t.id));
  const result: Record<string, string> = {};
  for (const [id, category] of Object.entries(parsed)) {
    // Never trust model output blindly: only known IDs and known categories pass
    if (ids.has(id) && typeof category === 'string' && allowed.has(category)) {
      result[id] = category;
    }
  }
  return result;
}

/** Constant-time compare that does not leak the password length. */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const app = express();
app.use((req, res, next) => {
  if (IS_HA_ADDON) {
    if (HA_INGRESS_IPS.has(req.socket.remoteAddress ?? '')) return next();
    res.status(403).send('Forbidden: use the Home Assistant sidebar');
    return;
  }
  if (!BASIC_AUTH_PASSWORD) {
    // No auth -> localhost only; also reject foreign Host headers (DNS rebinding from a malicious site)
    const hostname = (req.hostname || '').toLowerCase();
    if (LOCAL_HOSTNAMES.has(hostname) || LOCAL_HOSTNAMES.has(`[${hostname}]`)) return next();
    res.status(403).send('Forbidden host');
    return;
  }
  // Browser-native Basic auth: works for the SPA without any client code
  const header = req.get('authorization') ?? '';
  const decoded = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString() : '';
  const password = decoded.slice(decoded.indexOf(':') + 1);
  if (decoded && safeEqual(password, BASIC_AUTH_PASSWORD)) return next();
  res.set('WWW-Authenticate', 'Basic realm="FinGuard"').status(401).send('Authentication required');
});
app.use(express.json({ limit: '50mb' }));

app.get('/api/config', (_req, res) => {
  const cfg = readLlmConfig();
  res.json({ llmEnabled: Boolean(cfg.baseUrl && cfg.model), llmModel: cfg.model || null, llmBatchSize: LLM_BATCH_SIZE });
});

/** Backup status for the settings screen: proves the data is saved and snapshotted. */
app.get('/api/backups', (_req, res) => {
  const fileInfo = (file: string) => {
    const stat = fs.statSync(file);
    return { name: path.basename(file), savedAt: stat.mtime.toISOString(), sizeBytes: stat.size };
  };
  const snapshots = fs.existsSync(BACKUP_DIR)
    ? fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('finguard-db-')).sort()
    : [];
  res.set('Cache-Control', 'no-store').json({
    database: fs.existsSync(DB_FILE) ? fileInfo(DB_FILE) : null,
    snapshotCount: snapshots.length,
    keep: BACKUPS_TO_KEEP,
    latestSnapshot: snapshots.length ? fileInfo(path.join(BACKUP_DIR, snapshots[snapshots.length - 1])) : null,
    oldestSnapshot: snapshots.length ? fileInfo(path.join(BACKUP_DIR, snapshots[0])) : null,
    haAddon: IS_HA_ADDON,
  });
});

app.get('/api/db', (_req, res) => {
  const db = readDb();
  if (!db) {
    res.status(404).json({ error: 'empty' });
    return;
  }
  res.set('ETag', db.revision).set('Cache-Control', 'no-store').type('application/json').send(db.content);
});

/**
 * Optimistic concurrency: the client must send If-Match with the revision it last saw.
 * A stale device (tab left open for days) gets 409 instead of silently wiping newer data.
 * "If-Match: *" is an explicit overwrite (user chose "keep this device's version").
 */
app.put('/api/db', (req, res) => {
  const body = req.body;
  if (!body || !Array.isArray(body.transactions) || !Array.isArray(body.categories)) {
    res.status(400).json({ error: 'invalid database payload' });
    return;
  }
  const current = readDb();
  const ifMatch = req.get('if-match');
  if (current && ifMatch !== '*' && ifMatch !== current.revision) {
    res.status(409).json({ error: 'conflict', revision: current.revision });
    return;
  }
  try {
    const json = JSON.stringify(body);
    writeDbDurably(json);
    const revision = revisionOf(json);
    res.set('ETag', revision).json({ ok: true, revision, savedAt: new Date().toISOString() });
  } catch (err) {
    console.error('DB write failed', err);
    res.status(500).json({ error: 'write failed' });
  }
});

app.post('/api/llm/categorize', async (req, res) => {
  const cfg = readLlmConfig();
  if (!cfg.baseUrl || !cfg.model) {
    res.status(503).json({ error: 'LLM not configured (llm_base_url / llm_model)' });
    return;
  }
  const items = (req.body?.transactions ?? []) as LlmTxInput[];
  const categories = (req.body?.categories ?? []) as string[];
  if (!Array.isArray(items) || !Array.isArray(categories) || categories.length === 0) {
    res.status(400).json({ error: 'transactions[] and categories[] are required' });
    return;
  }
  if (items.length > LLM_MAX_ITEMS_PER_REQUEST) {
    res.status(413).json({ error: `max ${LLM_MAX_ITEMS_PER_REQUEST} transactions per request` });
    return;
  }

  const examples = sanitizeExamples(req.body?.examples, categories);

  let clientGone = false;
  res.on('close', () => {
    clientGone = !res.writableEnded;
  });

  const assignments: Record<string, string> = {};
  const errors: string[] = [];
  for (let i = 0; i < items.length && !clientGone; i += LLM_BATCH_SIZE) {
    try {
      Object.assign(assignments, await categorizeBatch(cfg, items.slice(i, i + LLM_BATCH_SIZE), categories, examples));
    } catch (err) {
      if (err instanceof RateLimitError && Object.keys(assignments).length === 0 && errors.length === 0) {
        // nothing done yet in this request: let the client wait and resend the same batch
        console.warn(`LLM rate limit, client asked to retry in ${err.retryAfterSec}s`);
        if (!clientGone) res.status(429).json({ error: 'rate limit', retryAfterSec: err.retryAfterSec });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error('LLM batch failed:', message);
      errors.push(message);
    }
  }
  if (!clientGone) res.json({ assignments, errors });
});

// index.html must never be cached (it names the current bundle: a cached copy keeps the old app
// after an add-on update, e.g. in the HA companion app); hashed assets/ can be cached forever
const NO_CACHE = 'no-cache, no-store, must-revalidate';
app.use(
  express.static(STATIC_DIR, {
    index: 'index.html',
    setHeaders: (res, filePath) => {
      res.setHeader(
        'Cache-Control',
        filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : NO_CACHE
      );
    },
  })
);
// SPA fallback only for "page" URLs: missing assets and unknown API paths get a real 404
app.get(/^(?!\/api(\/|$))(?!.*\.[a-z0-9]+$).*/i, (_req, res) =>
  res.set('Cache-Control', NO_CACHE).sendFile(path.join(STATIC_DIR, 'index.html'))
);

const server = app.listen(PORT, HOST, () => {
  const cfg = readLlmConfig();
  const auth = IS_HA_ADDON ? 'HA ingress only' : BASIC_AUTH_PASSWORD ? 'basic auth' : 'NONE (localhost only)';
  console.log(`FinGuard listening on ${HOST}:${PORT}, auth: ${auth}, data in ${DATA_DIR}, LLM: ${cfg.baseUrl ? `${cfg.model} @ ${cfg.baseUrl}` : 'disabled'}`);
  if (!IS_HA_ADDON && !BASIC_AUTH_PASSWORD && fs.existsSync('/.dockerenv')) {
    console.warn('WARNING: running in docker without FINGUARD_PASSWORD -> bound to 127.0.0.1, unreachable via -p. Set FINGUARD_PASSWORD.');
  }
});

// Clean shutdown on Home Assistant stop/update (otherwise the Supervisor waits and SIGKILLs)
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
