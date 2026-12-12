import { Suspense, lazy, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useParams } from "react-router-dom";
import { CommandPalette } from "./components/CommandPalette";
import { ConfigProvider, useConfig } from "./config-context";
import { TracksProvider, useTracks } from "./track-context";
import { useTheme } from "./hooks/useTheme";
import { startAutoSync } from "./sync/sync";
import SetupPage from "./pages/SetupPage";

const HomePage = lazy(() => import("./pages/HomePage"));
const AddTrackPage = lazy(() => import("./pages/AddTrackPage"));
const TrackPage = lazy(() => import("./pages/TrackPage"));
const SessionPage = lazy(() => import("./pages/SessionPage"));
const SearchPage = lazy(() => import("./pages/SearchPage"));
const WordBookPage = lazy(() => import("./pages/WordBookPage"));
const GraphPage = lazy(() => import("./pages/GraphPage"));
const GalleryPage = lazy(() => import("./pages/GalleryPage"));
const NotesPage = lazy(() => import("./pages/NotesPage"));
const ModelsPage = lazy(() => import("./pages/ModelsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

const GLOBAL_LINKS = [
  { to: "/words", label: "词本" },
  { to: "/notes", label: "笔记" },
  { to: "/graph", label: "知识图谱" },
  { to: "/gallery", label: "图解画廊" },
  { to: "/models", label: "思维模型" },
  { to: "/settings", label: "设置" },
];

/** 侧边栏属性：窄屏抽屉（<768px）的开合控制 */
interface SidebarProps {
  /** 抽屉是否滑出（桌面端恒为常驻显示，不受影响） */
  drawerOpen: boolean;
  /** 点击任意导航链接后关闭抽屉 */
  onNavigate: () => void;
  /** 点击遮罩关闭抽屉 */
  onClose: () => void;
}

/** 左侧边栏：学习内容（track）+ 全局入口；窄屏下作为抽屉滑出 */
function Sidebar({ drawerOpen, onNavigate, onClose }: SidebarProps) {
  const { tracks } = useTracks();
  const { offlineOnly } = useConfig();
  // 离线数据管理：隐藏学习内容，只留本地数据入口（O10）
  const shownTracks = offlineOnly ? [] : tracks;
  return (
    <>
      {/* 窄屏抽屉遮罩：半透明压暗，点击关闭；桌面端隐藏。
          遮罩统一用中性黑，避免明暗模式下随 ink 反色 */}
      <button
        type="button"
        aria-label="关闭导航菜单"
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/40 transition-opacity duration-200 md:hidden ${
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      {/* 桌面（≥768px）：sticky 常驻左侧；窄屏：fixed 抽屉随状态滑入/滑出 */}
      <aside
        aria-label="主导航"
        className={`fixed inset-y-0 left-0 z-40 flex h-screen w-64 max-w-[80vw] shrink-0 flex-col border-r border-hair bg-surface shadow-[6px_0_24px_-20px_rgba(25,28,34,0.25)] transition-transform duration-200 ease-out md:sticky md:top-0 md:z-auto md:w-56 md:translate-x-0 ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="px-4 pb-4 pt-5">
          <NavLink
            to="/"
            onClick={onNavigate}
            className="brand-mark inline-block font-serif text-xl font-semibold tracking-tight text-ink"
          >
            StudyUp
          </NavLink>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-2">
          <div className="px-2.5 pb-1.5 text-xs text-faint">学习内容</div>
          {shownTracks.map((t) => (
            <div key={t.id} className="mb-1.5">
              <NavLink
                to={`/track/${t.id}/teach`}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `block truncate rounded-md px-2.5 py-1.5 text-sm transition-colors ${
                    isActive ? "font-medium text-pine" : "text-ink hover:bg-paper"
                  }`
                }
                title={t.title}
              >
                {t.title}
              </NavLink>
              <div className="ml-2 border-l border-hair">
                {[
                  { tab: "teach", label: "教学" },
                  { tab: "practice", label: "练习" },
                  { tab: "materials", label: "资料" },
                  ...(t.kind === "english" ? [{ tab: "typing", label: "打字背单词" }] : []),
                ].map((item) => (
                  <NavLink
                    key={item.tab}
                    to={`/track/${t.id}/${item.tab}`}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      `block border-l-2 px-3 py-1 text-xs transition-colors ${
                        isActive
                          ? "-ml-px border-pine font-medium text-pine"
                          : "border-transparent text-graphite hover:text-ink"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}

          {offlineOnly ? null : (
            <NavLink
              to="/add"
              onClick={onNavigate}
              className="mt-2 block rounded-md px-2.5 py-1.5 text-sm text-graphite transition-colors hover:bg-paper hover:text-pine"
            >
              ＋ 添加学习内容
            </NavLink>
          )}
          {offlineOnly ? (
            <p className="mt-2 px-2.5 text-xs text-faint">离线数据管理（未配置模型）</p>
          ) : null}
        </nav>

        <div className="border-t border-hair px-2 py-2">
          {GLOBAL_LINKS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={({ isActive }) =>
                `block rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                  isActive ? "bg-paper font-medium text-ink" : "text-graphite hover:text-ink"
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      </aside>
    </>
  );
}

function Loading() {
  // 骨架屏（J3）：加载中的结构占位，比一行灰字更"就绪"
  return (
    <div className="mx-auto w-full max-w-6xl animate-pulse space-y-4 px-6 py-10" role="status" aria-label="加载中">
      <div className="h-6 w-40 rounded-md bg-hair" />
      <div className="h-24 rounded-xl bg-hair" />
      <div className="h-4 w-2/3 rounded-md bg-hair" />
      <div className="h-4 w-1/2 rounded-md bg-hair" />
    </div>
  );
}

/** 让 /track/:id 保持侧边栏高亮的兼容路由（默认 tab=teach） */
function TrackRouteAdapter() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/track/${id}/teach`} replace />;
}

function Shell() {
  const { provider, ready, offlineOnly } = useConfig();
  // 窄屏抽屉开合状态（桌面端无视觉影响）
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = (): void => setDrawerOpen(false);
  // 命令面板（G1）：Ctrl/⌘+K 唤起
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!ready) return <Loading />;
  // API 必选策略：未配置只有配置页；但允许「离线管理本地数据」（O10）
  if (!provider && !offlineOnly) return <SetupPage />;

  return (
    <div className="flex min-h-full">
      <Sidebar drawerOpen={drawerOpen} onNavigate={closeDrawer} onClose={closeDrawer} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 窄屏移动头栏：48px，汉堡按钮 + 标题；桌面端隐藏 */}
        <header className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b border-hair bg-surface px-3 md:hidden">
          <button
            type="button"
            aria-label="打开导航菜单"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="rounded-md p-2 text-graphite transition-colors hover:bg-paper hover:text-ink"
          >
            {/* 汉堡按钮：三横线图标 */}
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path
                d="M2.5 4.5h13M2.5 9h13M2.5 13.5h13"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <span className="brand-mark inline-block font-serif text-lg font-semibold tracking-tight text-ink">StudyUp</span>
        </header>

        <main className="flex-1">
          <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-6">
            <Suspense fallback={<Loading />}>              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/add" element={<AddTrackPage />} />
                <Route path="/track/:id" element={<TrackRouteAdapter />} />
                <Route path="/track/:id/:tab" element={<TrackPage />} />
                <Route path="/session/:id" element={<SessionPage />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/words" element={<WordBookPage />} />
                <Route path="/graph" element={<GraphPage />} />
                <Route path="/gallery" element={<GalleryPage />} />
                <Route path="/notes" element={<NotesPage />} />
                <Route path="/models" element={<ModelsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </div>
        </main>
        {/* 命令面板（G1）：Ctrl/⌘+K */}
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      </div>
    </div>
  );
}

export default function App() {
  // 挂载主题：内部同步写 <html data-theme>，刷新不闪屏
  useTheme();
  // 服务器同步（WebDAV）：装数据变更钩子 + 自动同步一次（未配置时静默跳过）
  useEffect(() => {
    void startAutoSync();
  }, []);
  return (
    <ConfigProvider>
      <TracksProvider>
        <Shell />
      </TracksProvider>
    </ConfigProvider>
  );
}
