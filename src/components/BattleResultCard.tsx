import { useEffect, useState } from 'react'
import { HUMAN_SEAT } from '../game/ai'
import { buildBattleResult, type BattleResult } from '../game/publicView'
import type { Seat } from '../game/types'
import { useJunqi } from '../store/gameStore'

// 实时走子后的短暂战斗结果卡：只读取当前视角可见的棋种，复盘 / 交接 / 结算不补弹
export function BattleResultCard() {
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const handoff = useJunqi((state) => state.handoff)
  const mySeat = useJunqi((state) => state.mySeat)
  const mode = useJunqi((state) => state.settings.mode)
  const visibility = useJunqi((state) => state.settings.visibility)
  const battleResultCard = useJunqi((state) => state.settings.battleResultCard)
  const battleRuleHints = useJunqi((state) => state.settings.battleRuleHints)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const battleFxLevel = useJunqi((state) => state.settings.battleFxLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)

  const recordIndex = game?.record?.index ?? 0
  const live =
    stage === 'play' && replayIndex === null && handoff === null && game?.winner == null
  const [visible, setVisible] = useState<BattleResult | null>(null)
  const [trackedRecordIndex, setTrackedRecordIndex] = useState(recordIndex)
  const [trackedLive, setTrackedLive] = useState(live)

  // 渲染期同步派生状态：只有实时对局出现新走子才弹出结果卡，交接 / 复盘 / 回放不补弹
  if (trackedRecordIndex !== recordIndex) {
    setTrackedRecordIndex(recordIndex)
    const record = game?.record ?? null
    if (live && game && record && battleResultCard) {
      const viewerSeat: Seat | null =
        mode === 'ai' ? HUMAN_SEAT : mode === 'online' ? mySeat : game.turn
      setVisible(
        buildBattleResult(record, game.board, {
          viewerSeat,
          visibility,
          revealedFlags: game.revealedFlags,
          eliminated: game.eliminated,
          teams: game.teams,
          publicOnly: mode === 'online' && mySeat === null && game.winner == null,
        }),
      )
    } else {
      setVisible(null)
    }
  }
  if (trackedLive !== live) {
    setTrackedLive(live)
    if (!live) setVisible(null)
  }

  const duration =
    animationLevel === 'reduced' || battleFxLevel === 'simple' || lowPerformanceMode
      ? 1200
      : 1600

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => setVisible(null), duration)
    return () => window.clearTimeout(timer)
  }, [visible, duration])

  if (!visible || !live || !battleResultCard) return null

  return (
    <div
      key={visible.key}
      className={`battle-result-card tone-${visible.tone}`}
      role="status"
      aria-live="polite"
    >
      <div className="battle-result-title">{visible.title}</div>
      {visible.detail && <div className="battle-result-detail">{visible.detail}</div>}
      {battleRuleHints && visible.ruleHint && (
        <div className="battle-result-hint">{visible.ruleHint}</div>
      )}
    </div>
  )
}