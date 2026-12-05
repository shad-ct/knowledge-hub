import { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { API_BASE_URL } from '../lib/api';
import { getLastSync, syncOfflineLibrary } from '../lib/offline';

export default function OfflineSync() {
  const [online, setOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string>();
  const [updated, setUpdated] = useState<number>();
  const syncingRef = useRef(false);

  const sync = useCallback(async () => {
    if (!navigator.onLine || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const apiKey = localStorage.getItem('kh_api_key');
      const apiBase = API_BASE_URL.startsWith('/') ? `${window.location.origin}${API_BASE_URL}` : API_BASE_URL;
      const result = await syncOfflineLibrary(apiBase, apiKey || undefined);
      setLastSync(result.lastSync);
      setUpdated(result.updated);
    } catch {
      // Keep the previous offline snapshot available if the server is unreachable.
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    const refreshLastSync = () => getLastSync().then(setLastSync);
    const onOnline = () => { setOnline(true); void sync(); };
    const onOffline = () => setOnline(false);
    refreshLastSync();
    void sync();
    const timer = window.setInterval(() => void sync(), 15 * 60 * 1000);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [sync]);

  const dateLabel = lastSync ? new Date(lastSync).toLocaleString() : 'Not synced yet';
  return (
    <button
      type="button"
      onClick={() => void sync()}
      className="fixed bottom-[4.2rem] right-3 z-40 flex items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow-lg backdrop-blur md:bottom-4"
      title={`${online ? 'Online' : 'Offline'} · Last sync: ${dateLabel}${updated === undefined ? '' : ` · ${updated} records updated`}`}
      aria-label={`Offline sync status. ${online ? 'Online' : 'Offline'}. Last sync: ${dateLabel}. Tap to sync.`}
    >
      {syncing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : online ? <Cloud className="h-3.5 w-3.5" /> : <CloudOff className="h-3.5 w-3.5" />}
      <span>{syncing ? 'Syncing' : online ? 'Online · cached' : 'Offline'}</span>
    </button>
  );
}
