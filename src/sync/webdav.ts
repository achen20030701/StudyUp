// WebDAV 客户端：只用浏览器 fetch，不引第三方库。
// 三个动词够用：PROPFIND 测试连接、PUT 上传快照、GET 下载快照。
// 快照就是一个 JSON 文件（SNAPSHOT_FILE）放在你自己的 WebDAV 目录里。

/** WebDAV 连接配置 */
export interface WebDavConfig {
  /** WebDAV 目录地址，例如 https://example.com/dav/studyup/ */
  url: string;
  username: string;
  password: string;
}

/** 服务器上的快照文件名（固定） */
export const SNAPSHOT_FILE = "studyup-sync.json";

/** 归一化目录地址：去空白、补结尾斜杠 */
export function normalizeDavUrl(url: string): string {
  const u = url.trim();
  return u.endsWith("/") ? u : `${u}/`;
}

// Basic 认证头（UTF-8 安全：中文用户名/密码不乱码）
function toBase64(s: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(s)));
}

export function authHeader(username: string, password: string): string {
  return `Basic ${toBase64(`${username}:${password}`)}`;
}

/** 快照文件的完整地址 */
export function snapshotUrl(cfg: WebDavConfig): string {
  return normalizeDavUrl(cfg.url) + SNAPSHOT_FILE;
}

// 状态码 → 人话（认证/权限/路径是 WebDAV 最常见的三种失败）
function davError(res: Response, target: string): Error {
  if (res.status === 401) return new Error("认证失败：用户名或密码不对");
  if (res.status === 403) return new Error("没有权限访问这个目录");
  if (res.status === 404) return new Error(`服务器上找不到路径：${target}`);
  return new Error(`服务器返回 ${res.status}`);
}

function networkError(): Error {
  return new Error("无法连接服务器（检查网络和地址）");
}

/** 测试连接：对目录发 PROPFIND（Depth 0），2xx/207 都算通 */
export async function testConnection(cfg: WebDavConfig): Promise<void> {
  const target = normalizeDavUrl(cfg.url);
  let res: Response;
  try {
    res = await fetch(target, {
      method: "PROPFIND",
      headers: { Authorization: authHeader(cfg.username, cfg.password), Depth: "0" },
    });
  } catch {
    throw networkError();
  }
  if (!res.ok && res.status !== 207) throw davError(res, target);
}

/** 上传快照（PUT 覆盖写） */
export async function uploadSnapshot(cfg: WebDavConfig, json: string): Promise<void> {
  const target = snapshotUrl(cfg);
  let res: Response;
  try {
    res = await fetch(target, {
      method: "PUT",
      headers: {
        Authorization: authHeader(cfg.username, cfg.password),
        "Content-Type": "application/json",
      },
      body: json,
    });
  } catch {
    throw networkError();
  }
  if (!res.ok) throw davError(res, target);
}

/** 下载快照；服务器上还没有（404）返回 null */
export async function downloadSnapshot(cfg: WebDavConfig): Promise<string | null> {
  const target = snapshotUrl(cfg);
  let res: Response;
  try {
    res = await fetch(target, {
      method: "GET",
      headers: { Authorization: authHeader(cfg.username, cfg.password) },
    });
  } catch {
    throw networkError();
  }
  if (res.status === 404) return null;
  if (!res.ok) throw davError(res, target);
  return res.text();
}
