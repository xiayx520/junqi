import { useEffect, useMemo, useRef, useState } from 'react'
import { CHARACTERS } from '../content/characters'
import { pickDialogue } from '../content/dialogues'
import { HUMAN_SEAT } from '../game/ai'
import { deriveDialogueCandidates } from '../game/publicView'
import type { Seat } from '../game/types'
import { useJunqi } from '../store/gameStore'

const COOLDOWN_MS = 8000
const BUBBLE_MS = 2200

interface BubbleState {
  id: number
  seat: Seat
  text: string
}

export function DialogueLayer({ mobile = false }: { mobile?: boolean }) {
  const enabled = useJunqi((state) => state.settings.characterDialogue)
  const mode = useJunqi((state) => state.settings.mode)
  const stage = useJunqi((state) => state.stage)
  const game = useJunqi((state) => state.game)
  const handoff = useJunqi((state) => state.handoff)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const autoPlay = useJunqi((state) => state.autoPlay)
  const modal = useJunqi((state) => state.modal)
  const turnStartedAt = useJunqi((state) => state.turnStartedAt)
  const drawRequester = useJunqi((state) => state.drawRequester)
  const perspective = useJunqi((state) => state.perspective)
  const mySeat = useJunqi((state) => state.mySeat)
  const roomId = useJunqi((state) => state.roomId)

  const seenRef = useRef<Set<string>>(new Set())
  const cooldownRef = useRef<Partial<Record<Seat, number>>>({})
  const lastTextRef = useRef<Partial<Record<Seat, string>>>({})
  const serialRef = useRef(0)
  const sessionRef = useRef<string>('')
  const [bubble, setBubble] = useState<BubbleState | null>(null)

  const viewerSeat: Seat | null = mode === 'ai' ? HUMAN_SEAT : mode === 'online' ? mySeat : perspective
  const candidates = useMemo(
    () =>
      deriveDialogueCandidates({
        stage,
        game,
        handoff: handoff !== null,
        replayIndex,
        autoPlay,
        viewerSeat,
        turnStartedAt,
        drawRequester,
      }),
    [stage, game, handoff, replayIndex, autoPlay, viewerSeat, turnStartedAt, drawRequester],
  )
  const candidateKey = candidates.map((candidate) => candidate.key).join('|')

  // 新开一局或切换房间时清空已消费事件与冷却，避免跨局串词
  const sessionKey = `${roomId ?? 'local'}:${stage === 'setup' ? 'setup' : 'game'}`
  useEffect(() => {
    if (sessionRef.current === sessionKey) return
    sessionRef.current = sessionKey
    seenRef.current.clear()
    cooldownRef.current = {}
    setBubble(null)
  }, [sessionKey])

  useEffect(() => {
    if (!enabled) {
      candidates.forEach((candidate) => seenRef.current.add(candidate.key))
      return
    }

    if (stage === 'setup' || !game || handoff || replayIndex !== null || autoPlay) {
      return
    }
    // 设置弹窗、结算弹窗打开时先压住气泡，关闭后再补播当前事件
    if (modal !== 'none' || bubble !== null) return

    const unseen = candidates.filter((candidate) => !seenRef.current.has(candidate.key))
    if (unseen.length === 0) return

    const now = Date.now()
    for (let index = 0; index < unseen.length; index += 1) {
      const candidate = unseen[index]
      if (seenRef.current.has(candidate.key)) continue
      const group = unseen.filter((item) => item.groupId === candidate.groupId)
      // 同一走子事件组最多出一条台词，避免双方刷屏
      group.forEach((item) => seenRef.current.add(item.key))
      const lastSpoken = cooldownRef.current[candidate.seat] ?? 0
      if (now - lastSpoken < COOLDOWN_MS) continue
      const text = pickDialogue(
        candidate.seat,
        candidate.event,
        candidate.key,
        lastTextRef.current[candidate.seat],
      )
      cooldownRef.current[candidate.seat] = now
      lastTextRef.current[candidate.seat] = text
      serialRef.current += 1
      setBubble({ id: serialRef.current, seat: candidate.seat, text })
      break
    }
  }, [
    enabled,
    stage,
    game,
    handoff,
    replayIndex,
    autoPlay,
    modal,
    bubble,
    candidateKey,
    candidates,
  ]) // candidates 已由 useMemo 固定引用，仅在公开事件变化时更新

  useEffect(() => {
    if (!bubble) return
    const timer = window.setTimeout(() => {
      setBubble((current) => (current?.id === bubble.id ? null : current))
    }, BUBBLE_MS)
    return () => window.clearTimeout(timer)
  }, [bubble])

  if (!enabled || !bubble) return null
  if (stage === 'setup' || !game || handoff || replayIndex !== null || autoPlay) return null
  const displayPos = ((bubble.seat - perspective + 4) % 4) as Seat
  const speaker = CHARACTERS[bubble.seat]

  return (
    <div className={`dialogue-layer${mobile ? ' is-mobile' : ''}`} aria-live="polite">
      <div
        className={`dialogue-bubble seat-${bubble.seat}${mobile ? ' is-mobile' : ` pos-${displayPos}`}`}
        role="status"
      >
        <span className="dialogue-speaker">{speaker.name}</span>
        <span className="dialogue-text">“{bubble.text}”</span>
      </div>
    </div>
  )
}