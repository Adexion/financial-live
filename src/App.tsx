/**
 * FinGuard - Zaawansowany Budżet Domowy & B2B / JDG
 * Android Jetpack Compose Material 3 Experience
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { 
  DatabaseState, 
  Transaction, 
  CategoryContract, 
  B2BProfile 
} from './domain/types.ts';
import { generateSeedDatabase, createEmptyDatabase } from './domain/seedData.ts';
import {
  AI_CANDIDATE_CATEGORY,
  applyUserRules,
  normalizeMerchantKey,
  upsertUserRule,
  withAddedDefaultCategories,
  withCategory,
} from './domain/categorizer.ts';
import {
  fetchServerConfig,
  loadServerDb,
  saveServerDb,
  ServerConflictError,
  type ServerConfig,
} from './services/serverApi.ts';
import { AndroidFrame } from './components/AndroidFrame.tsx';
import { TopAppBar } from './components/TopAppBar.tsx';
import { BottomNavBar, ActiveTab } from './components/BottomNavBar.tsx';
import { DashboardTab } from './components/DashboardTab.tsx';
import { TransactionsTab } from './components/TransactionsTab.tsx';
import { ForecastTab } from './components/ForecastTab.tsx';
import { RulesAndB2BTab } from './components/RulesAndB2BTab.tsx';
import { CloudRestoreDialog } from './components/CloudRestoreDialog.tsx';
import { ReportExportModal } from './components/ReportExportModal.tsx';
import { analyzeCadenceAndAnomalies } from './domain/cadenceGuard.ts';
import { 
  initAuthListener, 
  findRemoteBackup, 
  uploadEncryptedBackup, 
  downloadAndDecryptBackup, 
  RemoteBackupFileInfo 
} from './services/driveSync.ts';

const LOCAL_STORAGE_KEY = 'finguard_database_v1';
const THEME_STORAGE_KEY = 'finguard_theme';
const FRAME_STORAGE_KEY = 'finguard_frame_mode';
/** Set while this browser holds changes the server has not confirmed yet */
const DIRTY_STORAGE_KEY = 'finguard_unsynced_changes';
/** Set once this browser has loaded from / saved to the server at least once */
const SERVER_SEEN_STORAGE_KEY = 'finguard_server_seen';

/** Everything except per-device state, i.e. what the server stores */
const sharedJson = (db: DatabaseState) => {
  const { cloudSync: _perDevice, ...shared } = db;
  return JSON.stringify(shared);
};

