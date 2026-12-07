/**
 * StudyUp Service Worker（极简版，无第三方依赖）
 *
 * 缓存策略：stale-while-revalidate（陈旧优先 + 后台更新）
 *   - 命中缓存：立即返回缓存内容，同时在后台请求网络并更新缓存；
 *   - 未命中：等待网络响应并写入缓存，网络失败才返回兜底错误。
 *
 * 拦截范围：只拦截同源 GET 请求；/api/ 接口与非 GET 请求一律放行，
 * 交回浏览器默认处理，避免缓存动态数据或产生副作用。
 */

// 缓存名：发布新壳时提升版本号，activate 阶段会自动清理旧缓存
const CACHE_NAME = "studyup-shell-v1";

// 静态壳：install 阶段一次性预缓存
const SHELL_ASSETS = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

// install：预缓存静态壳，安装完成后立即跳过等待，尽快生效
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// activate：删除所有旧版本缓存，并接管已打开的页面
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// fetch：只处理同源 GET，其余请求不拦截
self.addEventListener("fetch", (event) => {
  const request = event.request;

  // 非 GET（POST 等）一律放行
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // 跨域请求放行，只缓存同源资源
  if (url.origin !== self.location.origin) return;

  // /api/ 动态接口放行，永不缓存
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(staleWhileRevalidate(event));
});

/**
 * staleWhileRevalidate：
 * 1) 缓存命中 → 立即回缓存，同时后台 fetch 并用新响应覆盖缓存；
 * 2) 未命中   → 等网络响应，成功则写缓存后返回；
 * 3) 网络失败且无缓存 → 返回 503 兜底。
 */
async function staleWhileRevalidate(event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(event.request);

  // 后台（或本次）网络更新：成功响应写回缓存
  const networkUpdate = fetch(event.request).then((response) => {
    if (response && response.ok) {
      // 不阻塞响应体的返回，写缓存失败也静默忽略
      cache.put(event.request, response.clone()).catch(() => undefined);
    }
    return response;
  });

  if (cached) {
    // 命中：先回缓存，后台更新继续跑，不阻塞页面
    event.waitUntil(networkUpdate.catch(() => undefined));
    return cached;
  }

  // 未命中：只能等网络
  try {
    return await networkUpdate;
  } catch {
    return new Response("网络不可用，且暂无缓存", {
      status: 503,
      statusText: "Service Unavailable",
    });
  }
}
