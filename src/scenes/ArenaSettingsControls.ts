import type { GraphicsQuality } from '../render';
import type { StorageLike } from '../sim/meta';

export const RENDER_PREFS_STORAGE_KEY = 'inkwick_render_prefs_v1';

export interface ArenaRenderPrefs {
  readonly graphicsQuality: GraphicsQuality;
  readonly reduceScreenMotion: boolean;
}

export const DEFAULT_ARENA_RENDER_PREFS: Readonly<ArenaRenderPrefs> = {
  graphicsQuality: 'high',
  reduceScreenMotion: false,
};

export function sanitizeArenaRenderPrefs(
  raw: Readonly<Partial<ArenaRenderPrefs>> | null | undefined,
): ArenaRenderPrefs {
  const qRaw =
    typeof raw?.graphicsQuality === 'string'
      ? raw.graphicsQuality.trim().toLowerCase()
      : '';
  const graphicsQuality: GraphicsQuality =
    qRaw === 'low' || qRaw === 'medium' || qRaw === 'high' ? qRaw : 'high';
  const reduceScreenMotion = Boolean(raw?.reduceScreenMotion);
  return { graphicsQuality, reduceScreenMotion };
}

export function loadArenaRenderPrefs(storage: StorageLike | null): ArenaRenderPrefs {
  if (!storage) return { ...DEFAULT_ARENA_RENDER_PREFS };
  try {
    const raw = storage.getItem(RENDER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ARENA_RENDER_PREFS };
    const parsed = JSON.parse(raw) as Partial<ArenaRenderPrefs> | null;
    return sanitizeArenaRenderPrefs(parsed);
  } catch {
    return { ...DEFAULT_ARENA_RENDER_PREFS };
  }
}

export function saveArenaRenderPrefs(
  storage: StorageLike | null,
  prefs: Readonly<ArenaRenderPrefs>,
): void {
  if (!storage) return;
  try {
    const clean = sanitizeArenaRenderPrefs(prefs);
    storage.setItem(RENDER_PREFS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota/privacy failures cleanly
  }
}

const QUALITY_OPTIONS: ReadonlyArray<{ readonly id: GraphicsQuality; readonly label: string }> = [
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
];

export interface ArenaSettingsExtensionCallbacks {
  readonly getPrefs: () => ArenaRenderPrefs;
  readonly onChange: (patch: Readonly<Partial<ArenaRenderPrefs>>) => void;
  readonly onReset: () => void;
}

/**
 * Checks whether Cards Team's SettingsModalUI already renders native controls for
 * graphicsQuality or reduceScreenMotion so this Arena-owned bridge auto-yields with
 * zero duplicate rows once dev-cards lands native UI controls.
 */
function hasNativeControl(controlsCol: Element, keyword: string): boolean {
  const rows = controlsCol.querySelectorAll('.iw-setting-row');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.getAttribute('data-iw-arena-settings') === '1') continue;
    if ((row.textContent ?? '').includes(keyword)) {
      return true;
    }
  }
  return false;
}

/**
 * Strictly Arena-owned bridge (src/scenes/) that augments the open Settings modal with
 * 「画质 (高/中/低)」 and 「减少屏幕震动」 controls whenever the modal does not yet
 * render them natively. Pure DOM API (zero innerHTML), auto-yields seamlessly.
 */
