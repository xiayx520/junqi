import { memo } from 'react'
import { useJunqi } from '../store/gameStore'
import { TurnClock } from './TurnClock'

const visibilityLabel = { open: '全明', partner: '双明', dark: '四暗' } as const

export const TopBar = memo(function TopBar() {
  const visibility = useJunqi((state) => state.settings.visibility)
  const mode = useJunqi((state) => state.settings.mode)
  const spectating = useJunqi((state) => state.spectating)
  const roomStatus = useJunqi((state) => state.roomStatus)
  const roomDuel = useJunqi((state) => state.roomDuel)
  const stage = useJunqi((state) => state.stage)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const roomId = useJunqi((state) => state.roomId)
  const openModal = useJunqi((state) => state.openModal)
  const paused = useJunqi((state) => state.paused)
  const handoff = useJunqi((state) => state.handoff)
  const modal = useJunqi((state) => state.modal)
  const game = useJunqi((state) => state.game)
  const togglePause = useJunqi((state) => state.togglePause)
  const canPause =
    mode !== 'online' &&
    stage === 'play' &&
    replayIndex === null &&
    !handoff &&
    modal === 'none' &&
    game !== null &&
    game.winner === null

  return (
    <div className="topbar">
      <div className="title-group">
        <svg className="game-mark" viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="14" fill="#263317" stroke="#b9c477" strokeWidth="1.6" />
          <path d="M16 3 A13 13 0 0 1 29 16 L16 16 Z" fill="#d8812c" />
          <path d="M29 16 A13 13 0 0 1 16 29 L16 16 Z" fill="#3f83bd" />
          <path d="M16 29 A13 13 0 0 1 3 16 L16 16 Z" fill="#74439b" />
          <path d="M3 16 A13 13 0 0 1 16 3 L16 16 Z" fill="#6f9f39" />
          <circle cx="16" cy="16" r="4.4" fill="#f0dfaa" stroke="#6d5725" strokeWidth="1" />
          <path d="M16 12.5 L17.2 15 L20 15.6 L17.9 17.5 L18.4 20.2 L16 19 L13.6 20.2 L14.1 17.5 L12 15.6 L14.8 15 Z" fill="#8c6a22" />
        </svg>
        <span className="game-title">四国军棋</span>
        <span className="game-subtitle">角色版 2.1.112.8</span>
      </div>

      <div className="topbar-center">
        <span className={`mode-chip mode-${visibility}`}>
          {visibilityLabel[visibility]}
        </span>
        <span className="mode-chip subtle">
          {mode === 'online'
            ? spectating
              ? '联机旁观'
              : roomStatus === 'setup'
                ? '联机布阵'
                : roomStatus === 'end'
                  ? '联机结算'
                  : roomStatus === 'play'
                    ? roomDuel
                      ? '联机双人'
                      : '联机对战'
                    : '联机未连接'
            : stage === 'setup'
              ? mode === 'ai'
                ? '单机布阵'
                : '布阵阶段'
              : replayIndex !== null
                ? '复盘'
                : mode === 'ai'
                  ? '单机对战'
                  : '本地四人'}
        </span>
        {mode === 'online' && roomId && (
          <span className="mode-chip room-chip">房间 {roomId}</span>
        )}
        <TurnClock />
        {canPause && (
          <button
            type="button"
            className={`pause-chip${paused ? ' is-paused' : ''}`}
            onClick={togglePause}
            title={paused ? '恢复回合计时与电脑思考' : '暂停回合计时与电脑思考'}
          >
            {paused ? '继续对局' : '暂停'}
          </button>
        )}
      </div>

      <div className="topbar-actions">
        <button
          type="button"
          className="top-btn"
          aria-label={mode === 'online' && roomId ? '联机房间' : '联机大厅'}
          onClick={() => openModal('online')}
        >
          <span className="top-btn-long">{mode === 'online' && roomId ? '联机房间' : '联机大厅'}</span>
          <span className="top-btn-short">联机</span>
        </button>
        <button
          type="button"
          className="top-btn"
          aria-label="最近对局"
          onClick={() => openModal('replays')}
        >
          <span className="top-btn-long">最近对局</span>
          <span className="top-btn-short">最近</span>
        </button>
        <button
          type="button"
          className="top-btn"
          aria-label="布局管理"
          onClick={() => openModal('layouts')}
        >
          <span className="top-btn-long">布局管理</span>
          <span className="top-btn-short">布局</span>
        </button>
        <button type="button" className="top-btn" onClick={() => openModal('settings')}>
          设置
        </button>
        <button type="button" className="top-btn" onClick={() => openModal('help')}>
          帮助
        </button>
      </div>
    </div>
  )
})