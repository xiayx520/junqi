import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { levelForScore, winRate } from '../game/levels'
import { SEAT_NAMES } from '../game/pieces'
import type { Seat, VisibilityMode } from '../game/types'
import { getOnlineName, setOnlineName } from '../net/client'
import { DRAW_SECONDS } from '../net/protocol'
import { useJunqi } from '../store/gameStore'
import {
  LAYOUT_NAME_MAX_LENGTH,
  sortLayoutsByRecent,
} from '../lib/layoutLibrary'
import {
  REPLAY_ARCHIVE_LIMIT,
  REPLAY_NAME_MAX_LENGTH,
  replayModeLabel,
  replayWinnerText,
} from '../lib/replayArchive'
import {
  cleanRoomCode,
  MAX_PLAYER_NAME_LENGTH,
  maxLengthForGraphemes,
  truncateGrapheme,
} from '../lib/text'
import { winnerTeamSeats } from '../lib/resultRoster'
import { confirmCooldownActive } from '../ui/confirmCooldown'
import { CharacterSettings } from './CharacterSettings'
import { LayoutThumbnail } from './LayoutThumbnail'
import { VisualSettings } from './VisualSettings'
import { isCompositionEnter, isCompositionKey } from '../ui/keyboard'
import { useDialogFocus } from '../ui/useDialogFocus'
function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  wide,
  tabs,
  closable = true,
  inertBackground = true,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  tabs?: ReactNode
  closable?: boolean
  inertBackground?: boolean
}) {
  const titleId = useId()
  const descId = useId()
  const { ref } = useDialogFocus<HTMLDivElement>({
    open: true,
    closeOnEscape: closable,
    onClose,
    inertBackground,
  })
  return (
    <div
      className={`modal-backdrop${inertBackground ? '' : ' modal-backdrop-nonblocking'}`}
      onMouseDown={
        inertBackground && closable
          ? (event) => {
              // 阻止 mousedown 的默认聚焦把焦点移到 body，关闭后由焦点管理恢复到触发按钮；
              // 主动 blur 弹窗内正在编辑的输入框，确保昵称等受控输入先提交 onBlur 再关闭弹窗
              event.preventDefault()
              const active = document.activeElement
              if (active instanceof HTMLElement && active.closest('.modal')) active.blur()
              onClose()
            }
          : undefined
      }
    >
      <div
        ref={ref}
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal={inertBackground ? 'true' : undefined}
        aria-labelledby={titleId}
        aria-describedby={subtitle ? descId : undefined}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p id={descId}>{subtitle}</p>}
          </div>
          {closable && (
            <button type="button" className="modal-close" onClick={onClose} aria-label="关闭">
              ×
            </button>
          )}
        </div>
        {tabs && (
          <div className="settings-tabs" role="tablist" aria-label="设置分类">
            {tabs}
          </div>
        )}
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

function NameEditor({ seat, name }: { seat: Seat; name: string }) {
  const updateName = useJunqi((state) => state.updateName)
  const closeModal = useJunqi((state) => state.closeModal)
  const [value, setValue] = useState(name)
  const skipBlurSave = useRef(false)

  // 外部名字变化时同步输入框：渲染期按 name 变化重置，避免在 effect 中同步 setState
  const [lastName, setLastName] = useState(name)
  if (lastName !== name) {
    setLastName(name)
    setValue(name)
  }

  return (
    <div className="name-editor">
      <span className="name-seat">{SEAT_NAMES[seat]}</span>
      <input
        value={value}
        aria-label={`${SEAT_NAMES[seat]}玩家昵称`}
        maxLength={maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)}
        onChange={(event) =>
          setValue(truncateGrapheme(event.target.value, MAX_PLAYER_NAME_LENGTH))
        }
        onBlur={() => {
          if (skipBlurSave.current) {
            skipBlurSave.current = false
            return
          }
          if (!value.trim()) {
            setValue(name)
            return
          }
          updateName(seat, value)
        }}
        onKeyDown={(event) => {
          if (isCompositionEnter(event)) return
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
          if (event.key === 'Escape') {
            if (isCompositionKey(event)) return
            event.preventDefault()
            event.stopPropagation()
            skipBlurSave.current = true
            setValue(name)
            closeModal()
          }
        }}
      />
    </div>
  )
}

