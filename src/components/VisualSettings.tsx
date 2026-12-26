import { DEFAULT_SETTINGS } from '../lib/storage'
import { useJunqi } from '../store/gameStore'
import { UI_SCALE_MAX, UI_SCALE_MIN } from '../theme/applyVisualSettings'
import { getPieceSkinOptions, getTheme, THEMES } from '../theme/themes'
import type {
  PieceFontSize,
  PieceSkinId,
  ThemeId,
  VolumeSettings,
} from '../game/types'

const FONT_SIZE_OPTIONS: Array<{ value: PieceFontSize; label: string }> = [
  { value: 'small', label: '小号' },
  { value: 'medium', label: '中号' },
  { value: 'large', label: '大号' },
]

const VOLUME_ROWS: Array<{ key: keyof VolumeSettings; label: string; hint?: string }> = [
  { key: 'move', label: '走子音量' },
  { key: 'battle', label: '战斗音量' },
  { key: 'countdown', label: '倒计时音量' },
  { key: 'music', label: '音乐音量', hint: '暂无背景音乐，后续生效' },
]

// 只重置视觉与反馈相关字段，保留对战模式、明暗模式、AI 难度、视角与玩家资料
const VISUAL_RESET_PATCH = {
  theme: 'classic' as ThemeId,
  pieceSkin: 'theme' as PieceSkinId,
  materialTexture: true,
  avatarAnimate: true,
  showMovedMarker: false,
  uiScale: 1,
  pieceFontSize: 'medium' as PieceFontSize,
  highContrast: false,
  volumes: { ...DEFAULT_SETTINGS.volumes },
  wordMode: 'two' as const,
  sound: true,
  animationLevel: 'full' as const,
  battleFxLevel: 'full' as const,
  lowPerformanceMode: false,
  battleResultCard: true,
  battleRuleHints: false,
  colorBlindAssist: false,
}