export default function App() {
  // Theme state
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved ? saved === 'dark' : true; // Default dark Material 3
  });

  // Android device frame state (desktop preview)
  const [isFrameEnabled, setIsFrameEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem(FRAME_STORAGE_KEY);
    return saved ? saved === 'true' : false; // Default full edge-to-edge
  });

  // Database state
  const [dbState, setDbState] = useState<DatabaseState>(() => {
    try {
      const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Note: the old code copied DEMO receipts onto real transactions by recipient name - removed.
        if (parsed.transactions && parsed.categories) {
          return { ...parsed, categories: withAddedDefaultCategories(parsed.categories) };
        }
      }
    } catch (e) {
      console.error('Failed to load local database, starting empty', e);
    }
    // Real use starts empty; demo data is still available via "reset to demo" in settings
    return createEmptyDatabase();
  });

  // Server-side storage (Home Assistant add-on / docker). Until the server copy is loaded we must
  // not save, otherwise a stale browser cache would overwrite data entered on another device.
  const [serverStatus, setServerStatus] = useState<'checking' | 'none' | 'ready' | 'error' | 'conflict'>('checking');
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Navigation state
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [categoryFilterFromDashboard, setCategoryFilterFromDashboard] = useState<string | null>(null);

  // Month selector state
  const availableMonths = useMemo(() => {
    const monthsSet = new Set<string>();
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    monthsSet.add(currentYm);

    for (const t of dbState.transactions) {
      if (t.date && t.date.length >= 7) {
        monthsSet.add(t.date.slice(0, 7));
      }
    }

    return Array.from(monthsSet).sort().reverse();
  }, [dbState.transactions]);

  const [selectedMonth, setSelectedMonth] = useState<string>(availableMonths[0] || '2026-10');

  // Sync state
  const [isSyncing, setIsSyncing] = useState(false);
  const [remoteBackupFound, setRemoteBackupFound] = useState<RemoteBackupFileInfo | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Apply dark mode class to HTML element
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(THEME_STORAGE_KEY, 'light');
    }
  }, [isDarkMode]);

  const dbStateRef = useRef(dbState);
  dbStateRef.current = dbState;
  /** Server revision this device last loaded/saved (optimistic concurrency, see server.ts PUT) */
  const revisionRef = useRef<string | null>(null);
  /** Shared part of the DB as last synced, to skip no-op saves */
  const lastSyncedRef = useRef<string | null>(null);

  const markDirty = (dirty: boolean) => {
    try {
      if (dirty) localStorage.setItem(DIRTY_STORAGE_KEY, '1');
      else localStorage.removeItem(DIRTY_STORAGE_KEY);
    } catch {
      // storage unavailable: only the in-memory state is at risk, nothing else to do
    }
  };

  const pushToServer = async (db: DatabaseState, baseRevision: string | null) => {
    const sent = sharedJson(db);
    const revision = await saveServerDb(db, baseRevision);
    revisionRef.current = revision;
    lastSyncedRef.current = sent;
    // An edit made while the PUT was in flight is still unsent: keep the flag for it
    if (sharedJson(dbStateRef.current) === sent) markDirty(false);
  };

  // Saves never overlap: a second PUT with the old revision would 409 against our own write
  const savingRef = useRef(false);
  const saveAgainRef = useRef(false);
  const runSave = async () => {
    if (savingRef.current) {
      saveAgainRef.current = true;
      return;
    }
    savingRef.current = true;
    try {
      do {
        saveAgainRef.current = false;
        if (sharedJson(dbStateRef.current) !== lastSyncedRef.current) {
          await pushToServer(dbStateRef.current, revisionRef.current);
        }
      } while (saveAgainRef.current);
    } catch (e) {
      console.error('Failed to save database to server', e);
      setServerStatus(e instanceof ServerConflictError ? 'conflict' : 'error');
    } finally {
      savingRef.current = false;
    }
  };

  // Load from server once on startup (UI stays blocked meanwhile, so nothing typed now can be lost)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const config = await fetchServerConfig();
      if (cancelled) return;
      if (!config) {
        setServerStatus('none');
        return;
      }
      setServerConfig(config);
      try {
        const remote = await loadServerDb();
        if (cancelled) return;
        const local = dbStateRef.current;
        // Data this browser had before it ever talked to this server also counts as unsent
        const firstContact = localStorage.getItem(SERVER_SEEN_STORAGE_KEY) !== '1';
        const hasUnsentLocalChanges =
          localStorage.getItem(DIRTY_STORAGE_KEY) === '1' || (firstContact && local.transactions.length > 0);
        if (!remote) {
          // First run against this server: upload what this browser has (409 if another device was faster)
          await pushToServer(local, null);
        } else if (
          hasUnsentLocalChanges &&
          sharedJson(local) !== sharedJson(remote.db) &&
          window.confirm(
            'Ta przeglądarka ma zmiany, które nie trafiły na serwer.\n\n' +
              'OK = wyślij je na serwer (zastąpią dane serwera)\nAnuluj = wczytaj dane z serwera (zmiany z tej przeglądarki przepadną)'
          )
        ) {
          await pushToServer(local, '*');
        } else {
          revisionRef.current = remote.revision;
          lastSyncedRef.current = sharedJson(remote.db);
          markDirty(false);
          // cloudSync is per device: keep this browser's own Google account state
          // new default categories reach existing databases here (the diff is then saved back)
          setDbState({ ...remote.db, categories: withAddedDefaultCategories(remote.db.categories), cloudSync: local.cloudSync });
        }
        localStorage.setItem(SERVER_SEEN_STORAGE_KEY, '1');
        if (!cancelled) setServerStatus('ready');
      } catch (e) {
        console.error('Server database unavailable', e);
        if (!cancelled) setServerStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist DB state: localStorage always (offline cache), server debounced once loaded
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(dbState));
    } catch (e) {
      console.error('Failed to save database state to localStorage', e);
    }
    if (serverStatus === 'checking' || serverStatus === 'none') return;
    if (sharedJson(dbState) === lastSyncedRef.current) return;
    markDirty(true);
    if (serverStatus !== 'ready') return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(runSave, 800);
  }, [dbState, serverStatus]);

  const handleKeepServerVersion = () => {
    markDirty(false);
    window.location.reload();
  };

  /** Retry after an error. Without a known revision the startup load never finished: redo it
   *  (local changes are flagged dirty, so the load will ask before anything is replaced). */
  const handleRetryServer = () => {
    if (revisionRef.current === null) {
      window.location.reload();
      return;
    }
    setServerStatus('ready');
  };

  const handleOverwriteServer = () => {
    pushToServer(dbStateRef.current, '*')
      .then(() => setServerStatus('ready'))
      .catch(() => setServerStatus('error'));
  };

  // Setup Google Drive Auth Listener & check for remote backups on load
  useEffect(() => {
    const unsubscribe = initAuthListener(
      async (user, token) => {
        // User is signed in with Google Drive scope
        setDbState((prev) => ({
          ...prev,
          cloudSync: {
            ...prev.cloudSync,
            enabled: true,
            accountEmail: user.email,
          },
        }));

        // Check if there is an existing backup in Google Drive AppDataFolder
        try {
          const remoteFile = await findRemoteBackup(token);
          if (remoteFile) {
            // Check if remote modified time is newer or differs
            setRemoteBackupFound(remoteFile);
          }
        } catch (err) {
          console.warn('Could not check remote backup on startup:', err);
        }
      },
      () => {
        setDbState((prev) => ({
          ...prev,
          cloudSync: {
            ...prev.cloudSync,
            enabled: false,
            accountEmail: null,
          },
        }));
      }
    );

    return () => unsubscribe();
  }, []);

  // Cadence alerts count for navigation badge
  const cadenceAnalysis = useMemo(() => {
    return analyzeCadenceAndAnomalies(dbState.transactions, dbState.categories, undefined, selectedMonth);
  }, [dbState.transactions, dbState.categories, selectedMonth]);

  // Database mutations
  const handleImportTransactions = (newTxs: Transaction[]) => {
    setDbState((prev) => ({
      ...prev,
      // Learned rules (manual corrections, accepted AI suggestions) win over built-in keywords
      transactions: [...applyUserRules(newTxs, prev.userRules), ...prev.transactions],
    }));
  };

  /**
   * Manual category change = a lesson: remember merchant -> category and move the other
   * transactions of that merchant that still sit in the old category (manual choices elsewhere stay).
   */
  const handleUpdateTransaction = (edited: Transaction) => {
    setDbState((prev) => {
      const before = prev.transactions.find((t) => t.id === edited.id);
      const categoryChanged = before && before.category !== edited.category;
      if (!categoryChanged) {
        return { ...prev, transactions: prev.transactions.map((t) => (t.id === edited.id ? edited : t)) };
      }
      const updated = withCategory(edited, edited.category);
      const key = normalizeMerchantKey(updated.recipient, updated.title);
      return {
        ...prev,
        userRules: upsertUserRule(prev.userRules, key, updated.category, 'manual'),
        transactions: prev.transactions.map((t) => {
          if (t.id === updated.id) return updated;
          if (key && t.category === before.category && normalizeMerchantKey(t.recipient, t.title) === key) {
            return withCategory(t, updated.category);
          }
          return t;
        }),
      };
    });
  };

  /** Accepted AI suggestions: applied and remembered as rules, so the LLM is asked once per merchant. */
  const handleApplyAiCategories = (assignments: Record<string, string>, checkedIds: string[] = []) => {
    const checked = new Set(checkedIds);
    setDbState((prev) => {
      let rules = prev.userRules ?? [];
      const manualPatterns = new Set(rules.filter((r) => r.source === 'manual').map((r) => r.pattern));
      const transactions = prev.transactions.map((t) => {
        const category = assignments[t.id];
        // Only touch what is still uncategorized: a manual change made while the model was thinking wins
        if (t.category !== AI_CANDIDATE_CATEGORY) return t;
        if (!category || category === t.category) {
          // the model looked at it and had no better idea: do not send it again next time
          return checked.has(t.id) && !t.aiChecked ? { ...t, aiChecked: true } : t;
        }
        const key = normalizeMerchantKey(t.recipient, t.title);
        if (!manualPatterns.has(key)) rules = upsertUserRule(rules, key, category, 'ai');
        return withCategory(t, category);
      });
      return { ...prev, transactions, userRules: rules };
    });
  };

  const handleDeleteTransaction = (id: string) => {
    setDbState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== id),
    }));
  };

  const handleAddTransaction = (newTx: Transaction) => {
    setDbState((prev) => ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
    }));
  };

  const handleUpdateB2BProfile = (updated: B2BProfile) => {
    setDbState((prev) => ({
      ...prev,
      b2bProfile: updated,
    }));
  };

  const handleUpdateCategories = (updatedCategories: CategoryContract[]) => {
    setDbState((prev) => ({
      ...prev,
      categories: updatedCategories,
    }));
  };

  // Confirmation lives in RulesAndB2BTab; on the server the previous state stays in backups/
  const handleResetSeedData = () => {
    setDbState(generateSeedDatabase());
  };

  // Google Drive Manual Sync Trigger
  const handleTriggerSync = async () => {
    if (!dbState.cloudSync.accountEmail) {
      setActiveTab('rules_b2b');
      return;
    }

    setIsSyncing(true);
    try {
      const res = await uploadEncryptedBackup(dbState);
      const syncDate = new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
      setDbState((prev) => ({
        ...prev,
        cloudSync: {
          ...prev.cloudSync,
          lastSyncDate: syncDate,
        },
      }));
    } catch (err: any) {
      alert('Błąd synchronizacji: ' + err.message);
    } finally {
      setIsSyncing(false);
    }
  };

  // Cloud Restore Handlers (Replace vs Merge)
  const handleRestoreReplace = async () => {
    if (!remoteBackupFound) return;
    const restored = await downloadAndDecryptBackup(remoteBackupFound.id);
    setDbState(restored);
    setRemoteBackupFound(null);
  };

  const handleRestoreMerge = async () => {
    if (!remoteBackupFound) return;
    const restored = await downloadAndDecryptBackup(remoteBackupFound.id);
    
    // Merge without duplicates using SHA-256 hash IDs
    const existingIds = new Set(dbState.transactions.map((t) => t.id));
    const mergedTxs = [...dbState.transactions];

    for (const t of restored.transactions) {
      if (!existingIds.has(t.id)) {
        mergedTxs.push(t);
        existingIds.add(t.id);
      }
    }

    setDbState((prev) => ({
      ...prev,
      transactions: mergedTxs,
    }));
    setRemoteBackupFound(null);
  };

  return (
    <AndroidFrame
      isFrameEnabled={isFrameEnabled}
      onToggleFrame={() => {
        const next = !isFrameEnabled;
        setIsFrameEnabled(next);
        localStorage.setItem(FRAME_STORAGE_KEY, String(next));
      }}
    >
      {/* Material 3 Top App Bar */}
      <TopAppBar
        currentMonth={selectedMonth}
        availableMonths={availableMonths}
        onMonthChange={setSelectedMonth}
        isDarkMode={isDarkMode}
        onToggleTheme={() => setIsDarkMode(!isDarkMode)}
        isSyncing={isSyncing}
        cloudSyncEnabled={dbState.cloudSync.enabled}
        hideCloudSync={serverConfig !== null}
        lastSyncDate={dbState.cloudSync.lastSyncDate}
        onTriggerSync={handleTriggerSync}
        onOpenExportReport={() => setIsExportModalOpen(true)}
        isFrameEnabled={isFrameEnabled}
        onToggleFrame={() => {
          const next = !isFrameEnabled;
          setIsFrameEnabled(next);
          localStorage.setItem(FRAME_STORAGE_KEY, String(next));
        }}
      />

      {serverStatus === 'error' && (
        <div className="px-3 py-2 text-xs bg-red-600 text-white flex items-center justify-center gap-3">
          <span>Brak połączenia z serwerem - zmiany są na razie tylko w tej przeglądarce (nie przepadną).</span>
          <button onClick={handleRetryServer} className="underline font-semibold cursor-pointer">
            Spróbuj zapisać ponownie
          </button>
        </div>
      )}

      {serverStatus === 'conflict' && (
        <div className="px-3 py-2 text-xs bg-amber-500 text-black flex flex-wrap items-center justify-center gap-3">
          <span>Dane zmieniły się na innym urządzeniu. Którą wersję zostawić?</span>
          <button onClick={handleKeepServerVersion} className="underline font-semibold cursor-pointer">
            Wczytaj z serwera
          </button>
          <button onClick={handleOverwriteServer} className="underline font-semibold cursor-pointer">
            Zostaw wersję z tego urządzenia
          </button>
        </div>
      )}

      {serverStatus === 'checking' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 text-white text-sm">
          Wczytywanie danych…
        </div>
      )}

      {/* Main Tab Screen Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {activeTab === 'dashboard' && (
          <DashboardTab
            transactions={dbState.transactions}
            categories={dbState.categories}
            b2bProfile={dbState.b2bProfile}
            currentMonth={selectedMonth}
            onSelectCategoryFilter={(catName) => {
              setCategoryFilterFromDashboard(catName);
              setActiveTab('transactions');
            }}
            onNavigateToTransactions={() => setActiveTab('transactions')}
            onNavigateToForecast={() => setActiveTab('forecast')}
          />
        )}

        {activeTab === 'transactions' && (
          <TransactionsTab
            transactions={dbState.transactions}
            categories={dbState.categories}
            currentMonth={selectedMonth}
            onImportTransactions={handleImportTransactions}
            onUpdateTransaction={handleUpdateTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onAddTransaction={handleAddTransaction}
            initialCategoryFilter={categoryFilterFromDashboard}
            aiModel={serverConfig?.llmEnabled ? serverConfig.llmModel : null}
            onApplyAiCategories={handleApplyAiCategories}
            userRules={dbState.userRules}
          />
        )}

        {activeTab === 'forecast' && (
          <ForecastTab
            transactions={dbState.transactions}
            categories={dbState.categories}
            b2bProfile={dbState.b2bProfile}
            onUpdateCategories={handleUpdateCategories}
            onImportTransactions={handleImportTransactions}
          />
        )}

        {activeTab === 'rules_b2b' && (
          <RulesAndB2BTab
            b2bProfile={dbState.b2bProfile}
            categories={dbState.categories}
            onUpdateB2BProfile={handleUpdateB2BProfile}
            onUpdateCategories={handleUpdateCategories}
            fullDatabaseState={dbState}
            onRestoreDatabase={(restored) => setDbState(restored)}
            onResetSeedData={handleResetSeedData}
            serverMode={serverConfig !== null}
          />
        )}
      </main>

      {/* Material 3 Bottom Navigation Bar */}
      <BottomNavBar
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab !== 'transactions') setCategoryFilterFromDashboard(null);
          setActiveTab(tab);
        }}
        alertCount={cadenceAnalysis.alerts.length + cadenceAnalysis.anomalies.length}
        transactionCount={dbState.transactions.length}
      />

      {/* Startup Cloud Restore Prompt Modal */}
      {remoteBackupFound && (
        <CloudRestoreDialog
          backupInfo={remoteBackupFound}
          onRestoreReplace={handleRestoreReplace}
          onRestoreMerge={handleRestoreMerge}
          onDismiss={() => setRemoteBackupFound(null)}
        />
      )}

      {/* Export Report / Share Sheet Modal */}
      <ReportExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        transactions={dbState.transactions}
        categories={dbState.categories}
        b2bProfile={dbState.b2bProfile}
        currentMonth={selectedMonth}
      />
    </AndroidFrame>
  );
}
