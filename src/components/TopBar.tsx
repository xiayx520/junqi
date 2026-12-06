import { useJunqi } from '../store/gameStore'
import { TurnClock } from './TurnClock'

const visibilityLabel = { open: '全明', partner: '双明', dark: '四暗' } as const

export function TopBar() {
  const state = useJunqi()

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
        <span className={`mode-chip mode-${state.settings.visibility}`}>
          {visibilityLabel[state.settings.visibility]}
        </span>
        <span className="mode-chip subtle">
          {state.settings.mode === 'online'
            ? state.spectating
              ? '联机旁观'
              : state.roomStatus === 'setup'
                ? '联机布阵'
                : state.roomStatus === 'end'
                  ? '联机结算'
                  : state.roomStatus === 'play'
                    ? state.roomDuel
                      ? '联机双人'
                      : '联机对战'
                    : '联机未连接'
            : state.stage === 'setup'
              ? state.settings.mode === 'ai'
                ? '单机布阵'
                : '布阵阶段'
              : state.replayIndex !== null
                ? '复盘'
                : state.settings.mode === 'ai'
                  ? '单机对战'
                  : '本地四人'}
        </span>
        {state.settings.mode === 'online' && state.roomId && (
          <span className="mode-chip room-chip">房间 {state.roomId}</span>
        )}
        <TurnClock />
      </div>

      <div className="topbar-actions">
        <button type="button" className="top-btn" onClick={() => state.openModal('online')}>
          {state.settings.mode === 'online' && state.roomId ? '联机房间' : '联机大厅'}
        </button>
        <button type="button" className="top-btn" onClick={() => state.openModal('layouts')}>
          布局管理
        </button>
        <button type="button" className="top-btn" onClick={() => state.openModal('settings')}>
          设置
        </button>
        <button type="button" className="top-btn" onClick={() => state.openModal('help')}>
          帮助
        </button>
        <div className="window-controls" aria-hidden="true">
          <button type="button" onClick={() => state.showToast('最小化按钮仅为界面还原')}>
            –
          </button>
          <button type="button" onClick={() => state.showToast('最大化按钮仅为界面还原')}>
            ▢
          </button>
          <button
            type="button"
            className="close"
            onClick={() => state.showToast('这是本地演示版，请直接关闭浏览器标签页')}
          >
            ×
          </button>
        </div>
      </div>
    </div>
  )
}
