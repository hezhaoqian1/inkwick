import { ELEMENT_META } from '../data';
import { ELEMENTS } from '../sim/contracts';
import { injectMetaUiStyles } from './metaStyles';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  GRAPHICS_QUALITY_OPTIONS,
  KEYBIND_CHEATSHEET,
  sanitizeAccessibilitySettings,
  type AccessibilitySettings,
  type GraphicsQuality,
} from './metaUiViewModel';
import { createEl, createIconSpan, renderElementSvg } from './styles';

export interface SettingsModalCallbacks {
  readonly onChange?: (settings: AccessibilitySettings) => void;
  readonly onClose?: () => void;
}

/**
 * 音效、无障碍与操作速查设置浮窗（紧扣 ART_UI_DIRECTION.md §4 无障碍条款，纯 DOM API 安全构建）：
 * - 主音量、音效音量、五声音阶背景乐开关
 * - 震屏强度滑条（0%–100%）、战斗伤害数字显示开关
 * - 键鼠快捷键速查表 + 四元素无障碍图形符号图例（火苗/雪花/闪电/弯月）
 */
export class SettingsModalUI {
  private backdropEl: HTMLDivElement | null = null;
  private controlsColEl: HTMLDivElement | null = null;
  private settings: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  private isOpenState = false;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private readonly callbacks: SettingsModalCallbacks;

