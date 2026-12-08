import { RELEASE_API, STABLE_VERSION } from '../shared/releases.js';

const refreshInterval = 6 * 60 * 60 * 1000;
const retryInterval = 15 * 60 * 1000;

// 只接受公开正式版本的日期和文字，不将 GitHub 提供的附件或地址传给渲染窗口。
export function normalizeReleaseHistory(data) {
  if (!Array.isArray(data)) return [];
  return data.flatMap((release) => {
    if (release?.draft || release?.prerelease || typeof release?.tag_name !== 'string'
      || !STABLE_VERSION.test(release.tag_name) || typeof release.published_at !== 'string'
      || !Number.isFinite(Date.parse(release.published_at))) return [];
    const tag = release.tag_name;
    return [{
      tag,
      version: tag.replace(/^v/, ''),
      published: release.published_at,
      title: typeof release.name === 'string' ? release.name.trim().slice(0, 160) : '',
      notes: typeof release.body === 'string' ? release.body.trim().slice(0, 24000) : '',
    }];
  });
}

// 打开页面时合并新发布，离线直接沿用安装包中的历史。
export class ReleaseHistory {
  // 同一进程只请求一次正在读取的历史，新窗口也可复用。
  constructor(fetch) {
    this.fetch = fetch;
    this.entries = [];
    this.nextRefresh = 0;
    this.lifetime = new AbortController();
  }

  // 限流和离线不会覆盖上次成功的结果，也不会阻塞本地内容。
  read() {
    if (this.pending) return this.pending;
    if (!this.fetch || this.lifetime.signal.aborted || Date.now() < this.nextRefresh)
      return Promise.resolve(this.entries);
    this.pending = this.refresh().finally(() => { this.pending = null; });
    return this.pending;
  }

  // 只按需读取近期正式版，已收录的旧版本由本地目录提供。
  async refresh() {
    this.nextRefresh = Date.now() + retryInterval;
    try {
      const response = await this.fetch(`${RELEASE_API}?per_page=12`, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(12000)]),
      });
      if (response.status === 403 || response.status === 429) this.nextRefresh = Date.now() + 60 * 60 * 1000;
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          this.entries = normalizeReleaseHistory(data);
          this.nextRefresh = Date.now() + refreshInterval;
        }
      }
    } catch {
      // 网络失败时保持之前的历史，由下一次打开页面触发重试。
    }
    return this.entries;
  }

  // 随应用退出取消在途刷新。
  stop() {
    this.lifetime.abort();
    return this.pending;
  }
}
