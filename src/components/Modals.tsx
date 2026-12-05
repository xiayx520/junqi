import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { levelForScore, winRate } from '../game/levels'
import { SEAT_NAMES } from '../game/pieces'
import type { Seat, VisibilityMode } from '../game/types'
import { useJunqi } from '../store/gameStore'

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  wide,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className={`modal ${wide ? 'modal-wide' : ''}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

function NameEditor({ seat, name }: { seat: Seat; name: string }) {
  const updateName = useJunqi((state) => state.updateName)
  const [value, setValue] = useState(name)

  useEffect(() => {
    setValue(name)
  }, [name])

  return (
    <div className="name-editor">
      <span className="name-seat">{SEAT_NAMES[seat]}</span>
      <input
        value={value}
        maxLength={8}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (!value.trim()) {
            setValue(name)
            return
          }
          updateName(seat, value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        }}
      />
    </div>
  )
}

export function SettingsModal() {
  const state = useJunqi()
  const [confirmReset, setConfirmReset] = useState(false)

  const visibilityOptions: Array<{ value: VisibilityMode; title: string; desc: string }> = [
    { value: 'open', title: '全明', desc: '四家棋子全部可见，适合学习规则与同屏观战。' },
    { value: 'partner', title: '双明', desc: '自己与对家可见，左右两家为暗子。' },
    { value: 'dark', title: '四暗', desc: '只看见自己的棋，回合之间会出现交接幕布。' },
  ]

  return (
    <ModalShell
      title="设置"
      subtitle="所有设置自动保存在本机浏览器"
      onClose={() => state.closeModal()}
    >
      <section className="settings-section">
        <h3>对战模式</h3>
        <div className="option-row">
          <button
            type="button"
            className={`option-card ${state.settings.mode === 'hotseat' ? 'active' : ''}`}
            onClick={() => state.setSettings({ mode: 'hotseat' })}
          >
            <b>四人热座</b>
            <span>四位玩家轮流使用同一台设备，切换玩家时显示交接幕布。</span>
          </button>
          <button
            type="button"
            className={`option-card ${state.settings.mode === 'ai' ? 'active' : ''}`}
            onClick={() => state.setSettings({ mode: 'ai' })}
          >
            <b>单机对战</b>
            <span>你执下方，其余三方由电脑控制；电脑只使用自己可见的信息决策。</span>
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3>明暗模式</h3>
        <div className="option-row">
          {visibilityOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`option-card ${state.settings.visibility === option.value ? 'active' : ''}`}
              onClick={() => state.setSettings({ visibility: option.value })}
            >
              <b>{option.title}</b>
              <span>{option.desc}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3>棋子文字</h3>
        <div className="segmented">
          <button
            type="button"
            className={state.settings.wordMode === 'two' ? 'active' : ''}
            onClick={() => state.setSettings({ wordMode: 'two' })}
          >
            双字模式
          </button>
          <button
            type="button"
            className={state.settings.wordMode === 'one' ? 'active' : ''}
            onClick={() => state.setSettings({ wordMode: 'one' })}
          >
            单字模式
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3>声效与视角</h3>
        <div className="toggle-row">
          <button
            type="button"
            className={`toggle ${state.settings.sound ? 'on' : ''}`}
            onClick={() => state.setSettings({ sound: !state.settings.sound })}
          >
            <span className="knob" />
            音效
          </button>
          <button
            type="button"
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
              return
            }
            state.resetStats()
            setConfirmReset(false)
          }}
        >
          {confirmReset ? '再次点击确认重置' : '重置全部战绩'}
        </button>
      </section>
    </ModalShell>
  )
}

export function HelpModal() {
  const state = useJunqi()
  return (
    <ModalShell
      title="四国军棋 · 规则速查"
      subtitle="四人分占四角，对家结盟；下 → 右 → 上 → 左轮流行棋"
      onClose={() => state.closeModal()}
      wide
    >
      <div className="help-grid">
        <section>
          <h3>棋盘</h3>
          <p>
            全盘 129 个落点：每家 30 个（23 兵站、5 行营、2 大本营），中央九宫 9 个兵站。
            行营与周围八个方向都相通，是安全岛。
          </p>
          <h3>铁路</h3>
          <p>
            每家前沿与两条边线是铁路，中央九宫三横三竖，四个外角由弧形铁路连接相邻两家。
            普通棋子只能直行或经过一次弧线，不能拐直角弯；工兵可以在整张铁路网上连续转弯。
          </p>
          <h3>布阵</h3>
          <ul>
            <li>25 枚棋子填满除行营外的 25 个兵站。</li>
            <li>军旗只能放在两个大本营之一。</li>
            <li>地雷只能放在最后两排，炸弹不能放在第一排。</li>
          </ul>
        </section>
        <section>
          <h3>吃子</h3>
          <p>
            司令 &gt; 军长 &gt; 师长 &gt; 旅长 &gt; 团长 &gt; 营长 &gt; 连长 &gt; 排长 &gt; 工兵。
            同级同归于尽；炸弹与任何棋子同归于尽；工兵挖雷，其他棋子碰雷阵亡。
            行营中的棋子不能被攻击，大本营中的棋子不能再移动。
          </p>
          <h3>胜负</h3>
          <ul>
            <li>每回合思考时间 30 秒，超时自动跳过并计入跳过/超时次数。</li>
            <li>军旗被夺、无棋可走、投降，或跳过/超时累计 5 次，该家判负并撤走棋子；队友继续作战。</li>
            <li>一队两家都出局，最后幸存的一队获胜。</li>
            <li>任意玩家可请求求和，其余三家全部同意则本局和棋；单机模式电脑默认同意。</li>
            <li>四家合计连续 70 步没有吃子，判和棋。</li>
            <li>司令阵亡后，该方军旗位置对所有人亮明。</li>
          </ul>
          <h3>计分</h3>
          <p>
            四国大战胜方每人 +2，负方 -2；和棋不计分。不足 40 步结束，胜方不得分。
            级别随累计积分提升：小兵、副班长、正班长……直至司令。
          </p>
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

export function LayoutsModal() {
  const state = useJunqi()
  const [name, setName] = useState('')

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
          onChange={(event) => setName(event.target.value)}
          placeholder="给当前阵型起个名字"
          maxLength={12}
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
        {state.savedLayouts.length === 0 && (
          <div className="empty-state">还没有保存的阵型。布阵时点击“保存当前布阵”即可收录。</div>
        )}
        {state.savedLayouts.map((saved) => (
          <div className="layout-row" key={saved.id}>
            <div className="layout-info">
              <b>{saved.name}</b>
              <span>
                {SEAT_NAMES[saved.seat]} · {new Date(saved.createdAt).toLocaleString()}
              </span>
            </div>
            <div className="layout-actions">
              <button
                type="button"
                className="btn btn-mini btn-green"
                disabled={state.stage !== 'setup'}
                onClick={() => state.applySavedLayout(saved.id)}
              >
                应用
              </button>
              <button
                type="button"
                className="btn btn-mini btn-ghost"
                onClick={() => state.deleteSavedLayout(saved.id)}
              >
                删除
              </button>
            </div>
          </div>
        ))}
      </div>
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

  useEffect(() => {
    setVotes({ 0: null, 1: null, 2: null, 3: null })
  }, [requester])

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
      subtitle={`${requesterName} 请求本局和棋，需要其余玩家同意`}
      onClose={() => state.declineDraw()}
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
      <p className="import-note">任意一家拒绝则求和失败；单机模式下电脑默认同意。</p>
    </ModalShell>
  )
}

export function SaveLayoutModal() {
  const state = useJunqi()
  const seats: Seat[] = [0, 1, 2, 3]
  // 调入的复盘没有原始布阵数据，改从首帧快照判断各家是否有阵型
  const initialBoard = state.replayOrigin === 'import' ? state.timeline[0]?.board : null

  return (
    <ModalShell
      title="保存布局"
      subtitle="选择要保存的阵型，文件会下载到本机并收录到布局管理"
      onClose={() => state.closeModal()}
    >
      <div className="layout-list">
        {seats.map((seat) => {
          const profile = state.profiles.find((item) => item.seat === seat)
          const hasLayout = initialBoard
            ? Object.values(initialBoard).some((piece) => piece?.owner === seat)
            : Object.keys(state.layouts[seat] ?? {}).length > 0
          const isAi = state.settings.mode === 'ai' && seat !== HUMAN_SEAT
          return (
            <div className="layout-row" key={seat}>
              <div className="layout-info">
                <b>
                  {profile?.name ?? SEAT_NAMES[seat]}
                  {isAi ? ' · 电脑' : ''}
                </b>
                <span>
                  {SEAT_NAMES[seat]} · {hasLayout ? '可保存' : '暂无布局'}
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
  const teamSeats = winner === 'draw' ? [] : winner === 0 ? [0, 2] : [1, 3]
  const title =
    winner === 'draw'
      ? '本局和棋'
      : `${state.profiles[teamSeats[0] as Seat]?.name}、${state.profiles[teamSeats[1] as Seat]?.name} 一方获胜`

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
        {state.profiles.map((profile) => {
          const score = state.lastScores?.[profile.seat] ?? 0
          const isWinner = teamSeats.includes(profile.seat)
          return (
            <div
              className={`result-row ${isWinner ? 'winner' : ''}`}
              key={profile.seat}
            >
              <span className="result-player">
                <i className={`seat-swatch seat-swatch-${profile.seat}`} />
                {profile.name}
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
        <button type="button" className="btn btn-green" onClick={() => state.startReplay()}>
          查看复盘
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => state.exportReplay()}>
          保存复盘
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

  return (
    <ModalShell
      title={isLayout ? '调入布局' : '调入复盘'}
      subtitle={
        isLayout
          ? '仅支持本作导出的布局文件（kind: layout），应用到当前布阵方'
          : '仅支持此前对局导出的复盘文件（kind: replay）'
      }
      onClose={() => state.closeModal()}
    >
      <div
        className="import-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          handleFiles(event.dataTransfer.files)
        }}
        onClick={() => inputRef.current?.click()}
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

export function Modals() {
  const modal = useJunqi((state) => state.modal)
  if (modal === 'none') return null
  if (modal === 'settings') return <SettingsModal />
  if (modal === 'help') return <HelpModal />
  if (modal === 'layouts') return <LayoutsModal />
  if (modal === 'saveLayout') return <SaveLayoutModal />
  if (modal === 'draw') return <DrawModal />
  if (modal === 'result') return <ResultModal />
  if (modal === 'importLayout') return <ImportModal mode="layout" />
  if (modal === 'importReplay') return <ImportModal mode="replay" />
  return null
}
