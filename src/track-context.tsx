/**
 * 学习内容（tracks）全局上下文：供左侧边栏与页面共享。
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { listTracks, type TrackRecord } from "./store/db";

interface TracksContextValue {
  tracks: TrackRecord[];
  ready: boolean;
  refresh: () => Promise<void>;
}

const TracksContext = createContext<TracksContextValue | null>(null);

export function TracksProvider({ children }: { children: ReactNode }) {
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    setTracks(await listTracks());
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return <TracksContext.Provider value={{ tracks, ready, refresh }}>{children}</TracksContext.Provider>;
}

export function useTracks(): TracksContextValue {
  const ctx = useContext(TracksContext);
  if (!ctx) throw new Error("useTracks 必须在 TracksProvider 内使用");
  return ctx;
}
