import type { AvatarEmotion } from '../game/emotions'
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
import { Avatar } from './Avatar'

const EMOTION_PREVIEWS: Array<{ id: AvatarEmotion; label: string; hint: string }> = [
  { id: 'idle', label: '常态', hint: '等待与布阵' },
  { id: 'thinking', label: '思考', hint: '轮到自己' },
  { id: 'proud', label: '得意', hint: '公开可见的吃子' },
  { id: 'tense', label: '紧张', hint: '亮旗或队友出局' },
  { id: 'victory', label: '胜利', hint: '结算获胜' },
  { id: 'defeat', label: '失败', hint: '结算落败' },
]

const FONT_SIZE_OPTIONS: Array<{ value: PieceFontSize; label: string }> = [
  { value: 'small', label: '小号' },
  { value: 'medium', label: '中号' },
  { value: 'large', label: '大号' },
]

const VOLUME_ROWS: Array<{ key: keyof VolumeSettings; label: string }> = [
  { key: 'move', label: '走子音量' },
  { key: 'battle', label: '战斗音量' },
  { key: 'countdown', label: '倒计时音量' },
]

// 只重置视觉与反馈相关字段，保留对战模式、明暗模式、AI 难度、视角与玩家资料
const VISUAL_RESET_PATCH = {
  theme: 'classic' as ThemeId,
  pieceSkin: 'theme' as PieceSkinId,
  materialTexture: true,
  avatarAnimate: true,
  characterDialogue: true,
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
  const profiles = useJunqi((state) => state.profiles)
  const perspective = useJunqi((state) => state.perspective)
  const activeTheme = getTheme(settings.theme)
  const skinOptions = getPieceSkinOptions(activeTheme.id)
  const previewProfile = profiles.find((item) => item.seat === perspective) ?? profiles[0]
  const previewVariant = previewProfile?.avatar ?? 0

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
          主题切换均即时生效，不会重开或中断当前对局；所选主题会随设置保存，刷新后保留。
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
                aria-pressed={settings.pieceSkin === skin.id}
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
            aria-pressed={settings.materialTexture}
            className={`toggle ${settings.materialTexture ? 'on' : ''}`}
            onClick={() => setSettings({ materialTexture: !settings.materialTexture })}
          >
            <span className="knob" />
            材质纹理
          </button>
          <button
            type="button"
            aria-pressed={settings.showMovedMarker}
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
            aria-pressed={settings.avatarAnimate}
            className={`toggle ${settings.avatarAnimate ? 'on' : ''}`}
            onClick={() => setSettings({ avatarAnimate: !settings.avatarAnimate })}
          >
            <span className="knob" />
            动态立绘
          </button>
          <button
            type="button"
            aria-pressed={settings.characterDialogue}
            className={`toggle ${settings.characterDialogue ? 'on' : ''}`}
            onClick={() => setSettings({ characterDialogue: !settings.characterDialogue })}
          >
            <span className="knob" />
            角色台词
          </button>
        </div>
        <div className="emotion-preview-grid" aria-label="角色情绪预览">
          {EMOTION_PREVIEWS.map((preview) => (
            <div
              className={`emotion-preview-card emotion-preview-${preview.id}`}
              data-emotion={preview.id}
              key={preview.id}
            >
              <div className="emotion-preview-avatar">
                <Avatar variant={previewVariant} emotion={preview.id} animate={false} />
              </div>
              <div className="emotion-preview-text">
                <b>{preview.label}</b>
                <span>{preview.hint}</span>
              </div>
            </div>
          ))}
        </div>
        <p className="import-note">
          动态立绘控制眨眼与轻微呼吸；关闭后角色只保留静态表情。六种情绪只由当前视角可见的公开事件触发，暗子不可见时不会提前改变表情。角色台词开启后，四名角色会按开局、吃子、被吃、亮旗、队友出局、求和与结算等公开事件短暂说话，同一角色有冷却与不连续重复词句限制，不会泄露暗子。
        </p>
      </section>

      <section className="settings-section">
        <h3>动画与特效</h3>
        <div className="settings-field">
          <span>动画</span>
          <div className="segmented">
            <button
              type="button"
              aria-pressed={settings.animationLevel === 'full'}
              className={settings.animationLevel === 'full' ? 'active' : ''}
              onClick={() => setSettings({ animationLevel: 'full' })}
            >
              完整动画
            </button>
            <button
              type="button"
              aria-pressed={settings.animationLevel === 'reduced'}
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
              aria-pressed={settings.battleFxLevel === 'full'}
              className={settings.battleFxLevel === 'full' ? 'active' : ''}
              onClick={() => setSettings({ battleFxLevel: 'full' })}
            >
              完整特效
            </button>
            <button
              type="button"
              aria-pressed={settings.battleFxLevel === 'simple'}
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
            aria-pressed={settings.lowPerformanceMode}
            className={`toggle ${settings.lowPerformanceMode ? 'on' : ''}`}
            onClick={() => setSettings({ lowPerformanceMode: !settings.lowPerformanceMode })}
          >
            <span className="knob" />
            低性能模式
          </button>
          <button
            type="button"
            aria-pressed={settings.battleResultCard}
            className={`toggle ${settings.battleResultCard ? 'on' : ''}`}
            onClick={() => setSettings({ battleResultCard: !settings.battleResultCard })}
          >
            <span className="knob" />
            战斗结果卡
          </button>
          <button
            type="button"
            aria-pressed={settings.battleRuleHints}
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
              aria-pressed={settings.wordMode === 'two'}
              className={settings.wordMode === 'two' ? 'active' : ''}
              onClick={() => setSettings({ wordMode: 'two' })}
            >
              双字模式
            </button>
            <button
              type="button"
              aria-pressed={settings.wordMode === 'one'}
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
                aria-pressed={settings.pieceFontSize === option.value}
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
            aria-pressed={settings.highContrast}
            className={`toggle ${settings.highContrast ? 'on' : ''}`}
            onClick={() => setSettings({ highContrast: !settings.highContrast })}
          >
            <span className="knob" />
            高对比度
          </button>
          <button
            type="button"
            aria-pressed={settings.colorBlindAssist}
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
            aria-pressed={settings.sound}
            className={`toggle ${settings.sound ? 'on' : ''}`}
            onClick={() => setSettings({ sound: !settings.sound })}
          >
            <span className="knob" />
            音效
          </button>
        </div>
        <div className="volume-list">
          {VOLUME_ROWS.map((row) => (
            <div className="range-row" key={row.key}>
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