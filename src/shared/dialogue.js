import { localizedDialogue, t } from './i18n.js';

// 保留祷文的完整空格和标点，由气泡按当前宽度换行。
export function prayerText() {
  return t('dialogue.prayer');
}

// 各角色按事件独立轮换，各语言共用同一进度。
export function dialogueLine(kind, index = 0, characterId = 'dragon') {
  const lines = localizedDialogue(characterId, kind) ?? localizedDialogue(characterId, 'chat')
    ?? localizedDialogue('dragon', kind) ?? localizedDialogue('dragon', 'chat');
  return lines[Math.abs(index) % lines.length];
}
