/**
 * 深色模式主题（S2）：
 * - localStorage["studyup-theme"] 持久化 Theme（light / dark / system）；
 * - "system" 跟随 matchMedia("(prefers-color-scheme: dark)");
 * - 实际生效的明暗写在 <html data-theme="light|dark">，index.css 据此翻转设计令牌；
 * - 本模块被引入时即同步执行一次写入，保证刷新/首屏不闪屏。
 *
 * 对外签名与 SettingsPage 对接，勿改。
 */
import { useEffect, useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

/** 实际生效的明暗 */
type Resolved = "light" | "dark";

/** 持久化键（SettingsPage 按此对接） */
const STORAGE_KEY = "studyup-theme";

/** 系统深色偏好查询 */
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** 主题快照：theme 为用户选择，resolved 为实际生效明暗 */
interface ThemeState {
  theme: Theme;
  resolved: Resolved;
}

/** 值是否为合法 Theme（storage 里可能存有历史脏数据） */
function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

/** 读取持久化主题；无记录或非法值按 system 处理 */
function readStoredTheme(): Theme {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    return isTheme(raw) ? raw : "system";
  } catch {
    // 隐私模式等场景 storage 可能抛异常，回退到 system
    return "system";
  }
}

/** 取系统深色偏好查询对象；不支持 matchMedia 时返回 null */
function getDarkQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(DARK_QUERY);
}

/** 把 Theme 解析为实际生效的明暗 */
function resolveTheme(theme: Theme): Resolved {
  if (theme !== "system") return theme;
  return getDarkQuery()?.matches === true ? "dark" : "light";
}

/** 写入 <html data-theme="light|dark">（index.css 的深色覆盖依赖它） */
function applyToDocument(resolved: Resolved): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
  }
}

/** 由 Theme 构建快照 */
function buildState(theme: Theme): ThemeState {
  return { theme, resolved: resolveTheme(theme) };
}

/* ── 模块级共享状态：多处 useTheme() 始终看到同一份主题 ── */
const listeners = new Set<() => void>();
let state: ThemeState = buildState(readStoredTheme());

/** 提交新状态：同步写 DOM，再通知所有订阅者 */
function commit(next: ThemeState): void {
  applyToDocument(next.resolved);
  if (next.theme === state.theme && next.resolved === state.resolved) return;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ThemeState {
  return state;
}

/** 服务端快照（纯客户端 SPA 不会用到，仅为签名完整） */
const SERVER_SNAPSHOT: ThemeState = { theme: "system", resolved: "light" };

function getServerSnapshot(): ThemeState {
  return SERVER_SNAPSHOT;
}

/** 持久化并立即生效 */
function persistTheme(theme: Theme): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // 存储不可用时仅在本次会话内生效
  }
  commit(buildState(theme));
}

// 初始同步执行：模块一被引入就写 data-theme，避免深浅色闪屏
applyToDocument(state.resolved);

export function useTheme(): {
  theme: Theme;
  resolved: "light" | "dark";
  setTheme: (t: Theme) => void;
} {
  useEffect(() => {
    // 挂载时重新对齐一次：系统偏好或存储值可能在模块初始化之后变化
    commit(buildState(readStoredTheme()));

    // system 模式下跟随系统明暗变化
    const media = getDarkQuery();
    const onMediaChange = (): void => {
      if (state.theme === "system") commit(buildState("system"));
    };
    if (media) {
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", onMediaChange);
      } else {
        // 老旧浏览器只有废弃的 addListener
        media.addListener(onMediaChange);
      }
    }

    // 跨标签页同步：其它标签页改主题时跟随
    const onStorage = (event: StorageEvent): void => {
      if (event.key === STORAGE_KEY && isTheme(event.newValue)) {
        commit(buildState(event.newValue));
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      if (media) {
        if (typeof media.removeEventListener === "function") {
          media.removeEventListener("change", onMediaChange);
        } else {
          media.removeListener(onMediaChange);
        }
      }
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { theme: snapshot.theme, resolved: snapshot.resolved, setTheme: persistTheme };
}
