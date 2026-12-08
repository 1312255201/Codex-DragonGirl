import { locale, releaseTranslation, t } from '../shared/i18n.js';
import { renderReleaseNotes } from './release-notes.js';
// 从管理窗口取出更新控件，页面中的每个 ID 只对应一个元素。
const $ = (id) => document.getElementById(id);

// 每个状态都明确下一步，便携用户在点击安装前能看到迁移说明。
function presentation({ status, installed, release, error }) {
  const format = release.asset?.format;
  switch (status) {
    case 'checking': return [t('app-updates.checking-for-updates'), t('app-updates.connecting-to-github-releases'), t('app-updates.checking')];
    case 'available':
      if (release.manual) return [t('ui.new-version-available'), t('app-updates.download-the-linux-package-matching-your-installation'), t('app-updates.open-release-page'), 'update-release'];
      if (!format) return [t('ui.new-version-available'), t('app-updates.the-installer-for-this-system-is-unavailable'), t('app-updates.check-again'), 'update-check'];
      return [t('ui.new-version-available'), '', error ? t('app-updates.download-again') : format === 'setup' && !installed ? t('app-updates.download-installer') : t('app-updates.download-update'), 'update-download'];
    case 'downloading': return [t('app-updates.downloading-update'), '', t('app-updates.downloading')];
    case 'opening': return [t('app-updates.preparing-to-install'), '', t('app-updates.please-wait')];
    case 'ready':
      return [t('app-updates.update-is-ready'), '', format === 'setup' ? (installed ? t('app-updates.restart-and-update') : t('app-updates.install-and-restart'))
        : format === 'dmg' ? t('app-updates.open-installer') : t('app-updates.open-archive'), 'update-apply'];
    case 'opened':
      if (format === 'setup') return [t('app-updates.restarting-to-update'), '', t('app-updates.restarting')];
      return [format === 'dmg' ? t('app-updates.installer-opened') : t('app-updates.archive-opened'), '', t('app-updates.open-again'), 'update-apply'];
  }
}

// 订阅一次主进程，与五个管理页面共享同一枚按钮以及可用键盘操作的更新窗口。
export function bindAppUpdates(bridge, call) {
  const dialog = $('app-update-dialog'), button = $('app-update-button'), primary = $('update-primary');
  const badge = $('app-update-badge'), progress = $('update-progress');
  let state, renderedNotes, renderedDate, renderedLocale, renderedVersion;

  // 弹窗内只改进度条和按钮读数，关闭后由侧栏单独显示进度。
  function renderProgress(percent) {
    if (!dialog.open) return;
    progress.value = percent;
    primary.textContent = t('app-updates.downloading-2', { 0: percent });
  }

  // 仅在打开弹窗或切换阶段时更新正文，下载过程中保留说明节点、滚动位置和焦点。
  function renderDialog() {
    if (!dialog.open || !state?.release) return;
    const { status, current, release, error } = state;
    const [title, message, action, command] = presentation(state);
    $('update-heading').textContent = title;
    $('update-current').textContent = t('app-updates.current-v', { 0: current });
    $('update-next').textContent = `v${release.version}`;
    if (renderedNotes !== release.notes || renderedLocale !== locale || renderedVersion !== release.version) {
      const [, ...changes] = releaseTranslation(release.version) || [];
      const notes = changes.length ? changes.map((change) => `- ${change}`).join('\n') : release.notes;
      renderReleaseNotes($('update-notes'), notes, t('app-updates.see-the-github-release-page-for-details'));
      $('update-notes').scrollTop = 0;
      renderedNotes = release.notes;
      renderedVersion = release.version;
    }
    if (renderedDate !== release.published || renderedLocale !== locale) {
      const date = new Date(release.published);
      $('update-date').textContent = Number.isNaN(date.getTime()) ? ''
        : date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
      renderedDate = release.published;
    }
    renderedLocale = locale;
    progress.hidden = status !== 'downloading';
    $('update-message').textContent = error || message;
    $('update-message').hidden = !error && !message;
    $('update-message').dataset.error = String(Boolean(error));
    if (status === 'downloading') renderProgress(state.percent);
    else primary.textContent = action;
    primary.disabled = !command;
    primary.dataset.command = command || '';
  }

  // 快照描述阶段，数字只描述进度。初次查询也走同一推送通道，命令结果不再重复绘制。
  bridge.onAppUpdate((next) => {
    if (typeof next === 'number') {
      if (state?.status === 'downloading') {
        state.percent = next;
        badge.textContent = `${next}%`;
        renderProgress(next);
      }
      return;
    }
    state = next;
    renderUpdate();
  });

  // 语言切换更新侧栏提示，已有的下载和弹窗进度继续使用同一份状态。
  function renderUpdate() {
    if (!state) return;
    const { status, release } = state;
    // 只有主进程确认更高的正式版本才显示入口。版本已追平或发布撤回时，同时收起旧弹窗。
    button.hidden = !release;
    if (!release) {
      badge.textContent = '';
      if (dialog.open) dialog.close();
      return;
    }
    button.title = t('app-updates.view-the-v-update', { 0: release.version });
    button.setAttribute('aria-label', button.title);
    badge.textContent = status === 'downloading' ? `${state.percent}%` : status === 'ready' ? t('app-updates.ready') : t('app-updates.update-available');
    renderDialog();
  }
  // 命令错误由管理页的公共提示展示，后台状态由主进程单独推送。
  const execute = (command) => { void call(command).catch(() => {}); };
  execute('update-status');
  button.addEventListener('click', () => {
    if (!state?.release) return;
    if (!dialog.open) dialog.showModal();
    renderDialog();
  });
  $('update-close').addEventListener('click', () => dialog.close());
  $('update-release').addEventListener('click', () => execute('update-release'));
  primary.addEventListener('click', () => {
    if (primary.dataset.command) execute(primary.dataset.command);
  });
  return renderUpdate;
}
