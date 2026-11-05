import type { MapData } from '@rodno/shared';
// Import jawny (nie auto-import), bo auto-import tego composable bywał gubiony przy HMR.
import { useApiBase } from './useApiBase';

/** Wywołania API mapy rodzinnej (osobno od useApi, żeby nie mieszać modułów). Token z cookie `rodno_token` jako Bearer. */
export function useMapApi() {
  const base = useApiBase();
  const token = useCookie<string | null>('rodno_token');
  const headers = (): Record<string, string> => (token.value ? { Authorization: `Bearer ${token.value}` } : {});

  return {
    /** Miejsca ze współrzędnymi i zdarzenia całego drzewa w zwartej postaci. */
    mapData: (treeId: string) => $fetch<MapData>(`${base}/map`, { query: { treeId }, headers: headers() }),
  };
}