export function syncArenaSettingsModalControls(
  uiRoot: HTMLElement | null,
  callbacks: ArenaSettingsExtensionCallbacks,
): void {
  if (!uiRoot) return;
  const controlsCol = uiRoot.querySelector('.iw-settings-shell .iw-settings-col');
  if (!controlsCol) return;
  const doc = controlsCol.ownerDocument;

  // Remove stale injected nodes before re-syncing cleanly
  const existing = controlsCol.querySelectorAll('[data-iw-arena-settings="1"]');
  for (let i = 0; i < existing.length; i++) {
    existing[i].remove();
  }

  const needQuality = !hasNativeControl(controlsCol, '画质');
  const needReduceMotion = !hasNativeControl(controlsCol, '减少屏幕震动');
  if (!needQuality && !needReduceMotion) {
    return;
  }

  // Keep the entire Settings modal 100% scroll-free on 1280×720 viewports even with the 2 extra rows
  const shellEl = uiRoot.querySelector('.iw-settings-shell') as HTMLElement | null;
  if (shellEl) {
    shellEl.style.maxHeight = '684px';
    shellEl.style.padding = '14px 20px';
    shellEl.style.gap = '10px';
  }
  const cols = uiRoot.querySelectorAll('.iw-settings-shell .iw-settings-col');
  for (let i = 0; i < cols.length; i++) {
    (cols[i] as HTMLElement).style.gap = '6px';
  }
  const existingRows = controlsCol.querySelectorAll('.iw-setting-row');
  for (let i = 0; i < existingRows.length; i++) {
    const r = existingRows[i] as HTMLElement;
    r.style.padding = '6px 10px';
    r.style.gap = '3px';
  }

  const prefs = sanitizeArenaRenderPrefs(callbacks.getPrefs());

  // Locate Reset button at bottom of controls column so we insert right above it
  let resetBtn: HTMLButtonElement | null = null;
  const buttons = controlsCol.querySelectorAll('button');
  for (let i = buttons.length - 1; i >= 0; i--) {
    const btn = buttons[i];
    if ((btn.textContent ?? '').includes('恢复默认设置')) {
      resetBtn = btn;
      break;
    }
  }

  if (resetBtn && resetBtn.getAttribute('data-iw-arena-reset-hooked') !== '1') {
    resetBtn.setAttribute('data-iw-arena-reset-hooked', '1');
    resetBtn.addEventListener('click', () => {
      callbacks.onReset();
      queueMicrotask(() => {
        syncArenaSettingsModalControls(uiRoot, callbacks);
      });
    });
  }

  const insertBeforeNode = resetBtn ?? null;

  if (needQuality) {
    const row = doc.createElement('div');
    row.className = 'iw-setting-row';
    row.setAttribute('data-iw-arena-settings', '1');
    row.setAttribute('data-iw-setting', 'graphicsQuality');
    row.style.padding = '6px 10px';
    row.style.gap = '3px';

    const top = doc.createElement('div');
    top.className = 'iw-setting-top';

    const label = doc.createElement('span');
    label.textContent = '画质';

    const btnGroup = doc.createElement('div');
    btnGroup.style.display = 'flex';
    btnGroup.style.gap = '6px';

    const qualityBtns: HTMLButtonElement[] = [];
    for (let i = 0; i < QUALITY_OPTIONS.length; i++) {
      const opt = QUALITY_OPTIONS[i];
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `iw-btn-ghost${prefs.graphicsQuality === opt.id ? ' is-active' : ''}`;
      btn.textContent = opt.label;
      btn.setAttribute('data-iw-quality', opt.id);
      btn.style.minWidth = '40px';
      btn.style.padding = '2px 10px';
      btn.addEventListener('click', () => {
        for (let j = 0; j < qualityBtns.length; j++) {
          const b = qualityBtns[j];
          b.classList.toggle('is-active', b === btn);
        }
        callbacks.onChange({ graphicsQuality: opt.id });
      });
      qualityBtns.push(btn);
      btnGroup.appendChild(btn);
    }

    top.append(label, btnGroup);

    const hint = doc.createElement('div');
    hint.className = 'iw-setting-hint';
    hint.textContent = '中/低画质减少墨渍、残影与普通飘字，低配满屏更稳';

    row.append(top, hint);
    controlsCol.insertBefore(row, insertBeforeNode);
  }

  if (needReduceMotion) {
    const row = doc.createElement('div');
    row.className = 'iw-setting-row';
    row.setAttribute('data-iw-arena-settings', '1');
    row.setAttribute('data-iw-setting', 'reduceScreenMotion');
    row.style.padding = '6px 10px';
    row.style.gap = '3px';

    const top = doc.createElement('div');
    top.className = 'iw-setting-top';

    const label = doc.createElement('span');
    label.textContent = '减少屏幕震动';

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `iw-btn-ghost${prefs.reduceScreenMotion ? ' is-active' : ''}`;
    toggleBtn.textContent = prefs.reduceScreenMotion ? '已开启' : '已关闭';
    toggleBtn.setAttribute('data-iw-reduce-motion-toggle', '1');
    toggleBtn.addEventListener('click', () => {
      const nextVal = !toggleBtn.classList.contains('is-active');
      toggleBtn.classList.toggle('is-active', nextVal);
      toggleBtn.textContent = nextVal ? '已开启' : '已关闭';
      callbacks.onChange({ reduceScreenMotion: nextVal });
    });

    top.append(label, toggleBtn);

    const hint = doc.createElement('div');
    hint.className = 'iw-setting-hint';
    hint.textContent = '同步关闭顿帧、震屏、回弹与 Boss 血条抖动（防晕动）';

    row.append(top, hint);
    controlsCol.insertBefore(row, insertBeforeNode);
  }
}

/**
 * Compact bottom-left combat Settings button (`设置 [Esc]`) so mouse-only players can open
 * the Settings menu in one click without overlapping any corner HUD or bottom-center hand dock.
 */
export class CombatSettingsTriggerUI {
  private btnEl: HTMLButtonElement | null = null;
  private visible = true;
  private readonly onOpen: () => void;

  constructor(onOpen: () => void) {
    this.onOpen = onOpen;
  }

  mount(uiRoot: HTMLElement): void {
    this.destroy();
    const doc = uiRoot.ownerDocument;
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'iw-btn-ghost';
    btn.setAttribute('data-iw-combat-settings-btn', '1');
    btn.textContent = '设置 [Esc]';
    btn.style.position = 'absolute';
    btn.style.left = '16px';
    btn.style.bottom = '14px';
    btn.style.zIndex = '42';
    btn.style.pointerEvents = 'auto';
    btn.style.padding = '5px 12px';
    btn.style.fontSize = '12px';
    btn.style.fontWeight = '700';
    btn.style.background = 'rgba(243, 236, 221, 0.92)';
    btn.style.color = '#1A1714';
    btn.style.border = '1.5px solid #1A1714';
    btn.style.borderRadius = '6px';
    btn.style.boxShadow = '0 2px 8px rgba(21, 18, 14, 0.16)';
    btn.style.cursor = 'pointer';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onOpen();
    });
    uiRoot.appendChild(btn);
    this.btnEl = btn;
    this.setVisible(this.visible);
  }

  setVisible(nextVisible: boolean): void {
    this.visible = nextVisible;
    if (this.btnEl) {
      this.btnEl.style.display = nextVisible ? 'inline-flex' : 'none';
    }
  }

  destroy(): void {
    this.btnEl?.remove();
    this.btnEl = null;
  }
}
