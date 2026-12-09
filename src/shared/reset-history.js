export const RESET_SOURCE = 'https://codex-resets.com';

// 原帖编号与站点为社区观察分配的编号都按字符串保存。
export function isResetRecordId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

// 只打开来源记录给出的 X 帖子，社区观察的记录编号有时与所链接的帖子不同。
export function resetPostUrl(input) {
  if (typeof input !== 'string') return null;
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port
      && ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname)
      && /^\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/\d{1,22}\/?$/i.test(url.pathname))
      return `https://x.com${url.pathname.replace(/\/$/, '')}`;
  } catch {
    // 没有有效原帖的记录仍可展示，但不会提供 X 跳转。
  }
  return null;
}
