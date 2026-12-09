import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { RESET_SOURCE, isResetRecordId, resetPostUrl } from '../shared/reset-history.js';

const pollInterval = 120_000;
const siteLanguages = new Map([['en-US', 'en'], ['zh-CN', 'zh-CN'], ['zh-HK', 'zh-TW'], ['zh-TW', 'zh-TW'], ['ja-JP', 'ja'], ['ko-KR', 'ko']]);
const summaries = {
  'zh-CN': ['当前状态', '重置次数', '平均重置间隔', '最长等待'],
  'zh-TW': ['目前狀態', '重置次數', '平均重置間隔', '最長等待'],
  ja: ['現在の状況', 'リセット数', '平均リセット間隔', '最長待ち時間'],
  ko: ['현재 상태', '리셋 횟수', '평균 리셋 간격', '최장 대기'],
  en: ['Current status', 'Resets', 'Avg. reset interval', 'Longest wait'],
};

// 读取来源站公开 Markdown 中已经格式化的展示值，绝不把持续时间或间隔重新换算。
function readSummary(markdown, language) {
  const [heading, countLabel, averageLabel, longestLabel] = summaries[language];
  const source = markdown.replaceAll('\r\n', '\n');
  const sections = source.split('\n## ');
  const status = sections.find((section) => section.startsWith(heading + '\n'));
  // 最近一次重置使用 Markdown 中独立的时间行，栏目标题改名时仍能读取原值。
  const latest = source.match(/^\*\*([^*\n]+)\*\* · `([^`\n]+)` · .+$/m);
  const lines = status?.split('\n') ?? [];
  // 按标题匹配已发布字段，保留原有单位、空格和数值精度。
  const field = (label) => {
    const prefix = `- **${label}:** `;
    return lines.find((line) => line.startsWith(prefix))?.slice(prefix.length).trim() || null;
  };
  return { at: Date.parse(latest?.[2]), relative: latest?.[1] ?? null,
    count: field(countLabel), average: field(averageLabel), longest: field(longestLabel) };
}

// 使用来源实际提供的原文、译文和 X 链接，保留社区观察及其原始记录号。
function readRecord(input, scheduled = false) {
  if (!isResetRecordId(input?.tweet_id) || !['regular', 'banked'].includes(input.reset_type)) return null;
  const at = Date.parse(input.announced_at);
  if (!Number.isFinite(at)) return null;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  const display = typeof input.display_text === 'string' ? input.display_text.trim() : '';
  const record = { id: input.tweet_id, at, kind: input.reset_type, text, translation: display !== text ? display : '',
    observed: input.source === 'observed', url: resetPostUrl(input.tweet_url) };
  if (scheduled) {
    const planned = Date.parse(input.scheduled_for);
    record.plannedAt = Number.isFinite(planned) ? planned : null;
  }
  return record;
}

// 页面或通知启用时才读取来源站，磁盘只保存提醒开关和已通知的编号。
export class ResetTracker extends EventEmitter {
  // 测试可注入网络客户端和时钟，实际应用走主进程的公开网络请求。
  constructor(directory, { fetch = globalThis.fetch, now = Date.now } = {}) {
    super();
    this.file = path.join(directory, 'reset-tracker.json');
    this.fetch = fetch;
    this.now = now;
    this.lifetime = new AbortController();
    this.language = 'en';
    this.records = [];
    this.recordsRevision = 0;
    this.remindersSince = null;
    this.seen = new Set();
    this.writeQueue = Promise.resolve();
    this.nextCheck = 0;
    this.retryAfter = 0;
    this.visible = false;
  }

  // 延续旧版提醒偏好与去重记录，公告和统计以本轮查询为准。
  async start() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.remindersSince = Number.isFinite(saved.remindersSince) ? saved.remindersSince : null;
      this.seen = new Set(Array.isArray(saved.seen) ? saved.seen.filter(isResetRecordId) : []);
    } catch {
      // 首次使用时提醒默认关闭。
    }
    this.schedule();
  }

  // 跟随界面语言选择来源站同一语言的数据及展示文档。
  setLocale(locale) {
    const language = siteLanguages.get(locale) ?? 'en';
    if (language === this.language) return;
    this.language = language;
    this.replaceRecords([]);
    this.latest = this.scheduled = this.summary = this.syncedAt = this.error = null;
    this.nextCheck = 0;
    this.publish();
    this.schedule();
  }

  // 数据来源链接打开与数据请求对应的公开页面。
  get sourceUrl() { return this.language === 'en' ? RESET_SOURCE : `${RESET_SOURCE}/${this.language}`; }

  // 仅在公告内容真正变化时递增版本号，避免刷新状态变化触发整页重建。
  replaceRecords(records) {
    if (isDeepStrictEqual(records, this.records)) return;
    this.records = records;
    this.recordsRevision++;
  }

  // 只从本次来源数据中按记录编号查找已校验的 X 地址。
  postUrl(id) {
    if (!isResetRecordId(id)) return null;
    return [this.scheduled, ...this.records].find((record) => record?.id === id && record.url)?.url ?? null;
  }

  // 界面快照同时描述数据、提醒偏好、正在同步和来源异常。
  publish() {
    this.emit('change', { records: this.records, recordsRevision: this.recordsRevision, language: this.language,
      latest: this.latest, scheduled: this.scheduled,
      summary: this.summary, syncedAt: this.syncedAt, reminders: this.remindersSince !== null,
      error: this.error, loading: !!this.pending, retryAt: this.retryAfter > this.now() ? this.retryAfter : null });
  }

  // 初次打开或缺少展示数据时立即检查，来回切页沿用正常检查间隔。
  setVisible(visible) {
    if (visible === this.visible) return;
    this.visible = visible;
    if (visible) {
      if (!this.summary || this.error) this.nextCheck = 0;
      this.publish();
    }
    this.schedule();
  }

  // 自动检查保留原有节奏，站点要求延后时遵守 Retry-After。
  schedule() {
    clearTimeout(this.timer);
    if (!this.fetch || this.lifetime.signal.aborted || this.pending || (!this.visible && this.remindersSince === null)) return;
    const delay = Math.max(0, this.nextCheck - this.now(), this.retryAfter - this.now());
    if (delay > 2_147_483_647) this.timer = setTimeout(() => this.schedule(), 2_147_483_647);
    else this.timer = setTimeout(() => void this.refresh(), delay);
    this.timer.unref();
  }

  // 开关即时保存，旧公告只展示，不纳入新增提醒。
  async setReminders(enabled) {
    if (enabled === (this.remindersSince !== null)) return;
    const previous = this.remindersSince, next = enabled ? this.now() : null;
    this.remindersSince = next;
    try { await this.save(); }
    catch (error) {
      if (this.remindersSince === next) this.remindersSince = previous;
      this.schedule();
      throw error;
    }
    this.publish();
    this.schedule();
  }

  // 手动和自动刷新共用同一在途请求。
  refresh() {
    if (this.pending) return this.pending;
    if (!this.fetch || this.lifetime.signal.aborted || this.now() < this.retryAfter) return Promise.resolve();
    clearTimeout(this.timer);
    this.pending = this.update().finally(() => {
      this.pending = null;
      if (this.lifetime.signal.aborted) return;
      this.publish();
      this.schedule();
    });
    this.publish();
    return this.pending;
  }

  // 公告使用网站前端数据，统计只接收同批次 Markdown 中的原始展示值。
  async update() {
    const language = this.language, display = this.visible;
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(15_000)]);
    const resource = '/api/resets' + (language === 'en' ? '' : `?locale=${language}`);
    const [feed, document] = await Promise.allSettled([
      this.get(resource, 'application/json', signal).then((response) => response.json()),
      display ? this.get(`/${language === 'en' ? 'index' : language}.md`, 'text/markdown', signal)
        .then((response) => response.text()) : null,
    ]);
    if (this.lifetime.signal.aborted || this.language !== language) return;
    this.nextCheck = this.visible && !display ? 0 : this.now() + pollInterval + Math.random() * 10_000;
    this.latest = this.scheduled = this.summary = this.syncedAt = null;
    this.error = 'feed';
    const data = feed.value;
    const records = Array.isArray(data?.events) && data.events.length === data.stats?.total
      ? data.events.map((entry) => readRecord(entry)) : null;
    if (!records || records.some((record) => !record)) {
      this.replaceRecords([]);
      return;
    }
    this.replaceRecords(records);
    this.latest = records.find((record) => record.at === Date.parse(data.stats.last_reset_at)) ?? null;
    this.scheduled = readRecord(data.scheduled, true);
    this.error = null;
    if (display && records.length) {
      // 两个来源端点短暂不同步时标记缺失，不拼接来自不同时点的统计。
      const summary = document.status === 'fulfilled' ? readSummary(document.value, language) : null;
      if (summary && summary.at === this.latest?.at && summary.count !== null
        && Number(summary.count.replace(/[,\s]/g, '')) === records.length) this.summary = summary;
      if (!this.summary?.relative || !this.summary?.average || !this.summary?.longest) this.error = 'summary';
    }
    if (!this.error) this.syncedAt = this.now();
    await this.notifyNew();
  }

  // 通知沿用原有口径，只发带 Tibo 原帖的新预告或公告，排除社区观察。
  async notifyNew() {
    const since = this.remindersSince;
    if (since === null) return;
    const notices = [];
    for (const record of [...(this.scheduled ? [this.scheduled] : []), ...this.records]) {
      if (record.observed || !record.url?.startsWith('https://x.com/thsottiaux/status/')
        || record.at <= since || this.seen.has(record.id)) continue;
      this.seen.add(record.id);
      notices.push(record);
    }
    if (!notices.length) return;
    // 先保存去重标记，重启后同一条帖子不重复弹出。
    try { await this.save(); }
    catch {
      for (const notice of notices) this.seen.delete(notice.id);
      return;
    }
    if (!this.lifetime.signal.aborted && this.remindersSince === since)
      for (const notice of notices.reverse()) this.emit('announcement', notice);
  }

  // 请求公开地址并服从上游限流，失败不使用之前的应答。
  async get(resource, accept, signal) {
    const response = await this.fetch(RESET_SOURCE + resource, { headers: { Accept: accept },
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal });
    const value = response.headers.get('Retry-After');
    if (response.status === 429 || (response.status === 503 && value)) {
      const now = this.now();
      const retry = /^\d+$/.test(value || '') ? now + Number(value) * 1000 : Date.parse(value);
      this.retryAfter = Math.max(this.retryAfter, now + pollInterval, Number.isFinite(retry) ? retry : 0);
    }
    if (!response.ok) throw new Error(`重置公告请求失败 (${response.status})`);
    return response;
  }

  // 串行保存提醒开关与去重状态，既有配置在升级时保持可读。
  save() {
    const text = JSON.stringify({ remindersSince: this.remindersSince, seen: [...this.seen] });
    this.writeQueue = this.writeQueue.catch(() => {}).then(async () => {
      await fs.writeFile(this.file + '.tmp', text, { mode: 0o600 });
      await fs.rename(this.file + '.tmp', this.file);
    });
    return this.writeQueue;
  }

  // 应用退出时取消网络请求并等待提醒偏好写入。
  async stop() {
    this.lifetime.abort();
    clearTimeout(this.timer);
    await this.pending;
    await this.writeQueue.catch(() => {});
  }
}
