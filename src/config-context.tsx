/**
 * 全局配置上下文：模型端点配置的加载与保存。
 * 配置存本地（store/settings），key 只在浏览器内。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { ProviderConfig } from "./ai/types";
import { getSetting, setSetting } from "./store/db";

export const PROVIDER_SETTING_KEY = "provider";

interface ConfigContextValue {
  /** null = 尚未配置（只能停留在 Setup 页） */
  provider: ProviderConfig | null;
  ready: boolean;
  /** 离线数据管理：无模型配置时仅开放备份/快照等本地数据功能（O10） */
  offlineOnly: boolean;
  enterOffline: () => void;
  saveProvider: (config: ProviderConfig) => Promise<void>;
  clearProvider: () => Promise<void>;
}

const ConfigContext = createContext<ConfigContextValue | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [provider, setProvider] = useState<ProviderConfig | null>(null);
  const [ready, setReady] = useState(false);
  // 离线数据管理（O10/#11）：刷新后仍保持离线态，不闪回配置页
  const [offlineOnly, setOfflineOnly] = useState(() => {
    try {
      return localStorage.getItem("studyup-offline") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let alive = true;
    void getSetting<ProviderConfig | null>(PROVIDER_SETTING_KEY, null).then((p) => {
      if (alive) {
        setProvider(p);
        setReady(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const saveProvider = useCallback(async (config: ProviderConfig) => {
    await setSetting(PROVIDER_SETTING_KEY, config);
    setProvider(config);
    // 配好模型即退出离线态（否则侧边栏一直缺学习内容）
    setOfflineOnly(false);
    try {
      localStorage.removeItem("studyup-offline");
    } catch {
      // 忽略
    }
  }, []);

  const clearProvider = useCallback(async () => {
    await setSetting(PROVIDER_SETTING_KEY, null);
    setProvider(null);
  }, []);

  // （离线态由 enterOffline 写入、saveProvider 清除——生命周期闭环）

  return (
    <ConfigContext.Provider
      value={{
        provider,
        ready,
        offlineOnly,
        enterOffline: () => {
          setOfflineOnly(true);
          try {
            localStorage.setItem("studyup-offline", "1");
          } catch {
            // 存不下也无妨，仅影响刷新后是否保持
          }
        },
        saveProvider,
        clearProvider,
      }}
    >
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig(): ConfigContextValue {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error("useConfig 必须在 ConfigProvider 内使用");
  return ctx;
}