export function SettingsModal() {
  const state = useJunqi()
  const [confirmReset, setConfirmReset] = useState(false)
  const confirmResetEnteredAt = useRef(0)
  const [tab, setTab] = useState<'system' | 'visual' | 'collection'>('system')

  const visibilityOptions: Array<{ value: VisibilityMode; title: string; desc: string }> = [
    { value: 'open', title: '全明', desc: '四家棋子全部可见，适合学习规则与同屏观战。' },
    { value: 'partner', title: '双明', desc: '自己与对家可见，左右两家为暗子。' },
    { value: 'dark', title: '四暗', desc: '只看见自己的棋，回合之间会出现交接幕布。' },
  ]

  const settingsTabs: Array<{
    key: 'system' | 'visual' | 'collection'
    label: string
    panelId: string
    tabId: string
  }> = [
    { key: 'system', label: '对战与系统', panelId: 'settings-panel-system', tabId: 'settings-tab-system' },
    { key: 'visual', label: '视觉与体验', panelId: 'settings-panel-visual', tabId: 'settings-tab-visual' },
    { key: 'collection', label: '角色与收藏', panelId: 'settings-panel-collection', tabId: 'settings-tab-collection' },
  ]
  const onTabKeyDown = (event: KeyboardEvent, index: number) => {
    const count = settingsTabs.length
    let next: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % count
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + count) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    if (next === null) return
    event.preventDefault()
    setTab(settingsTabs[next].key)
    document.getElementById(settingsTabs[next].tabId)?.focus({ preventScroll: true })
  }

  return (
    <ModalShell
      title="设置"
      subtitle="所有设置自动保存在本机浏览器"
      onClose={() => state.closeModal()}
      wide={tab === 'visual' || tab === 'collection'}
      tabs={settingsTabs.map((cfg, index) => (
        <button
          key={cfg.key}
          type="button"
          role="tab"
          id={cfg.tabId}
          aria-selected={tab === cfg.key}
          aria-controls={cfg.panelId}
          tabIndex={tab === cfg.key ? 0 : -1}
          className={`settings-tab${tab === cfg.key ? ' active' : ''}`}
          onClick={() => setTab(cfg.key)}
          onKeyDown={(event) => onTabKeyDown(event, index)}
        >
          {cfg.label}
        </button>
      ))}
    >
      {tab === 'system' ? (
        <div role="tabpanel" id="settings-panel-system" aria-labelledby="settings-tab-system">
        <>
      <section className="settings-section">
        <h3>对战模式</h3>
        <div className="option-row">
          <button
            type="button"
            aria-pressed={state.settings.mode === 'hotseat'}
            className={`option-card ${state.settings.mode === 'hotseat' ? 'active' : ''}`}
            onClick={() => state.setSettings({ mode: 'hotseat' })}
          >
            <b>四人热座</b>
            <span>四位玩家轮流使用同一台设备，切换玩家时显示交接幕布。</span>
          </button>
          <button
            type="button"
            aria-pressed={state.settings.mode === 'ai'}
            className={`option-card ${state.settings.mode === 'ai' ? 'active' : ''}`}
            onClick={() => state.setSettings({ mode: 'ai' })}
          >
            <b>单机对战</b>
            <span>你执下方，其余三方由电脑控制；电脑只使用自己可见的信息决策。</span>
          </button>
          <button
            type="button"
            aria-pressed={state.settings.mode === 'online'}
            className={`option-card ${state.settings.mode === 'online' ? 'active' : ''}`}
            onClick={() => {
              state.openModal('online')
            }}
          >
            <b>联机对战</b>
            <span>创建或输入房间码，四位玩家在各自设备上布阵与行棋。</span>
          </button>
        </div>
      </section>

      {state.settings.mode === 'ai' && (
        <section className="settings-section">
          <h3>电脑难度</h3>
          <div className="option-row four">
            {(
              [
                {
                  value: 'random' as const,
                  title: '随机',
                  desc: '随机选择一个合法走法，适合轻松对局。',
                },
                {
                  value: 'heuristic' as const,
                  title: '启发式',
                  desc: '评估子力、行营与站位，结合暗子信念和队友协同。',
                },
                {
                  value: 'search' as const,
                  title: '浅层搜索',
                  desc: '在启发式基础上额外推演对手一步最佳应手。',
                },
                {
                  value: 'mcts' as const,
                  title: '深度搜索',
                  desc: '公共信息集 PUCT / MCTS，按时间预算共享搜索统计并推演。',
                },
              ]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={state.settings.aiDifficulty === option.value}
                className={`option-card ${
                  state.settings.aiDifficulty === option.value ? 'active' : ''
                }`}
                onClick={() => state.setSettings({ aiDifficulty: option.value })}
              >
                <b>{option.title}</b>
                <span>{option.desc}</span>
              </button>
            ))}
          </div>
          {state.settings.aiDifficulty === 'mcts' && (
            <div className="segmented ai-budget">
              {[
                { value: 300, label: '快速' },
                { value: 800, label: '标准' },
                { value: 1600, label: '深思' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={state.settings.aiTimeBudgetMs === option.value}
                  className={state.settings.aiTimeBudgetMs === option.value ? 'active' : ''}
                  onClick={() => state.setSettings({ aiTimeBudgetMs: option.value })}
                >
                  {option.label} {option.value}ms
                </button>
              ))}
            </div>
          )}
          <p className="import-note">
            电脑只使用自己可见的信息与公开战报决策，不会读取暗子真实棋种；深度搜索会按时间预算占用少量思考时间。
          </p>
        </section>
      )}

      <section className="settings-section">
        <h3>明暗模式</h3>
        <div className="option-row">
          {visibilityOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={state.settings.visibility === option.value}
              className={`option-card ${state.settings.visibility === option.value ? 'active' : ''}`}
              onClick={() => state.setSettings({ visibility: option.value })}
            >
              <b>{option.title}</b>
              <span>{option.desc}</span>
            </button>
          ))}
        </div>
        {state.settings.mode === 'online' && (
          <p className="import-note">联机房间的明暗模式由房主创建房间时决定，对局中不可更改。</p>
        )}
      </section>

      <section className="settings-section">
        <h3>视角</h3>
        <div className="toggle-row">
          <button
            type="button"
            aria-pressed={state.settings.autoRotate}
            className={`toggle ${state.settings.autoRotate ? 'on' : ''}`}
            onClick={() => state.setSettings({ autoRotate: !state.settings.autoRotate })}
          >
            <span className="knob" />
            交接时自动转到我方视角
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3>玩家昵称</h3>
        <div className="name-grid">
          {state.profiles.map((profile) => (
            <NameEditor key={profile.seat} seat={profile.seat} name={profile.name} />
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3>战绩</h3>
        <div className="stats-inline">
          {state.profiles.map((profile) => (
            <div key={profile.seat} className="stat-chip">
              <b>{profile.name}</b>
              <span>
                {levelForScore(profile.score)} · {profile.score}分 · 胜率 {winRate(profile)}%
              </span>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`btn ${confirmReset ? 'btn-orange' : 'btn-ghost'} reset-btn`}
          onClick={() => {
            if (!confirmReset) {
              setConfirmReset(true)
              confirmResetEnteredAt.current = Date.now()
              return
            }
            // 双击手势内的第二次点击不执行，防止跳过二次确认
            if (confirmCooldownActive(confirmResetEnteredAt.current)) return
            state.resetStats()
            setConfirmReset(false)
          }}
        >
          {confirmReset ? '再次点击确认重置' : '重置全部战绩'}
        </button>
      </section>
        </>
        </div>
      ) : tab === 'visual' ? (
        <div role="tabpanel" id="settings-panel-visual" aria-labelledby="settings-tab-visual">
          <VisualSettings />
        </div>
      ) : (
        <div role="tabpanel" id="settings-panel-collection" aria-labelledby="settings-tab-collection">
          <CharacterSettings />
        </div>
      )}
    </ModalShell>
  )
}

export function HelpModal() {
  const state = useJunqi()
  return (
    <ModalShell
      title="四国军棋 · 规则速查"
      subtitle="两人对拼 / 四国大战 · 对位两家结盟"
      onClose={() => state.closeModal()}
      wide
    >
      <div className="help-grid">
        <section>
          <h3>游戏介绍</h3>
          <p>
            军棋是我国深受欢迎的棋类游戏之一。四国军棋既可以两人对拼，也可以四国大战。
            四人游戏时，四人在棋盘上分占四角，分为两方，相对的两家结盟与另外两家对抗、互相配合；
            两人游戏时，双方分占棋盘的上下两角，相互作战。
          </p>
          <h3>棋盘与行走</h3>
          <ul>
            <li>公路线较细，任何棋子在公路线上只能走一步。</li>
            <li>
              铁路线较粗。铁路上没有障碍时，工兵可在铁路线上任意行走；
              其他棋子在铁路线上只能直走或经过弧形线，不能转直角弯。
            </li>
            <li>
              棋子落点包括结点、行营、两个司令部。行营是安全岛，进入以后敌方棋子不能吃行营中的棋子。
            </li>
            <li>军棋必须放在司令部中；进入任何司令部的棋子不能再移动。</li>
          </ul>
          <h3>布阵限制</h3>
          <ul>
            <li>炸弹不能放在第一行。</li>
            <li>地雷只能放在最后两行。</li>
            <li>军棋只能放在司令部。</li>
          </ul>
          <h3>吃子规则</h3>
          <ul>
            <li>地雷小于工兵，大于所有其他棋子。</li>
            <li>司令 &gt; 军长 &gt; 师长 &gt; 旅长 &gt; 团长 &gt; 营长 &gt; 连长 &gt; 排长 &gt; 工兵。</li>
            <li>炸弹与任何棋子相遇时，双方都消失。</li>
          </ul>
        </section>
        <section>
          <h3>胜负判决</h3>
          <ul>
            <li>最后的幸存一方为胜家；军棋被扛、无棋可走、超时 5 次都会被判负。</li>
            <li>
              有人逃跑时本局必须结束：两人对战时，若对方逃跑则我方算胜；四人对战时，若对方一人已经输掉、
              另一人逃跑，则判我方胜；若敌方两人都没有输掉，此时敌方一人逃跑，双方不计分。
            </li>
            <li>
              为防止作弊，分数还与步数有关：20 步之内不允许投降；2 人对战 30 步之内、4 人对战 40 步之内
              结束游戏的胜者不得分；自己的分数高于 50 分而对手中有人低于 50 分时不增加积分；
              一局中连续 70 步没有吃子自动算和棋。
            </li>
          </ul>
          <h3>计分方法</h3>
          <ul>
            <li>四国大战：赢方得 2 分，输方得 -2 分；40 步内结束，赢方不得分。</li>
            <li>两人对战：赢方得 1 分，输方得 -1 分；30 步内结束，赢方不得分。</li>
            <li>和棋不计分。</li>
          </ul>
          <h3>级别</h3>
          <div className="level-grid">
            {[
              ['小兵', 0],
              ['副班长', 10],
              ['正班长', 20],
              ['副排长', 30],
              ['排长', 50],
              ['副连长', 100],
              ['连长', 150],
              ['副营长', 220],
              ['营长', 350],
              ['副团长', 500],
              ['团长', 750],
              ['副旅长', 1000],
              ['旅长', 1550],
              ['副师长', 2150],
              ['师长', 3150],
              ['副军长', 5000],
              ['军长', 6350],
              ['司令', 12750],
            ].map(([name, score]) => (
              <span key={name}>
                <b>{name}</b>
                <i>{score}</i>
              </span>
            ))}
          </div>
          <h3>联机补充</h3>
          <ul>
            <li>每回合 30 秒；跳过与超时共用次数，累计 5 次判负；求和确认独立计时 15 秒。</li>
            <li>
              当前行动玩家掉线后回合延长到 60 秒；队友（双人局为对手）可开启 AI 代管，
              重连后自动取消并交还操作权。
            </li>
            <li>联机大厅支持房间列表、邀请链接、旁观与聊天；复盘时可写本步评论。</li>
            <li>结算后所有在线玩家都点击「准备新局」才开始下一局。</li>
          </ul>
        </section>
      </div>
      <p className="help-source">
        规则参考：
        <a href="https://minigameimg.qq.com/help/rule87.html" target="_blank" rel="noreferrer">
          QQ游戏四国军棋规则说明
        </a>
        。本作为原创界面复刻，不使用 QQ 版权图片与素材。
      </p>
    </ModalShell>
  )
}

const safeLocaleTime = (value: number): string => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

const formatLayoutTime = (value: number) => (value > 0 ? safeLocaleTime(value) : '')

export function LayoutsModal() {
  const state = useJunqi()
  const [name, setName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [confirmOverwriteId, setConfirmOverwriteId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const confirmOverwriteEnteredAt = useRef(0)
  const confirmDeleteEnteredAt = useRef(0)
  // 重命名取消 / 保存后把焦点还给该行的「重命名」触发按钮，避免焦点丢失到 body
  const renameTriggerRefs = useRef(new Map<string, HTMLButtonElement>())
  const pendingRenameFocusRef = useRef<string | null>(null)
  const sortedLayouts = sortLayoutsByRecent(state.savedLayouts)
  const canEditCurrent =
    state.stage === 'setup' &&
    !state.handoff &&
    (state.settings.mode === 'online'
      ? state.roomStatus === 'setup' &&
        state.mySeat !== null &&
        state.mySeat === state.setupSeat &&
        !state.confirmed[state.mySeat]
      : state.settings.mode !== 'ai' || state.setupSeat === HUMAN_SEAT)

  useEffect(() => {
    if (renamingId !== null) return
    const pending = pendingRenameFocusRef.current
    if (!pending) return
    pendingRenameFocusRef.current = null
    renameTriggerRefs.current.get(pending)?.focus({ preventScroll: true })
  }, [renamingId])

  const beginRename = (id: string, currentName: string) => {
    setRenamingId(id)
    setRenameValue(currentName)
    setConfirmOverwriteId(null)
    setConfirmDeleteId(null)
  }
  const cancelRename = (id: string) => {
    pendingRenameFocusRef.current = id
    setRenamingId(null)
    setRenameValue('')
  }
  const submitRename = (id: string) => {
    if (!renameValue.trim()) {
      state.showToast('布局名称不能为空')
      return
    }
    state.renameSavedLayout(id, renameValue)
    pendingRenameFocusRef.current = id
    setRenamingId(null)
    setRenameValue('')
  }

  return (
    <ModalShell
      title="布局管理"
      subtitle="阵型按相对位置保存，可应用到任意一家"
      onClose={() => state.closeModal()}
      wide
    >
      <div className="layout-toolbar">
        <input
          value={name}
          onChange={(event) => setName(truncateGrapheme(event.target.value, LAYOUT_NAME_MAX_LENGTH))}
          placeholder="给当前阵型起个名字"
          maxLength={maxLengthForGraphemes(LAYOUT_NAME_MAX_LENGTH)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              if (isCompositionKey(event)) return
              event.preventDefault()
              event.stopPropagation()
              state.closeModal()
            }
          }}
        />
        <button
          type="button"
          className="btn btn-green"
          onClick={() => {
            state.saveLayoutToLibrary(name)
            setName('')
          }}
        >
          保存当前布阵
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.openModal('importLayout')}>
          导入布局文件
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            state.newGame()
            state.closeModal()
          }}
        >
          新开一局
        </button>
      </div>

      <div className="layout-list">
        {sortedLayouts.length === 0 && (
          <div className="empty-state">还没有保存的阵型。布阵时点击“保存当前布阵”即可收录。</div>
        )}
        {sortedLayouts.map((saved) => (
          <div className="layout-row" key={saved.id} data-layout-id={saved.id}>
            <LayoutThumbnail cells={saved.cells} label={`${saved.name} 缩略图`} />
            <div className="layout-info">
              {renamingId === saved.id ? (
                <div className="layout-rename">
                  <input
                    value={renameValue}
                    onChange={(event) =>
                      setRenameValue(truncateGrapheme(event.target.value, LAYOUT_NAME_MAX_LENGTH))
                    }
                    onKeyDown={(event) => {
                      if (isCompositionEnter(event)) return
                      if (event.key === 'Enter') submitRename(saved.id)
                      if (event.key === 'Escape') {
                        if (isCompositionKey(event)) return
                        cancelRename(saved.id)
                      }
                    }}
                    maxLength={maxLengthForGraphemes(LAYOUT_NAME_MAX_LENGTH)}
                    aria-label="布局名称"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-mini btn-green"
                    onClick={() => submitRename(saved.id)}
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    onClick={() => cancelRename(saved.id)}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <b>{saved.name}</b>
              )}
              <span>
                {SEAT_NAMES[saved.seat]} · 保存于 {formatLayoutTime(saved.createdAt)}
                {saved.updatedAt !== saved.createdAt
                  ? ` · 更新于 ${formatLayoutTime(saved.updatedAt)}`
                  : ''}
              </span>
              <span className="layout-last-used">
                {saved.lastUsedAt > 0
                  ? `最近使用 ${formatLayoutTime(saved.lastUsedAt)}`
                  : '最近使用：尚未使用'}
              </span>
              {confirmOverwriteId === saved.id && (
                <span className="layout-confirm-text">用当前阵型覆盖「{saved.name}」？</span>
              )}
              {confirmDeleteId === saved.id && (
                <span className="layout-confirm-text">确认删除「{saved.name}」？删除后无法恢复。</span>
              )}
            </div>
            <div className="layout-actions">
              {confirmOverwriteId === saved.id ? (
                <>
                  <button
                    type="button"
                    className="btn btn-mini btn-orange"
                    onClick={() => {
                      // 双击手势内的第二次点击不执行，防止跳过二次确认
                      if (confirmCooldownActive(confirmOverwriteEnteredAt.current)) return
                      state.overwriteSavedLayout(saved.id)
                      setConfirmOverwriteId(null)
                    }}
                  >
                    确认覆盖
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    onClick={() => setConfirmOverwriteId(null)}
                  >
                    取消
                  </button>
                </>
              ) : confirmDeleteId === saved.id ? (
                <>
                  <button
                    type="button"
                    className="btn btn-mini btn-orange"
                    onClick={() => {
                      // 双击手势内的第二次点击不执行，防止跳过二次确认
                      if (confirmCooldownActive(confirmDeleteEnteredAt.current)) return
                      state.deleteSavedLayout(saved.id)
                      setConfirmDeleteId(null)
                    }}
                  >
                    确认删除
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    onClick={() => setConfirmDeleteId(null)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-mini btn-green"
                    disabled={!canEditCurrent}
                    onClick={() => state.applySavedLayout(saved.id)}
                  >
                    应用
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    ref={(node) => {
                      if (node) renameTriggerRefs.current.set(saved.id, node)
                      else renameTriggerRefs.current.delete(saved.id)
                    }}
                    onClick={() => beginRename(saved.id, saved.name)}
                  >
                    重命名
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    disabled={!canEditCurrent}
                    onClick={() => {
                      setConfirmOverwriteId(saved.id)
                      confirmOverwriteEnteredAt.current = Date.now()
                      setRenamingId(null)
                      setConfirmDeleteId(null)
                    }}
                  >
                    覆盖保存
                  </button>
                  <button
                    type="button"
                    className="btn btn-mini btn-ghost"
                    onClick={() => {
                      setConfirmDeleteId(saved.id)
                      confirmDeleteEnteredAt.current = Date.now()
                      setRenamingId(null)
                      setConfirmOverwriteId(null)
                    }}
                  >
                    删除
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  )
}

const inviteRoomFromUrl = (): string => {
  try {
    const code = new URLSearchParams(window.location.search).get('room') ?? ''
    return cleanRoomCode(code)
  } catch {
    return ''
  }
}

const roomStatusLabel = { setup: '布阵中', play: '对局中', end: '已结束' } as const
const roomVisibilityLabel = { open: '全明', partner: '双明', dark: '四暗' } as const

export function OnlineModal() {
  const state = useJunqi()
  const [code, setCode] = useState(inviteRoomFromUrl)
  const [visibility, setVisibility] = useState<VisibilityMode>(state.settings.visibility)
  const [name, setName] = useState(getOnlineName)

  const inRoom = state.roomId !== null
  useEffect(() => {
    if (inRoom) return
    const refresh = () => useJunqi.getState().refreshRooms()
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => window.clearInterval(timer)
  }, [inRoom])

  const inviteLink = state.roomId
    ? `${window.location.origin}${window.location.pathname}?room=${state.roomId}`
    : ''
  const copyInvite = async () => {
    if (!inviteLink) return
    try {
      await navigator.clipboard.writeText(inviteLink)
      state.showToast('邀请链接已复制，发给朋友即可加入')
    } catch {
      state.showToast(`邀请链接：${inviteLink}`)
    }
  }
  const statusLabel =
    state.onlineConn === 'open'
      ? '已连接'
      : state.onlineConn === 'connecting'
        ? '连接中…'
        : state.onlineConn === 'closed'
          ? '连接已断开'
          : '未连接'
  const seatInfos = ([0, 1, 2, 3] as Seat[]).map((seat) => ({
    seat,
    info: state.roomSeats[seat] ?? null,
  }))
  const submitted = state.roomSeats.filter((info) => info?.confirmed).length
  const occupied = seatInfos.filter((item) => item.info !== null)
  const duelPair =
    occupied.length === 2 && Math.abs(occupied[0].seat - occupied[1].seat) === 2

  const createRoom = () => {
    if (!name.trim()) {
      state.showToast('请先输入昵称')
      return
    }
    setOnlineName(name)
    state.onlineCreate(visibility)
  }

  const joinRoom = () => {
    if (!name.trim()) {
      state.showToast('请先输入昵称')
      return
    }
    if (!code.trim()) {
      state.showToast('请输入房间码')
      return
    }
    setOnlineName(name)
    state.onlineJoin(cleanRoomCode(code))
  }

  const joinListedRoom = (roomId: string) => {
    if (!name.trim()) {
      state.showToast('请先输入昵称')
      return
    }
    setOnlineName(name)
    state.onlineJoin(roomId)
  }

  const spectateRoom = (roomId: string) => {
    if (!name.trim()) {
      state.showToast('请先输入昵称')
      return
    }
    setOnlineName(name)
    state.onlineSpectate(roomId)
  }

  const rename = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      state.showToast('昵称不能为空')
      return
    }
    const taken = state.roomSeats.some(
      (info) =>
        info !== null &&
        info.seat !== state.mySeat &&
        info.name.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase(),
    )
    if (taken) {
      state.showToast('昵称已被其他玩家使用，请换一个昵称')
      return
    }
    setOnlineName(trimmed)
    state.onlineRename(trimmed)
  }

  if (!inRoom) {
    return (
      <ModalShell
        title="联机大厅"
        subtitle="创建房间后把 4 位房间码发给朋友；进入房间即可布阵，四人完成调度后自动开局"
        onClose={() => state.closeModal()}
      >
        <section className="settings-section">
          <h3>我的昵称</h3>
          <div className="online-join online-name">
            <input
              value={name}
              maxLength={maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)}
              placeholder="输入昵称"
              onChange={(event) =>
                setName(truncateGrapheme(event.target.value, MAX_PLAYER_NAME_LENGTH))
              }
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  if (isCompositionKey(event)) return
                  event.preventDefault()
                  event.stopPropagation()
                  state.closeModal()
                }
              }}
            />
          </div>
        </section>

        <section className="settings-section">
          <h3>创建房间</h3>
          <div className="option-row">
            {(
              [
                { value: 'open' as const, title: '全明', desc: '四家棋子全部可见。' },
                { value: 'partner' as const, title: '双明', desc: '自己与对家可见。' },
                { value: 'dark' as const, title: '四暗', desc: '只看见自己的棋子。' },
              ]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={visibility === option.value}
                className={`option-card ${visibility === option.value ? 'active' : ''}`}
                onClick={() => setVisibility(option.value)}
              >
                <b>{option.title}</b>
                <span>{option.desc}</span>
              </button>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-green" onClick={createRoom}>
              创建房间
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>加入房间</h3>
          <div className="online-join">
            <input
              value={code}
              placeholder="输入 4 位房间码"
              // 输入 / 粘贴时实时按房间码规则清洗：大写、仅保留 A-Z0-9、最多 4 位（cleanRoomCode），
              // 空格与符号不会占用字符额度把有效房间码截短；长度上限由清洗结果保证
              onChange={(event) => setCode(cleanRoomCode(event.target.value))}
              onKeyDown={(event) => {
                if (isCompositionEnter(event)) return
                if (event.key === 'Enter') joinRoom()
                if (event.key === 'Escape') {
                  if (isCompositionKey(event)) return
                  event.preventDefault()
                  event.stopPropagation()
                  state.closeModal()
                }
              }}
            />
            <button type="button" className="btn btn-gold" onClick={joinRoom}>
              加入房间
            </button>
          </div>
          {inviteRoomFromUrl() === code && code !== '' && (
            <p className="import-note">已带入邀请链接中的房间码，输入昵称后即可加入或旁观。</p>
          )}
        </section>

        <section className="settings-section">
          <h3>房间列表</h3>
          <div className="room-list">
            {state.roomList.length === 0 && (
              <div className="empty-state">暂无公开房间，创建一个房间邀请朋友吧。</div>
            )}
            {state.roomList.map((room) => {
              const full = room.players >= 4
              return (
                <div className="room-row" key={room.id}>
                  <div className="room-row-info">
                    <b>{room.id}</b>
                    <span>
                      {roomStatusLabel[room.status]} · {roomVisibilityLabel[room.visibility]}
                      {room.duel ? ' · 双人' : ''}
                    </span>
                    <span>
                      玩家 {room.players}/4 · 旁观 {room.spectators}
                    </span>
                    <span className="room-host">房主 {room.host}</span>
                  </div>
                  <div className="room-row-actions">
                    <button
                      type="button"
                      className="btn btn-mini btn-gold"
                      disabled={room.status === 'play' || full}
                      onClick={() => joinListedRoom(room.id)}
                    >
                      加入
                    </button>
                    <button
                      type="button"
                      className="btn btn-mini btn-ghost"
                      onClick={() => spectateRoom(room.id)}
                    >
                      旁观
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => state.refreshRooms()}
            >
              刷新列表
            </button>
          </div>
        </section>

        <div className="online-status">
          <span className={`online-dot ${state.onlineConn}`} />
          {statusLabel}
          {state.onlineConn === 'closed' && (
            <button type="button" className="btn btn-mini btn-ghost" onClick={() => state.onlineReconnect()}>
              重新连接
            </button>
          )}
          {state.onlineError && <span className="online-error">{state.onlineError}</span>}
        </div>
        <p className="import-note">
          若在局域网联机，请使用 `npm run dev -- --host` 启动，其他设备访问终端提示的地址。
        </p>
      </ModalShell>
    )
  }

  return (
    <ModalShell
      title={`房间 ${state.roomId}`}
      subtitle={`${state.roomStatus === 'setup' ? '布阵阶段' : state.roomStatus === 'end' ? '对局结束' : '对局进行中'} · ${
        state.settings.visibility === 'open' ? '全明' : state.settings.visibility === 'partner' ? '双明' : '四暗'
      }`}
      onClose={() => state.closeModal()}
      wide
    >
      <div className="room-code">
        <span>房间码</span>
        <b>{state.roomId}</b>
        {state.spectating && <span className="seat-tag host">旁观中</span>}
        <span className={`online-dot ${state.onlineConn}`} />
        {statusLabel}
        {state.onlineConn === 'closed' && (
          <button type="button" className="btn btn-mini btn-ghost" onClick={() => state.onlineReconnect()}>
            重新连接
          </button>
        )}
        <button type="button" className="btn btn-mini btn-ghost copy-invite" onClick={copyInvite}>
          复制邀请链接
        </button>
      </div>

      {state.roomSpectators.length > 0 && (
        <div className="spectator-line">
          旁观：
          {state.roomSpectators.map((spectator) => (
            <span key={spectator.name} className={spectator.connected ? '' : 'offline'}>
              {spectator.name}
              {spectator.connected ? '' : '（掉线）'}
            </span>
          ))}
        </div>
      )}

      <div className="layout-list">
        {seatInfos.map(({ seat, info }) => {
          const swapPending =
            state.swapRequest !== null &&
            (state.swapRequest.from === seat || state.swapRequest.to === seat)
          const canToggleTakeover =
            state.roomStatus === 'play' &&
            !state.spectating &&
            state.mySeat !== null &&
            info !== null &&
            !info.connected &&
            seat !== state.mySeat &&
            !state.game?.eliminated[seat] &&
            !state.game?.eliminated[state.mySeat] &&
            (state.roomDuel || seat % 2 === state.mySeat % 2)
          const statusText = !info
            ? null
            : state.roomStatus === 'setup'
              ? info.confirmed
                ? '已提交阵型'
                : '布阵中'
              : state.roomStatus === 'play'
                ? state.game?.eliminated[seat]
                  ? '已出局'
                  : state.takeover[seat]
                    ? 'AI 代管中'
                    : state.game?.turn === seat
                      ? '行动中'
                      : '等待中'
                : state.roomStatus === 'end'
                  ? state.restartVotes[seat]
                    ? '已准备新局'
                    : info.replaying
                      ? '复盘中'
                      : '结算中'
                  : null
          return (
            <div className={`layout-row room-seat ${info ? '' : 'empty'}`} key={seat}>
              <div className="layout-info">
                <b>
                  {info?.name ?? '空位'}
                  {state.mySeat === seat && <span className="seat-tag">你</span>}
                  {state.hostSeat === seat && <span className="seat-tag host">房主</span>}
                  {info && !info.connected && <span className="seat-tag offline">掉线</span>}
                </b>
                <span>{SEAT_NAMES[seat]}</span>
              </div>
              <div className="layout-actions">
                {statusText && (
                  <span
                    className={`seat-state ${
                      statusText === '已提交阵型' ||
                      statusText === '复盘中' ||
                      statusText === '已准备新局' ||
                      statusText === 'AI 代管中'
                        ? 'done'
                        : ''
                    }`}
                  >
                    {statusText}
                  </span>
                )}
                {swapPending && <span className="seat-state ready">换位中</span>}
                {canToggleTakeover && (
                  <button
                    type="button"
                    className={`btn btn-mini ${
                      state.takeover[seat] ? 'btn-orange' : 'btn-ghost'
                    }`}
                    onClick={() => state.onlineTakeover(seat, !state.takeover[seat])}
                  >
                    {state.takeover[seat] ? '取消 AI 代管' : 'AI 代管'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {state.onlineError && <p className="online-error">{state.onlineError}</p>}

      {state.roomStatus === 'setup' && (
        <>
          {!state.spectating && (
            <div className="online-join online-name room-rename">
              <input
                value={name}
                maxLength={maxLengthForGraphemes(MAX_PLAYER_NAME_LENGTH)}
                placeholder="修改昵称"
                onChange={(event) =>
                  setName(truncateGrapheme(event.target.value, MAX_PLAYER_NAME_LENGTH))
                }
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    if (isCompositionKey(event)) return
                    event.preventDefault()
                    event.stopPropagation()
                    state.closeModal()
                  }
                }}
              />
              <button type="button" className="btn btn-ghost" onClick={rename}>
                保存昵称
              </button>
            </div>
          )}
          <div className="modal-actions">
            <span className="online-wait">
              {duelPair
                ? `当前为对位双人，两人完成调度后自动开始双人对战（${submitted}/2）`
                : `已提交阵型 ${submitted}/4，四家完成调度后自动开局`}
            </span>
            <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
              关闭
            </button>
          </div>
          <p className="import-note">
            少于四人时，可在其他玩家角色卡上点击「移到空位 / 请求换位」调整位置（关闭房间弹窗后操作）；仅两名对位玩家时，双方完成调度即开始双人对战。
          </p>
        </>
      )}

      {state.roomStatus === 'play' && (
        <div className="modal-actions">
          <span className="online-wait">
            {state.mySeat !== null && state.game?.turn === state.mySeat
              ? '轮到你行动'
              : '等待其他玩家行动…'}
          </span>
          <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
            关闭
          </button>
        </div>
      )}

      {state.roomStatus === 'end' && (
        <div className="modal-actions">
          {state.mySeat !== null && (
            <button
              type="button"
              className="btn btn-gold"
              disabled={state.restartVotes[state.mySeat]}
              onClick={() => state.onlineRestart()}
            >
              {state.restartVotes[state.mySeat] ? '已准备新局' : '准备新局'}
            </button>
          )}
          <span className="online-wait">
            {state.mySeat !== null && state.restartVotes[state.mySeat]
              ? '等待其他在线玩家准备…'
              : '所有在线玩家准备后开始下一局'}
          </span>
          <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
            关闭
          </button>
        </div>
      )}

      <div className="modal-actions">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => state.openModal('leave')}
        >
          {state.spectating ? '退出旁观' : '退出房间'}
        </button>
      </div>
      <p className="import-note">
        {state.spectating
          ? '旁观不占用座位，刷新页面会自动回到旁观席位；对局结束后可以查看复盘并发表评论。'
          : state.roomStatus === 'play'
            ? '对局进行中退出房间视为逃跑：本局立即结束，双人局对方获胜；四人局若逃跑者队友已出局则对方获胜，否则双方不计分。'
            : '退出房间会释放座位并回到本地模式；如果对局已经结束，退出前可以先保存复盘。'}
      </p>
    </ModalShell>
  )
}


export function LeaveRoomModal() {
  const state = useJunqi()
  if (state.roomId === null) return null
  const playing = state.roomStatus === 'play' && !state.spectating
  const title = state.spectating ? '退出旁观' : '要离开房间吗？'
  const back = () => state.openModal('online')
  const description = state.spectating
    ? '你正在以旁观身份观看这局，退出旁观不会影响对局，之后也可以随时回来观看。'
    : playing
      ? '对局正在进行中哦。现在离开会被判定为逃跑，本局将立即结束，并影响双方的积分。'
      : '当前不在对局中，离开不会记为逃跑，你的座位会立即释放，之后可以重新加入。'

  return (
    <ModalShell title={title} subtitle={playing ? '请再确认一下' : undefined} onClose={back}>
      <div className={`leave-notice${playing ? ' danger' : ''}`}>
        <span className="leave-icon">{playing ? '⚠' : '◆'}</span>
        <p>{description}</p>
      </div>
      {playing && (
        <p className="import-note">
          双人局：对方直接获胜。四人局：若你的队友仍在场，本局双方不计分；若队友已出局，则对方获胜。
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-green" onClick={back}>
          {playing ? '继续对局' : '取消'}
        </button>
        <button type="button" className="btn btn-orange" onClick={() => state.onlineLeave()}>
          {state.spectating ? '确认退出旁观' : playing ? '确认退出（逃跑）' : '确认退出'}
        </button>
      </div>
    </ModalShell>
  )
}


export function SwapModal() {
  const state = useJunqi()
  const request = state.swapRequest
  if (!request || state.mySeat === null) return null
  const isTarget = state.mySeat === request.to
  const isRequester = state.mySeat === request.from
  if (!isTarget && !isRequester) return null
  const fromName = state.roomSeats[request.from]?.name ?? SEAT_NAMES[request.from]
  const toName = state.roomSeats[request.to]?.name ?? SEAT_NAMES[request.to]

  return (
    <ModalShell
      title="换位请求"
      subtitle={`${fromName} 想与 ${toName} 交换座位（${SEAT_NAMES[request.from]} ↔ ${SEAT_NAMES[request.to]}）`}
      onClose={() => state.closeModal()}
    >
      {isTarget ? (
        <>
          <p className="import-note">
            同意后双方交换座位，已摆好的阵型与完成调度状态会一起迁移。
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-green" onClick={() => state.onlineSwapRespond(true)}>
              同意
            </button>
            <button
              type="button"
              className="btn btn-orange"
              onClick={() => state.onlineSwapRespond(false)}
            >
              拒绝
            </button>
          </div>
        </>
      ) : (
        <p className="import-note">已发出换位请求，等待对方回应…</p>
      )}
      <p className="import-note">换位只在对局开始前有效。</p>
    </ModalShell>
  )
}

export function DrawModal() {
  const state = useJunqi()
  const requester = state.drawRequester
  const [votes, setVotes] = useState<Record<Seat, boolean | null>>({
    0: null,
    1: null,
    2: null,
    3: null,
  })
  const [seconds, setSeconds] = useState(DRAW_SECONDS)
  const online = state.settings.mode === 'online'
  const drawDeadline = state.drawDeadline

  // 新的求和请求到来时重置投票与倒计时：渲染期按 requester 变化重置，避免在 effect 中同步 setState
  const [lastRequester, setLastRequester] = useState(requester)
  if (lastRequester !== requester) {
    setLastRequester(requester)
    setVotes({ 0: null, 1: null, 2: null, 3: null })
    setSeconds(DRAW_SECONDS)
  }

  useEffect(() => {
    if (requester === null) return
    const update = () => {
      if (online) {
        setSeconds(drawDeadline ? Math.max(0, Math.ceil((drawDeadline - Date.now()) / 1000)) : DRAW_SECONDS)
      } else {
        setSeconds((value) => (value > 0 ? value - 1 : 0))
      }
    }
    if (online) update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [requester, online, drawDeadline])

  // 本地热座没有服务端计时，15 秒内未提交则自动取消
  useEffect(() => {
    if (online || requester === null) return
    if (seconds > 0) return
    state.declineDraw('timeout')
  }, [online, requester, seconds, state])

  if (state.settings.mode === 'online') {
    if (requester === null || !state.game) return null
    const requesterName = state.profiles.find((item) => item.seat === requester)?.name ?? '玩家'
    const you = state.mySeat
    const isRequester = you === requester
    const youEliminated = you !== null && Boolean(state.game.eliminated[you])
    const myVote = you !== null ? state.onlineVotes[you] : null
    const voters = ([0, 1, 2, 3] as Seat[]).filter(
      (seat) => seat !== requester && !state.game?.eliminated[seat],
    )

    return (
      <ModalShell
        title="求和请求"
        subtitle={`${requesterName} 请求本局和棋，需要其余玩家全部同意（剩余 ${seconds}s）`}
        onClose={() => state.closeModal()}
        inertBackground={false}
      >
        <div className="layout-list">
          {voters.map((seat) => {
            const profile = state.profiles.find((item) => item.seat === seat)
            const vote = state.onlineVotes[seat]
            return (
              <div className="layout-row" key={seat}>
                <div className="layout-info">
                  <b>
                    {profile?.name ?? SEAT_NAMES[seat]}
                    {seat === you && <span className="seat-tag">你</span>}
                  </b>
                  <span>{SEAT_NAMES[seat]}</span>
                </div>
                <div className="layout-actions">
                  <span className={`seat-state ${vote === true ? 'done' : vote === false ? 'rejected' : ''}`}>
                    {vote === null ? '待回应' : vote ? '已同意' : '已拒绝'}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        {isRequester ? (
          <p className="import-note">已发出求和请求，等待其他玩家回应…</p>
        ) : you === null ? (
          <p className="import-note">你正在旁观，等待在场玩家确认求和。</p>
        ) : youEliminated ? (
          <p className="import-note">你已出局，本轮求和由仍在场的玩家决定。</p>
        ) : myVote !== null ? (
          <p className="import-note">{myVote ? '你已同意求和，等待其他玩家。' : '你已拒绝求和。'}</p>
        ) : (
          <div className="modal-actions">
            <button type="button" className="btn btn-green" onClick={() => state.onlineVote(true)}>
              同意
            </button>
            <button type="button" className="btn btn-orange" onClick={() => state.onlineVote(false)}>
              拒绝
            </button>
          </div>
        )}
        <p className="import-note">
          其余三家全部同意后本局判和；任意一家拒绝或 {DRAW_SECONDS} 秒内未全部确认则求和失败，恢复本回合剩余思考时间。
        </p>
      </ModalShell>
    )
  }

  if (requester === null || !state.game) return null

  const seats = ([0, 1, 2, 3] as Seat[]).filter(
    (seat) => seat !== requester && !state.game?.eliminated[seat],
  )
  const allDecided = seats.every((seat) => votes[seat] !== null)
  const approveAll = seats.every((seat) => votes[seat] === true)
  const requesterName = state.profiles.find((item) => item.seat === requester)?.name ?? '玩家'

  return (
    <ModalShell
      title="求和请求"
      subtitle={`${requesterName} 请求本局和棋，需要其余玩家同意（剩余 ${seconds}s）`}
      onClose={() => state.declineDraw()}
      inertBackground={false}
    >
      <div className="layout-list">
        {seats.map((seat) => {
          const profile = state.profiles.find((item) => item.seat === seat)
          const vote = votes[seat]
          return (
            <div className="layout-row" key={seat}>
              <div className="layout-info">
                <b>{profile?.name ?? SEAT_NAMES[seat]}</b>
                <span>{SEAT_NAMES[seat]}</span>
              </div>
              <div className="layout-actions">
                <button
                  type="button"
                  className={`btn btn-mini ${vote === true ? 'btn-green' : 'btn-ghost'}`}
                  onClick={() => setVotes((current) => ({ ...current, [seat]: true }))}
                >
                  同意
                </button>
                <button
                  type="button"
                  className={`btn btn-mini ${vote === false ? 'btn-orange' : 'btn-ghost'}`}
                  onClick={() => setVotes((current) => ({ ...current, [seat]: false }))}
                >
                  拒绝
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="btn btn-green"
          disabled={!allDecided}
          onClick={() => (approveAll ? state.acceptDraw() : state.declineDraw())}
        >
          提交结果
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.declineDraw()}>
          取消
        </button>
      </div>
      <p className="import-note">
        任意一家拒绝或 {DRAW_SECONDS} 秒内未提交则求和失败；单机模式下电脑默认同意。
      </p>
    </ModalShell>
  )
}

export function SaveLayoutModal() {
  const state = useJunqi()
  const seats: Seat[] = [0, 1, 2, 3]
  const online = state.settings.mode === 'online'
  // 调入的复盘没有原始布阵数据，改从首帧快照判断各家是否有阵型
  const initialBoard = state.replayOrigin === 'import' ? state.timeline[0]?.board : null

  return (
    <ModalShell
      title="保存布局"
      subtitle={
        online
          ? '联机模式下只能保存自己的阵型，文件会下载到本机并收录到布局管理'
          : '选择要保存的阵型，文件会下载到本机并收录到布局管理'
      }
      onClose={() => state.closeModal()}
    >
      <div className="layout-list">
        {seats.map((seat) => {
          const profile = state.profiles.find((item) => item.seat === seat)
          const otherOnline = online && seat !== state.mySeat
          const hasLayout =
            !otherOnline &&
            (initialBoard
              ? Object.values(initialBoard).some((piece) => piece?.owner === seat)
              : Object.keys(state.layouts[seat] ?? {}).length > 0)
          const isAi = state.settings.mode === 'ai' && seat !== HUMAN_SEAT
          return (
            <div className="layout-row" key={seat}>
              <div className="layout-info">
                <b>
                  {profile?.name ?? SEAT_NAMES[seat]}
                  {isAi ? ' · 电脑' : ''}
                </b>
                <span>
                  {SEAT_NAMES[seat]} · {otherOnline ? '联机中不可保存' : hasLayout ? '可保存' : '暂无布局'}
                </span>
              </div>
              <div className="layout-actions">
                <button
                  type="button"
                  className="btn btn-mini btn-green"
                  disabled={!hasLayout}
                  onClick={() => {
                    state.saveLayoutToFile(seat)
                    state.closeModal()
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </ModalShell>
  )
}

export function ResultModal() {
  const state = useJunqi()
  const winner = state.game?.winner
  if (winner === null || winner === undefined) return null
  // 胜负阵营按参战名单（roomParticipants / 本地 profiles）与 teams 判定，
  // 不依赖结算后座位是否仍被占用，避免胜方队友离开房间被误标为负方
  const participantSeats: Seat[] =
    state.settings.mode === 'online'
      ? state.roomParticipants.map((item) => item.seat)
      : ([0, 1, 2, 3] as Seat[])
  const teamSeats = winnerTeamSeats(participantSeats, state.game?.teams, winner)
  const replayNames = state.replayPlayerNames
  const resultPlayers =
    state.settings.mode === 'online'
      ? state.roomParticipants.length > 0
        ? state.roomParticipants.map((item) => ({ seat: item.seat, name: item.name }))
        : state.profiles
            .filter((profile) => state.roomSeats[profile.seat] !== null)
            .map((profile) => ({ seat: profile.seat, name: profile.name }))
      : ([0, 1, 2, 3] as Seat[]).map((seat) => ({
          seat,
          name: replayNames?.[seat] ?? state.profiles.find((profile) => profile.seat === seat)?.name ?? SEAT_NAMES[seat],
        }))
  const playerName = (seat: Seat) =>
    resultPlayers.find((item) => item.seat === seat)?.name ?? SEAT_NAMES[seat]
  const title =
    winner === 'draw'
      ? '本局和棋'
      : `${teamSeats.map((seat) => playerName(seat)).join('、')} 一方获胜`

  return (
    <ModalShell
      title={winner === 'draw' ? '和棋' : '对局结束'}
      subtitle={state.lastScoreNote ?? undefined}
      onClose={() => state.closeModal()}
      wide
    >
      <div className={`result-hero ${winner === 'draw' ? 'draw' : ''}`}>
        <div className="result-medal">{winner === 'draw' ? '和' : '胜'}</div>
        <h3>{title}</h3>
        <p>共 {state.game?.moveCount ?? 0} 步</p>
      </div>

      <div className="result-table">
        <div className="result-row head">
          <span>玩家</span>
          <span>阵营</span>
          <span>结果</span>
          <span>积分变化</span>
        </div>
        {resultPlayers.map((player) => {
          const score = state.lastScores?.[player.seat] ?? 0
          const isWinner = teamSeats.includes(player.seat)
          return (
            <div
              className={`result-row ${isWinner ? 'winner' : ''}`}
              key={player.seat}
            >
              <span className="result-player">
                <i className={`seat-swatch seat-swatch-${player.seat}`} />
                {player.name}
              </span>
              <span>{teamSeats.length ? (isWinner ? '胜方' : '负方') : '—'}</span>
              <span>{winner === 'draw' ? '和棋' : isWinner ? '胜利' : '失败'}</span>
              <span className={`score-delta ${score > 0 ? 'plus' : score < 0 ? 'minus' : ''}`}>
                {score > 0 ? `+${score}` : score}
              </span>
            </div>
          )
        })}
      </div>

      <div className="modal-actions">
        {state.settings.mode === 'online' ? (
          state.mySeat !== null && (
            <button
              type="button"
              className="btn btn-orange"
              disabled={state.restartVotes[state.mySeat]}
              onClick={() => state.onlineRestart()}
            >
              {state.restartVotes[state.mySeat] ? '已准备新局' : '准备新局'}
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn btn-orange"
            onClick={() => {
              state.newGame()
              state.closeModal()
            }}
          >
            再来一局
          </button>
        )}
        <button type="button" className="btn btn-green" onClick={() => state.startReplay()}>
          查看复盘
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.exportReplay()}>
          保存复盘
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => state.openModal('replays')}
        >
          最近对局
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
          关闭
        </button>
      </div>
    </ModalShell>
  )
}

export function ImportModal({ mode }: { mode: 'layout' | 'replay' }) {
  const state = useJunqi()
  const inputRef = useRef<HTMLInputElement>(null)
  const isLayout = mode === 'layout'

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0]
    if (file) void state.importFile(file, mode)
  }

  const openPicker = () => inputRef.current?.click()

  return (
    <ModalShell
      title={isLayout ? '调入布局' : '调入复盘'}
      subtitle={
        isLayout
          ? '仅支持本作导出的布局文件（kind: layout），应用到当前布阵方'
          : '仅支持此前对局导出的复盘文件（kind: replay），单文件不超过 8MB、时间线不超过 5000 帧'
      }
      onClose={() => state.closeModal()}
    >
      <div
        className="import-drop"
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openPicker()
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          handleFiles(event.dataTransfer.files)
        }}
        onClick={openPicker}
        role="button"
        tabIndex={0}
      >
        <div className="import-icon">⇩</div>
        <b>点击选择，或把文件拖到这里</b>
        <span>{isLayout ? '布局文件（kind: layout）' : '复盘文件（kind: replay）'}</span>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            handleFiles(event.target.files)
            event.target.value = ''
          }}
        />
      </div>
      <div className="import-actions">
        {isLayout ? (
          <button type="button" className="btn btn-orange" onClick={() => state.saveLayoutToFile()}>
            导出当前布阵
          </button>
        ) : (
          state.stage === 'end' &&
          state.timeline.length > 1 && (
            <button type="button" className="btn btn-green" onClick={() => state.exportReplay()}>
              导出当前复盘
            </button>
          )
        )}
        <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
          取消
        </button>
      </div>
      <p className="import-note">
        {isLayout
          ? '布局文件按相对坐标保存，可应用到任意一家。'
          : '复盘只包含已经结束的历史对局，调入后可逐步查看，返回时回到布阵阶段。'}
      </p>
    </ModalShell>
  )
}

function ResumeModal() {
  const state = useJunqi()
  const saved = state.resumeCandidate
  const shared = state.resumeShared
  if (!saved && !shared) return null
  const modeLabel = (save: typeof saved & object) =>
    save.mode === 'ai' ? '单机对战' : '本地四人热座'
  const turnLine = (save: typeof saved & object) => {
    const turnName =
      state.profiles.find((item) => item.seat === save.game.turn)?.name ??
      SEAT_NAMES[save.game.turn]
    const remaining = Math.max(0, Math.ceil(save.turnRemainingMs / 1000))
    return `已走 ${save.game.moveCount} 步 · 轮到 ${turnName}${
      save.paused ? ' · 已暂停' : ` · 剩余 ${remaining}s`
    }`
  }
  const timeText = (save: typeof saved & object) => {
    const savedAt = new Date(save.savedAt)
    const pad = (value: number) => String(value).padStart(2, '0')
    return Number.isNaN(savedAt.getTime())
      ? '—'
      : `${savedAt.getMonth() + 1}月${savedAt.getDate()}日 ${pad(savedAt.getHours())}:${pad(
          savedAt.getMinutes(),
        )}`
  }

  if (shared) {
    const own = saved && saved.instanceId !== shared.instanceId ? saved : null
    return (
      <ModalShell
        title="检测到其他标签页的存档"
        subtitle={
          own
            ? '本标签页与其他标签页都有未完成的本地对局，请选择要继续上局还是载入最近存档'
            : '检测到其他标签页保存的未完成对局，请选择是否载入'
        }
        closable={false}
        onClose={() => {}}
      >
        {own && (
          <div className="resume-summary">
            <div className="resume-row">
              <span>本标签页上局</span>
              <b>
                {modeLabel(own)} · {turnLine(own)}
              </b>
            </div>
            <div className="resume-row">
              <span>本页保存时间</span>
              <b>{timeText(own)}</b>
            </div>
          </div>
        )}
        <div className="resume-summary">
          <div className="resume-row">
            <span>其他标签页存档</span>
            <b>
              {modeLabel(shared)} · {turnLine(shared)}
            </b>
          </div>
          <div className="resume-row">
            <span>最近保存时间</span>
            <b>{timeText(shared)}</b>
          </div>
        </div>
        <p className="import-note">
          两个标签页的自动存档不会互相覆盖到本标签页的备用存档。请选择要恢复的对局；放弃本标签页上局不会删除其他标签页写入的公共存档。
        </p>
        <div className="modal-actions">
          {own && (
            <button type="button" className="btn btn-gold" onClick={() => state.continueSavedGame()}>
              继续本标签页上局
            </button>
          )}
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => state.continueSharedSavedGame()}
          >
            载入其他标签页存档
          </button>
          <button type="button" className="btn btn-orange" onClick={() => state.abandonSavedGame()}>
            {own ? '放弃本标签页上局并新开一局' : '留在当前布阵'}
          </button>
        </div>
      </ModalShell>
    )
  }

  if (!saved) return null
  return (
    <ModalShell
      title="继续上局"
      subtitle="检测到一局尚未完成的本地对局"
      closable={false}
      onClose={() => {}}
    >
      <div className="resume-summary">
        <div className="resume-row">
          <span>对战模式</span>
          <b>{modeLabel(saved)}</b>
        </div>
        <div className="resume-row">
          <span>对局进度</span>
          <b>{turnLine(saved)}</b>
        </div>
        <div className="resume-row">
          <span>保存时间</span>
          <b>{timeText(saved)}</b>
        </div>
      </div>
      <p className="import-note">
        继续上局会恢复棋盘、回合、时间线、复盘事件与标记；放弃后将删除这局存档并留在当前布阵界面。
      </p>
      <div className="modal-actions">
        <button type="button" className="btn btn-gold" onClick={() => state.continueSavedGame()}>
          继续上局
        </button>
        <button type="button" className="btn btn-orange" onClick={() => state.abandonSavedGame()}>
          放弃并新开一局
        </button>
      </div>
    </ModalShell>
  )
}

const formatReplayTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

export function ReplayLibraryModal() {
  const state = useJunqi()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  // 重命名取消 / 保存后把焦点还给该行的「重命名」触发按钮，避免焦点丢失到 body
  const renameTriggerRefs = useRef(new Map<string, HTMLButtonElement>())
  const pendingRenameFocusRef = useRef<string | null>(null)
  const archive = state.replayArchive

  useEffect(() => {
    if (editingId !== null) return
    const pending = pendingRenameFocusRef.current
    if (!pending) return
    pendingRenameFocusRef.current = null
    renameTriggerRefs.current.get(pending)?.focus({ preventScroll: true })
  }, [editingId])

  const startRename = (id: string, name: string) => {
    setConfirmDeleteId(null)
    setEditingId(id)
    setDraftName(name)
  }
  const commitRename = () => {
    if (editingId === null) return
    const next = draftName.trim()
    if (next) {
      state.renameReplayById(editingId, next)
      pendingRenameFocusRef.current = editingId
    }
    setEditingId(null)
  }
  const cancelRename = () => {
    if (editingId !== null) pendingRenameFocusRef.current = editingId
    setEditingId(null)
  }

  return (
    <ModalShell
      title="最近对局"
      subtitle={`自动保留最近 ${REPLAY_ARCHIVE_LIMIT} 局，收藏的对局不会被自动淘汰`}
      onClose={() => state.closeModal()}
      wide
    >
      {archive.length === 0 ? (
        <div className="replay-empty">
          <b>暂无最近对局</b>
          <span>完成一局单机、热座或联机对战后会自动收录到这里，也可以把导入的复盘手动收录。</span>
        </div>
      ) : (
        <div className="replay-list">
          {archive.map((entry) => {
            const editing = editingId === entry.id
            const confirming = confirmDeleteId === entry.id
            const current = state.currentReplayId === entry.id
            const playerNames = entry.playerNames
              .map((name) => name.trim())
              .filter(Boolean)
            return (
              <div
                className={`replay-row${entry.favorite ? ' favorite' : ''}${current ? ' current' : ''}`}
                key={entry.id}
                data-replay-id={entry.id}
              >
                <button
                  type="button"
                  className={`replay-star${entry.favorite ? ' active' : ''}`}
                  aria-label={entry.favorite ? '取消收藏' : '收藏'}
                  aria-pressed={entry.favorite}
                  title={entry.favorite ? '取消收藏' : '收藏'}
                  onClick={() => state.toggleReplayFavorite(entry.id)}
                >
                  {entry.favorite ? '★' : '☆'}
                </button>
                <div className="replay-row-main">
                  {editing ? (
                    <div className="replay-rename">
                      <input
                        aria-label="对局名称"
                        value={draftName}
                        maxLength={maxLengthForGraphemes(REPLAY_NAME_MAX_LENGTH)}
                        autoFocus
                        onChange={(event) =>
                          setDraftName(truncateGrapheme(event.target.value, REPLAY_NAME_MAX_LENGTH))
                        }
                        onKeyDown={(event) => {
                          if (isCompositionEnter(event)) return
                          if (event.key === 'Enter') commitRename()
                          if (event.key === 'Escape') {
                            if (isCompositionKey(event)) return
                            cancelRename()
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-mini btn-green"
                        disabled={!draftName.trim()}
                        onClick={commitRename}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="btn btn-mini btn-ghost"
                        onClick={cancelRename}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <div className="replay-row-title">
                      <b className="replay-name">{entry.name}</b>
                      <span className="replay-mode">{replayModeLabel(entry.mode)}</span>
                      {current && <span className="replay-current-tag">当前</span>}
                    </div>
                  )}
                  <div className="replay-meta">
                    <span className="replay-players">
                      {playerNames.length > 0 ? playerNames.join('、') : '未知玩家'}
                    </span>
                    <span>{formatReplayTime(entry.createdAt)}</span>
                    <span>{entry.moveCount} 步</span>
                    <span className="replay-result">{replayWinnerText(entry)}</span>
                  </div>
                </div>
                {!editing && (
                  <div className="replay-row-actions">
                    {confirming ? (
                      <>
                        <span className="replay-confirm-text">确认删除？</span>
                        <button
                          type="button"
                          className="btn btn-mini btn-orange"
                          onClick={() => {
                            state.deleteReplay(entry.id)
                            setConfirmDeleteId(null)
                          }}
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          className="btn btn-mini btn-ghost"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-mini btn-green"
                          onClick={() => state.openArchivedReplay(entry.id)}
                        >
                          打开复盘
                        </button>
                        <button
                          type="button"
                          className="btn btn-mini btn-ghost"
                          ref={(node) => {
                            if (node) renameTriggerRefs.current.set(entry.id, node)
                            else renameTriggerRefs.current.delete(entry.id)
                          }}
                          onClick={() => startRename(entry.id, entry.name)}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          className="btn btn-mini btn-ghost"
                          onClick={() => state.exportReplayById(entry.id)}
                        >
                          导出
                        </button>
                        <button
                          type="button"
                          className="btn btn-mini btn-ghost replay-delete"
                          onClick={() => {
                            setEditingId(null)
                            setConfirmDeleteId(entry.id)
                          }}
                        >
                          删除
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      <div className="import-actions replay-modal-foot">
        {state.stage === 'end' &&
          state.timeline.length > 1 &&
          !(
            state.currentReplayId &&
            state.replayArchive.some((item) => item.id === state.currentReplayId)
          ) && (
            <button
              type="button"
              className="btn btn-green"
              onClick={() => state.saveCurrentReplayToLibrary()}
            >
              收录当前复盘
            </button>
          )}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => state.openModal('importReplay')}
        >
          调入复盘
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.closeModal()}>
          关闭
        </button>
      </div>
    </ModalShell>
  )
}

export function Modals() {
  const modal = useJunqi((state) => state.modal)
  if (modal === 'none') return null
  if (modal === 'resume') return <ResumeModal />
  if (modal === 'settings') return <SettingsModal />
  if (modal === 'help') return <HelpModal />
  if (modal === 'layouts') return <LayoutsModal />
  if (modal === 'replays') return <ReplayLibraryModal />
  if (modal === 'saveLayout') return <SaveLayoutModal />
  if (modal === 'draw') return <DrawModal />
  if (modal === 'swap') return <SwapModal />
  if (modal === 'leave') return <LeaveRoomModal />
  if (modal === 'online') return <OnlineModal />
  if (modal === 'result') return <ResultModal />
  if (modal === 'importLayout') return <ImportModal mode="layout" />
  if (modal === 'importReplay') return <ImportModal mode="replay" />
  return null
}
