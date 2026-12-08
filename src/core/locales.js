import { readFileSync, readdirSync } from 'node:fs';
import { defaultCatalog, DEFAULT_LOCALE, useLanguage } from '../shared/i18n.js';

const directory = new URL('../../locales/', import.meta.url);
const catalogs = new Map([[DEFAULT_LOCALE, defaultCatalog]]);

// 接受标准语言标签，旧式下划线写法导入时会自动规范化。
function canonicalLocale(value) {
  if (typeof value !== 'string') return '';
  try { return Intl.getCanonicalLocales(value.replaceAll('_', '-'))[0] || ''; }
  catch { return ''; }
}

// 只从安装目录读取标准文件名，后台统计和启动助手无需解析其他语言。
function catalogFor(locale) {
  if (!catalogs.has(locale)) {
    let catalog = null;
    try {
      const data = JSON.parse(readFileSync(new URL(locale + '.json', directory), 'utf8'));
      if (typeof data?.name === 'string' && data.name.trim() && data.messages
        && typeof data.messages === 'object' && !Array.isArray(data.messages)
        && Object.values(data.messages).every((value) => typeof value === 'string')) catalog = data;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('语言文件无法读取：', locale, error.message);
    }
    if (catalog) catalogs.set(locale, catalog);
    return catalog;
  }
  return catalogs.get(locale);
}

// 已移除或不认识的语言都回到默认语言，避免旧设置让窗口无法打开。
export function normalizeLocale(value) {
  if (catalogs.has(value)) return value;
  const locale = canonicalLocale(value);
  return locale && catalogFor(locale) ? locale : DEFAULT_LOCALE;
}

let options;
// 打开设置所用的语言列表只生成一次，文件名必须与标准语言标签一致。
export function languageOptions() {
  options ??= readdirSync(directory).flatMap((file) => {
    const locale = file.slice(0, -5);
    if (!file.endsWith('.json') || !locale || canonicalLocale(locale) !== locale) return [];
    const catalog = catalogFor(locale);
    return catalog ? [{ locale, name: catalog.name }] : [];
  });
  return options;
}

// 主进程与沙盒窗口通过相同的数据结构应用已保存的语言。
export function languageFor(value) {
  const locale = normalizeLocale(value);
  return { locale, catalog: catalogs.get(locale) };
}

// 主进程菜单、通知和对话框共享当前界面语言。
export function applyLanguage(value) {
  const language = languageFor(value);
  useLanguage(language);
  return language;
}