export function VisualSettings() {
  const settings = useJunqi((state) => state.settings)
  const setSettings = useJunqi((state) => state.setSettings)
  const showToast = useJunqi((state) => state.showToast)
  const activeTheme = getTheme(settings.theme)
  const skinOptions = getPieceSkinOptions(activeTheme.id)

  const updateVolume = (key: keyof VolumeSettings, value: number) => {
    setSettings({ volumes: { ...settings.volumes, [key]: value } })
  }

  return (
    <div className="visual-settings">
      <section className="settings-section">
        <h3>整体主题</h3>
        <div className="theme-grid">
          {THEMES.filter((theme) => theme.available).map((theme) => {
            const active = activeTheme.id === theme.id
            return (
              <button
                key={theme.id}
                type="button"
                className={`theme-card${active ? ' active' : ''}`}
                data-theme-id={theme.id}
                aria-pressed={active}
                onClick={() => setSettings({ theme: theme.id })}
              >
                <div className="theme-card-head">
                  <b>{theme.name}</b>
                  <span className="theme-card-badge">{active ? '使用中' : '选择'}</span>
                </div>
                <p>{theme.description}</p>
                <div className="theme-palette" aria-hidden="true">
                  {theme.palette.map((color) => (
                    <span key={color} style={{ background: color }} />
                  ))}
                </div>
              </button>
            )
          })}
        </div>
        <p className="import-note">
          两套主题切换均即时生效，不会重开或中断当前对局；所选主题会随设置保存，刷新后保留。
        </p>
      </section>

      <section className="settings-section">
        <h3>棋子外观</h3>
        <div className="settings-field">
          <span>棋子皮肤</span>
          <div className="segmented">
            {skinOptions.map((skin) => (
              <button
                key={skin.id}
                type="button"
                className={settings.pieceSkin === skin.id ? 'active' : ''}
                title={skin.description}
                onClick={() => setSettings({ pieceSkin: skin.id })}
              >
                {skin.name}
              </button>
            ))}
          </div>
        </div>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${settings.materialTexture ? 'on' : ''}`}
            onClick={() => setSettings({ materialTexture: !settings.materialTexture })}
          >
            <span className="knob" />
            材质纹理
          </button>
          <button
            type="button"
            className={`toggle ${settings.showMovedMarker ? 'on' : ''}`}
            onClick={() => setSettings({ showMovedMarker: !settings.showMovedMarker })}
          >
            <span className="knob" />
            已机动标记
          </button>
        </div>
        <p className="import-note">
          材质纹理控制纸纹 / 木纹 / 金属拉丝等质感层；已机动标记只在暗棋背面显示公开的走子记录小点，不暴露棋种。
        </p>
      </section>

      <section className="settings-section">
        <h3>角色立绘</h3>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${settings.avatarAnimate ? 'on' : ''}`}
            onClick={() => setSettings({ avatarAnimate: !settings.avatarAnimate })}
          >
            <span className="knob" />
            动态立绘
          </button>
        </div>
        <p className="import-note">
          动态立绘开关会保存并在角色情绪批次启用；关闭后角色立绘保持静态。
        </p>
      </section>

      <section className="settings-section">
        <h3>动画与特效</h3>
        <div className="settings-field">
          <span>动画</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.animationLevel === 'full' ? 'active' : ''}
              onClick={() => setSettings({ animationLevel: 'full' })}
            >
              完整动画
            </button>
            <button
              type="button"
              className={settings.animationLevel === 'reduced' ? 'active' : ''}
              onClick={() => setSettings({ animationLevel: 'reduced' })}
            >
              减弱动画
            </button>
          </div>
        </div>
        <div className="settings-field">
          <span>战斗特效</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.battleFxLevel === 'full' ? 'active' : ''}
              onClick={() => setSettings({ battleFxLevel: 'full' })}
            >
              完整特效
            </button>
            <button
              type="button"
              className={settings.battleFxLevel === 'simple' ? 'active' : ''}
              onClick={() => setSettings({ battleFxLevel: 'simple' })}
            >
              简化特效
            </button>
          </div>
        </div>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${settings.lowPerformanceMode ? 'on' : ''}`}
            onClick={() => setSettings({ lowPerformanceMode: !settings.lowPerformanceMode })}
          >
            <span className="knob" />
            低性能模式
          </button>
          <button
            type="button"
            className={`toggle ${settings.battleResultCard ? 'on' : ''}`}
            onClick={() => setSettings({ battleResultCard: !settings.battleResultCard })}
          >
            <span className="knob" />
            战斗结果卡
          </button>
          <button
            type="button"
            className={`toggle ${settings.battleRuleHints ? 'on' : ''}`}
            onClick={() => setSettings({ battleRuleHints: !settings.battleRuleHints })}
          >
            <span className="knob" />
            规则原因提示
          </button>
        </div>
        <p className="import-note">
          减弱动画停止循环闪烁并缩短最后一步强调；简化特效关闭爆炸粒子；低性能模式额外关闭纹理混合、背景模糊和发光滤镜。
        </p>
      </section>

      <section className="settings-section">
        <h3>界面与可读性</h3>
        <div className="range-row">
          <span className="range-row-label">界面缩放</span>
          <input
            type="range"
            aria-label="界面缩放"
            min={UI_SCALE_MIN}
            max={UI_SCALE_MAX}
            step={0.05}
            value={settings.uiScale}
            onChange={(event) => setSettings({ uiScale: Number(event.target.value) })}
          />
          <output className="range-row-value">{Math.round(settings.uiScale * 100)}%</output>
        </div>
        <div className="settings-field">
          <span>棋子文字</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.wordMode === 'two' ? 'active' : ''}
              onClick={() => setSettings({ wordMode: 'two' })}
            >
              双字模式
            </button>
            <button
              type="button"
              className={settings.wordMode === 'one' ? 'active' : ''}
              onClick={() => setSettings({ wordMode: 'one' })}
            >
              单字模式
            </button>
          </div>
        </div>
        <div className="settings-field">
          <span>棋子字号</span>
          <div className="segmented">
            {FONT_SIZE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={settings.pieceFontSize === option.value ? 'active' : ''}
                onClick={() => setSettings({ pieceFontSize: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${settings.highContrast ? 'on' : ''}`}
            onClick={() => setSettings({ highContrast: !settings.highContrast })}
          >
            <span className="knob" />
            高对比度
          </button>
          <button
            type="button"
            className={`toggle ${settings.colorBlindAssist ? 'on' : ''}`}
            onClick={() => setSettings({ colorBlindAssist: !settings.colorBlindAssist })}
          >
            <span className="knob" />
            色弱辅助
          </button>
        </div>
        <p className="import-note">
          界面缩放只影响 HUD 文字与控件，不改变棋盘坐标、棋子落点或移动端棋盘缩放；棋子字号随棋子一起缩放。
        </p>
      </section>

      <section className="settings-section">
        <h3>声音</h3>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${settings.sound ? 'on' : ''}`}
            onClick={() => setSettings({ sound: !settings.sound })}
          >
            <span className="knob" />
            音效
          </button>
        </div>
        <div className="volume-list">
          {VOLUME_ROWS.map((row) => (
            <div className={`range-row${row.hint ? ' is-reserved' : ''}`} key={row.key}>
              <span className="range-row-label">{row.label}</span>
              <input
                type="range"
                aria-label={row.label}
                min={0}
                max={1}
                step={0.05}
                value={settings.volumes[row.key]}
                onChange={(event) => updateVolume(row.key, Number(event.target.value))}
              />
              <output className="range-row-value">
                {Math.round(settings.volumes[row.key] * 100)}%
              </output>
              {row.hint && <span className="range-row-hint">{row.hint}</span>}
            </div>
          ))}
        </div>
        <p className="import-note">
          总音效关闭后所有音效立即静音；分类音量分别作用于走子与操作提示、战斗与结算、倒计时提示。
        </p>
      </section>

      <div className="visual-reset-row">
        <button
          type="button"
          className="btn btn-ghost btn-mini"
          onClick={() => {
            setSettings(VISUAL_RESET_PATCH)
            showToast('视觉设置已恢复默认')
          }}
        >
          恢复默认视觉设置
        </button>
        <span>只重置视觉与声音设置，不影响对局、战绩和玩家昵称</span>
      </div>
    </div>
  )
}