import React, { useEffect, useState } from 'react';
import { HardDrive, RefreshCw, ShieldCheck } from 'lucide-react';
import { fetchBackupInfo, type ServerBackupInfo } from '../services/serverApi.ts';

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatSize = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} kB`);

/**
 * Replaces the Google Drive sync when the app runs on its own server (Home Assistant add-on):
 * the data already lives on the server, which keeps daily snapshots. Shows proof that it works.
 */
export const ServerBackupPanel: React.FC = () => {
  const [info, setInfo] = useState<ServerBackupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setInfo(await fetchBackupInfo());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <section
      aria-labelledby="server-backup-heading"
      className="p-4 rounded-3xl bg-white dark:bg-[#1a1c22] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <HardDrive className="w-4 h-4" />
          </div>
          <div>
            <h3 id="server-backup-heading" className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              Dane i kopie zapasowe
            </h3>
            <p className="text-[10px] text-slate-500">
              {info?.haAddon ? 'Zapisywane na Home Assistant' : 'Zapisywane na serwerze aplikacji'}
            </p>
          </div>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          aria-label="Odśwież stan kopii"
          title="Odśwież stan kopii"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-2xl text-xs bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800">
          Nie udało się odczytać stanu kopii: {error}
        </div>
      )}

      {info && (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
            <dt className="text-[10px] uppercase text-slate-500 font-semibold">Ostatni zapis danych</dt>
            <dd className="font-bold text-slate-900 dark:text-white mt-0.5">
              {info.database ? formatDateTime(info.database.savedAt) : 'brak'}
            </dd>
            {info.database && <dd className="text-[10px] text-slate-500">{formatSize(info.database.sizeBytes)}</dd>}
          </div>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
            <dt className="text-[10px] uppercase text-slate-500 font-semibold">Najnowsza kopia (stan z)</dt>
            <dd className="font-bold text-slate-900 dark:text-white mt-0.5">
              {info.latestSnapshot ? formatDateTime(info.latestSnapshot.savedAt) : 'jeszcze żadnej'}
            </dd>
            {info.latestSnapshot && <dd className="text-[10px] text-slate-500">{info.latestSnapshot.name}</dd>}
          </div>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
            <dt className="text-[10px] uppercase text-slate-500 font-semibold">Kopii dziennych</dt>
            <dd className="font-bold text-slate-900 dark:text-white mt-0.5">
              {info.snapshotCount} z {info.keep}
            </dd>
            {info.oldestSnapshot && (
              <dd className="text-[10px] text-slate-500">najstarsza: {formatDateTime(info.oldestSnapshot.savedAt)}</dd>
            )}
          </div>
        </dl>
      )}

      <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/80 text-[10px] text-slate-500 leading-relaxed flex items-start gap-2">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
        <span>
          Każda zmiana zapisuje się od razu na serwerze. Raz dziennie (przy pierwszej zmianie danego dnia)
          powstaje kopia poprzedniego stanu, trzymane jest {info?.keep ?? 30} ostatnich.
          {info?.haAddon &&
            ' Kopie zapasowe Home Assistant (Ustawienia → System → Kopie zapasowe) obejmują też dane tej aplikacji, więc możesz je trzymać poza domem (np. na Dysku Google przez integrację HA).'}
        </span>
      </div>
    </section>
  );
};
