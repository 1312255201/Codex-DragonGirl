import chinese from '../../locales/zh-CN.json' with { type: 'json' };
export { chinese as defaultCatalog };

export const DEFAULT_LOCALE = 'zh-CN';
// 这个值只用于保存偏好，窗口始终收到实际的语言标签。
export const SYSTEM_LOCALE = 'system';
export const DEFAULT_BUBBLE_TEMPLATE = chinese.messages['bubble.default-template'];
export let locale = DEFAULT_LOCALE;
let catalog = chinese;

// 每个窗口使用自己的目录，缺失词条回落到简体中文。
export function useLanguage(language) {
  locale = language?.locale || DEFAULT_LOCALE;
  catalog = language?.catalog || chinese;
}

// 命名占位符支持不同语序，参数始终作为文本交给界面。
export function t(key, values) {
  const message = Object.hasOwn(catalog.messages, key) ? catalog.messages[key]
    : Object.hasOwn(chinese.messages, key) ? chinese.messages[key] : key;
  if (!values) return message;
  return message.replace(/\{(\w+)\}/g, (placeholder, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder);
}

// 旧记录和重试逻辑沿用原有的诊断值，在展示时按当前界面语言翻译。
export function defaultText(key) {
  return chinese.messages[key];
}

let diagnosticKeys;
// 只识别程序自身的诊断文案，系统返回的信息、用户内容均按原文保留。
export function diagnosticText(text) {
  if (!text || locale === DEFAULT_LOCALE) return text;
  diagnosticKeys ??= new Map(Object.entries(chinese.messages)
    .filter(([key]) => key.startsWith('diagnostic.')).map(([key, value]) => [value, key]));
  const key = diagnosticKeys.get(text);
  return key ? t(key) : text;
}

// 历史版本的译文与界面词条一起随安装包分发。
export function releaseTranslation(version) {
  const notes = catalog.releases?.[version];
  return Array.isArray(notes) && notes.length && notes.every((line) => typeof line === 'string' && line.trim())
    ? notes : chinese.releases[version];
}

// 素材和测试保留稳定编号，展示名称在读取时使用当前语言。
export function localizedFields(definition, ...fields) {
  for (const field of fields.length ? fields : Object.keys(definition)) {
    const key = definition[field];
    Object.defineProperty(definition, field, { enumerable: true, configurable: false, get: () => t(key) });
  }
  return definition;
}

// 台词缺少翻译时保留该角色原有语气和轮换数量。
export function localizedDialogue(character, kind) {
  const fallback = chinese.dialogues[character]?.[kind];
  const translated = catalog.dialogues?.[character]?.[kind];
  return Array.isArray(translated) && translated.length === fallback?.length
    && translated.every((line) => typeof line === 'string') ? translated : fallback;
}