  constructor(
    initialSettings: Readonly<Partial<AccessibilitySettings>> = {},
    callbacks: SettingsModalCallbacks = {},
  ) {
    this.settings = sanitizeAccessibilitySettings(initialSettings);
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectMetaUiStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', 'iw-meta-backdrop');
    backdrop.style.display = this.isOpenState ? 'flex' : 'none';
    backdrop.style.zIndex = '75';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.close();
      }
    });

    const shell = createEl(doc, 'div', 'iw-panel iw-settings-shell');

    const header = createEl(doc, 'div', 'iw-meta-header');
    const titleWrap = createEl(doc, 'div');
    titleWrap.append(
      createEl(doc, 'div', 'iw-meta-title', '游戏设置'),
      createEl(doc, 'div', 'iw-meta-subtitle', '随时调整音量、画质与「减少屏幕震动」防晕动开关'),
    );
    const closeBtn = createEl(doc, 'button', 'iw-btn-ghost', '关闭 [Esc]');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());
    header.append(titleWrap, closeBtn);

    const grid = createEl(doc, 'div', 'iw-settings-grid');

    // 左栏：音效与无障碍调节
    const controlsCol = createEl(doc, 'div', 'iw-settings-col');

    // 右栏：键鼠速查表 + 四元素图形符号图例
    const helpCol = createEl(doc, 'div', 'iw-settings-col');
    helpCol.appendChild(createEl(doc, 'h3', 'iw-sb-h3', '键鼠操作速查'));

    const kbList = createEl(doc, 'div', 'iw-keybind-list');
    for (const item of KEYBIND_CHEATSHEET) {
      const row = createEl(doc, 'div', 'iw-keybind-row');
      const descWrap = createEl(doc, 'div');
      const actionLine = createEl(doc, 'div', undefined, item.action);
      actionLine.style.fontWeight = '700';
      const detailLine = createEl(doc, 'div', 'iw-setting-hint', item.detail);
      descWrap.append(actionLine, detailLine);
      row.append(descWrap, createEl(doc, 'span', 'iw-kbd', item.keys));
      kbList.appendChild(row);
    }
    helpCol.appendChild(kbList);

    helpCol.appendChild(createEl(doc, 'h3', 'iw-sb-h3', '无障碍元素图形符号'));
    const legend = createEl(doc, 'div', 'iw-element-legend');
    for (const el of ELEMENTS) {
      const meta = ELEMENT_META[el];
      const pill = createEl(doc, 'div', 'iw-legend-pill');
      pill.append(
        createIconSpan(doc, renderElementSvg(el, 18)),
        createEl(doc, 'span', undefined, `${meta.name} · ${meta.symbolLabel}（${meta.spellName}）`),
      );
      legend.appendChild(pill);
    }
    helpCol.appendChild(legend);

    grid.append(controlsCol, helpCol);
    shell.append(header, grid);
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.controlsColEl = controlsCol;
    this.renderControls();

    const win = doc.defaultView;
    if (win) {
      this.keydownHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this.isOpenState) {
          e.preventDefault();
          this.close();
        }
      };
      win.addEventListener('keydown', this.keydownHandler);
    }
  }

  open(): void {
    this.isOpenState = true;
    if (this.backdropEl) {
      this.backdropEl.style.display = 'flex';
    }
    this.renderControls();
  }

  close(): void {
    if (!this.isOpenState) return;
    this.isOpenState = false;
    if (this.backdropEl) {
      this.backdropEl.style.display = 'none';
    }
    this.callbacks.onClose?.();
  }

  toggle(): void {
    if (this.isOpenState) {
      this.close();
    } else {
      this.open();
    }
  }

  isOpen(): boolean {
    return this.isOpenState;
  }

  getSettings(): AccessibilitySettings {
    return this.settings;
  }

  setSettings(next: Readonly<Partial<AccessibilitySettings>>): void {
    this.settings = sanitizeAccessibilitySettings({ ...this.settings, ...next });
    this.renderControls();
  }

  private emitChange(patch: Readonly<Partial<AccessibilitySettings>>): void {
    this.settings = sanitizeAccessibilitySettings({ ...this.settings, ...patch });
    this.callbacks.onChange?.(this.settings);
  }

  private renderControls(): void {
    if (!this.controlsColEl) return;
    const doc = this.controlsColEl.ownerDocument;
    this.controlsColEl.replaceChildren();

    this.controlsColEl.appendChild(createEl(doc, 'h3', 'iw-sb-h3', '音量、画质与防晕动调节'));

    const makeSliderRow = (
      label: string,
      value: number,
      hint: string,
      onInput: (normalized: number) => void,
      options?: { readonly settingKey?: string; readonly overridden?: boolean },
    ): {
      readonly row: HTMLDivElement;
      readonly hintEl: HTMLDivElement;
      readonly inputEl: HTMLInputElement;
    } => {
      const row = createEl(
        doc,
        'div',
        `iw-setting-row${options?.overridden ? ' is-overridden' : ''}`,
      );
      if (options?.settingKey) {
        row.dataset.setting = options.settingKey;
      }
      const top = createEl(doc, 'div', 'iw-setting-top');
      const valSpan = createEl(doc, 'span', undefined, `${Math.round(value * 100)}%`);
      top.append(createEl(doc, 'span', undefined, label), valSpan);

      const input = createEl(doc, 'input', 'iw-setting-range');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '5';
      input.value = String(Math.round(value * 100));
      input.addEventListener('input', () => {
        const pct = Math.max(0, Math.min(100, Number(input.value) || 0));
        valSpan.textContent = `${pct}%`;
        onInput(pct / 100);
      });

      const hintEl = createEl(doc, 'div', 'iw-setting-hint', hint);
      row.append(top, input, hintEl);
      return { row, hintEl, inputEl: input };
    };

    const makeToggleRow = (
      label: string,
      enabled: boolean,
      hint: string,
      onToggle: (nextVal: boolean, hintEl: HTMLDivElement) => void,
      settingKey?: string,
    ): HTMLDivElement => {
      const row = createEl(doc, 'div', 'iw-setting-row');
      if (settingKey) {
        row.dataset.setting = settingKey;
      }
      const top = createEl(doc, 'div', 'iw-setting-top');
      const toggleBtn = createEl(
        doc,
        'button',
        `iw-btn-ghost${enabled ? ' is-active' : ''}`,
        enabled ? '已开启' : '已关闭',
      );
      toggleBtn.type = 'button';
      if (settingKey) {
        toggleBtn.dataset.setting = settingKey;
      }
      const hintEl = createEl(doc, 'div', 'iw-setting-hint', hint);
      toggleBtn.addEventListener('click', () => {
        const nextVal = !toggleBtn.classList.contains('is-active');
        toggleBtn.classList.toggle('is-active', nextVal);
        toggleBtn.textContent = nextVal ? '已开启' : '已关闭';
        onToggle(nextVal, hintEl);
      });
      top.append(createEl(doc, 'span', undefined, label), toggleBtn);
      row.append(top, hintEl);
      return row;
    };

    const makeQualityRow = (
      current: GraphicsQuality,
      onSelect: (nextQuality: GraphicsQuality) => void,
    ): HTMLDivElement => {
      const row = createEl(doc, 'div', 'iw-setting-row');
      row.dataset.setting = 'graphicsQuality';
      const top = createEl(doc, 'div', 'iw-setting-top');
      const segGroup = createEl(doc, 'div', 'iw-quality-segmented');
      const activeMeta =
        GRAPHICS_QUALITY_OPTIONS.find((opt) => opt.value === current) ??
        GRAPHICS_QUALITY_OPTIONS[0]!;
      const hintEl = createEl(doc, 'div', 'iw-setting-hint', activeMeta.description);

      const segButtons: HTMLButtonElement[] = [];
      for (const opt of GRAPHICS_QUALITY_OPTIONS) {
        const btn = createEl(
          doc,
          'button',
          `iw-quality-seg-btn${opt.value === current ? ' is-active' : ''}`,
          opt.label,
        );
        btn.type = 'button';
        btn.dataset.quality = opt.value;
        btn.addEventListener('click', () => {
          for (const other of segButtons) {
            other.classList.toggle('is-active', other.dataset.quality === opt.value);
          }
          hintEl.textContent = opt.description;
          onSelect(opt.value);
        });
        segButtons.push(btn);
        segGroup.appendChild(btn);
      }

      top.append(createEl(doc, 'span', undefined, '画质'), segGroup);
      row.append(top, hintEl);
      return row;
    };

    const reduceMotionHintText = (enabled: boolean): string =>
      enabled
        ? '已生效：同步关闭顿帧、强震动、镜头回弹与血条抖动，晕动症友好'
        : '开启后同步关闭顿帧、强震动、镜头回弹与 Boss 血条抖动，晕动症友好';
    const shakeHintText = (reduced: boolean): string =>
      reduced
        ? '已被「减少屏幕震动」全面关闭（关闭该开关后恢复此处强度）'
        : '0% 为完全关闭镜头震动（细调轻重程度）';

    const shakeRowRef = makeSliderRow(
      '震屏强度',
      this.settings.screenShakeScale,
      shakeHintText(this.settings.reduceScreenMotion),
      (v) => this.emitChange({ screenShakeScale: v }),
      { settingKey: 'screenShakeScale', overridden: this.settings.reduceScreenMotion },
    );

    this.controlsColEl.append(
      makeSliderRow(
        '主音量',
        this.settings.masterVolume,
        '全局控制所有 Web Audio 合成音频',
        (v) => this.emitChange({ masterVolume: v }),
        { settingKey: 'masterVolume' },
      ).row,
      makeSliderRow(
        '音效音量',
        this.settings.sfxVolume,
        '控制拨弦、铜铃、纸张翻动与计分音高上扬',
        (v) => this.emitChange({ sfxVolume: v }),
        { settingKey: 'sfxVolume' },
      ).row,
      makeToggleRow(
        '五声音阶背景乐',
        this.settings.bgmEnabled,
        '程序化循环古筝与木鱼夜市氛围旋律',
        (v) => this.emitChange({ bgmEnabled: v }),
        'bgmEnabled',
      ),
      makeQualityRow(this.settings.graphicsQuality, (q) =>
        this.emitChange({ graphicsQuality: q }),
      ),
      makeToggleRow(
        '减少屏幕震动',
        this.settings.reduceScreenMotion,
        reduceMotionHintText(this.settings.reduceScreenMotion),
        (v, hintEl) => {
          hintEl.textContent = reduceMotionHintText(v);
          shakeRowRef.row.classList.toggle('is-overridden', v);
          shakeRowRef.hintEl.textContent = shakeHintText(v);
          this.emitChange({ reduceScreenMotion: v });
        },
        'reduceScreenMotion',
      ),
      shakeRowRef.row,
      makeToggleRow(
        '战斗伤害数字',
        this.settings.showDamageNumbers,
        '关闭后大波次清屏画面更纯净清爽',
        (v) => this.emitChange({ showDamageNumbers: v }),
        'showDamageNumbers',
      ),
    );

    const resetBtn = createEl(doc, 'button', 'iw-btn-ghost', '恢复默认设置');
    resetBtn.type = 'button';
    resetBtn.style.alignSelf = 'flex-start';
    resetBtn.addEventListener('click', () => {
      this.emitChange({ ...DEFAULT_ACCESSIBILITY_SETTINGS });
      this.renderControls();
    });
    this.controlsColEl.appendChild(resetBtn);
  }

  destroy(): void {
    if (this.keydownHandler && this.backdropEl?.ownerDocument.defaultView) {
      this.backdropEl.ownerDocument.defaultView.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.controlsColEl = null;
    this.isOpenState = false;
  }
}
