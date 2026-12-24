import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  boardFromLayouts,
  campNodeIds,
  centerNodeIds,
  hqNodeIds,
  nodes,
  nodesById,
  railEdges,
  rotatedNodePos,
  seatIsVertical,
  seatTilt,
  roadEdges,
} from '../game/board'
import { HUMAN_SEAT } from '../game/ai'
import { canSeePiece } from '../game/view'
import type { BoardNode, Piece, RailEdge, Seat, Vec } from '../game/types'
import { useJunqi, visibleLayoutErrorNodes } from '../store/gameStore'
import {
  BOARD_LEFT,
  BOARD_SIZE,
  BOARD_TOP,
  CAMP_RADIUS,
  CELL_LONG,
  CELL_SHORT,
  CENTER_SIZE,
  HQ_RADIUS,
  NODE_HIT,
  toBoardPx,
  travelDuration,
} from '../ui/constants'
import { useIsMobile } from '../ui/responsive.ts'
import { MarkPicker } from './PieceMark'
import { PieceView } from './PieceView'

const RAIL_UNDER = '#22343f'
const RAIL_BAND = '#7d9fb5'
const RAIL_DASH = '#f1faff'

const slotSize = (node: BoardNode, perspective: Seat): { w: number; h: number } => {
  if (node.kind === 'center') return { w: CENTER_SIZE, h: CENTER_SIZE }
  const vertical = node.seat !== null && seatIsVertical(node.seat, perspective)
  return vertical ? { w: CELL_SHORT, h: CELL_LONG } : { w: CELL_LONG, h: CELL_SHORT }
}

// 沿给定方向从落点中心到达方框 / 圆环边缘的距离
const nodeReach = (nodeId: string, ux: number, uy: number, perspective: Seat): number => {
  const node = nodesById[nodeId]
  if (!node) return 0
  if (node.kind === 'camp') return CAMP_RADIUS
  if (node.kind === 'hq') return HQ_RADIUS
  const { w, h } = slotSize(node, perspective)
  const tx = Math.abs(ux) < 1e-6 ? Infinity : w / 2 / Math.abs(ux)
  const ty = Math.abs(uy) < 1e-6 ? Infinity : h / 2 / Math.abs(uy)
  return Math.min(tx, ty)
}

// 把线段端点收缩到落点方框 / 圆环边缘，让道路与铁路停在格子外沿
const trimAt = (
  from: Vec,
  toward: Vec,
  nodeId: string,
  perspective: Seat,
  extra = 1.6,
): Vec => {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const dist = Math.min(nodeReach(nodeId, ux, uy, perspective) + extra, len * 0.46)
  return { x: from.x + ux * dist, y: from.y + uy * dist }
}

const rotateVec = (v: Vec, angle: number): Vec => ({
  x: v.x * Math.cos(angle) - v.y * Math.sin(angle),
  y: v.x * Math.sin(angle) + v.y * Math.cos(angle),
})

// 四角弧形铁路：以九宫外角为圆心画四分之一圆弧，弧线朝中央内扣
const railPath = (
  edge: RailEdge,
  positions: Record<string, Vec>,
  perspective: Seat,
): string => {
  const a0 = positions[edge.a]
  const b0 = positions[edge.b]
  if (!edge.arc) {
    const a = trimAt(a0, b0, edge.a, perspective)
    const b = trimAt(b0, a0, edge.b, perspective)
    return `M ${a.x} ${a.y} L ${b.x} ${b.y}`
  }
  const centerX = BOARD_SIZE / 2
  const centerY = BOARD_SIZE / 2
  const cornerA = { x: b0.x, y: a0.y }
  const cornerB = { x: a0.x, y: b0.y }
  const dA = Math.hypot(cornerA.x - centerX, cornerA.y - centerY)
  const dB = Math.hypot(cornerB.x - centerX, cornerB.y - centerY)
  // 取离棋盘中心更远的角作为圆心，圆弧便朝中央内扣
  const origin = dA > dB ? cornerA : cornerB
  const radius = Math.hypot(a0.x - origin.x, a0.y - origin.y)
  const da = { x: a0.x - origin.x, y: a0.y - origin.y }
  const db = { x: b0.x - origin.x, y: b0.y - origin.y }
  const cross = da.x * db.y - da.y * db.x
  const sweep = cross > 0 ? 1 : 0
  // 弧线两端同样沿切线收缩到格子外沿，避免弧线探进方格
  const tangentA =
    sweep === 1 ? { x: -da.y / radius, y: da.x / radius } : { x: da.y / radius, y: -da.x / radius }
  const tangentB =
    sweep === 1 ? { x: db.y / radius, y: -db.x / radius } : { x: -db.y / radius, y: db.x / radius }
  const trimA = (nodeReach(edge.a, tangentA.x, tangentA.y, perspective) + 1.6) / radius
  const trimB = (nodeReach(edge.b, tangentB.x, tangentB.y, perspective) + 1.6) / radius
  const rotatedA = rotateVec(da, sweep === 1 ? trimA : -trimA)
  const rotatedB = rotateVec(db, sweep === 1 ? -trimB : trimB)
  const start = { x: origin.x + rotatedA.x, y: origin.y + rotatedA.y }
  const end = { x: origin.x + rotatedB.x, y: origin.y + rotatedB.y }
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 0 ${sweep} ${end.x} ${end.y}`
}

function BoardLines({
  perspective,
  occupied,
  slotGhostId = null,
  slotGhostKey = null,
  slotGhostDelay = 0,
}: {
  perspective: Seat
  occupied: Set<string>
  // 棋子正在走向目标格时，目标方框要保留到棋子真正落点
  slotGhostId?: string | null
  slotGhostKey?: number | null
  slotGhostDelay?: number
}) {
  const positions = useMemo(() => {
    const result: Record<string, Vec> = {}
    for (const node of nodes) result[node.id] = toBoardPx(rotatedNodePos(node, perspective))
    return result
  }, [perspective])

  const railPaths = useMemo(
    () => railEdges.map((edge) => ({ edge, d: railPath(edge, positions, perspective) })),
    [positions, perspective],
  )

  const roadLines = useMemo(
    () =>
      roadEdges.map(([aId, bId]) => {
        const a = trimAt(positions[aId], positions[bId], aId, perspective)
        const b = trimAt(positions[bId], positions[aId], bId, perspective)
        return { key: `${aId}|${bId}`, a, b }
      }),
    [positions, perspective],
  )

  return (
    <svg className="board-svg" viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} aria-hidden="true">
      <defs>
        <linearGradient id="slot-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1c2810" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#0e1707" stopOpacity="0.34" />
        </linearGradient>
        <linearGradient id="ring-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#243314" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#101a09" stopOpacity="0.5" />
        </linearGradient>
      </defs>
      <g className="roads">
        {roadLines.map(({ key, a, b }) => (
          <line
            key={`road-under-${key}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#25340f"
            strokeWidth="4"
            strokeLinecap="round"
            opacity="0.45"
          />
        ))}
        {roadLines.map(({ key, a, b }) => (
          <line
            key={`road-${key}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#9ec473"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.9"
          />
        ))}
      </g>

      <g className="rails">
        {railPaths.map(({ edge, d }) => (
          <path
            key={`rail-under-${edge.id}`}
            d={d}
            stroke={RAIL_UNDER}
            strokeWidth="11"
            strokeLinecap="round"
            fill="none"
          />
        ))}
        {railPaths.map(({ edge, d }) => (
          <path
            key={`rail-${edge.id}`}
            d={d}
            stroke={RAIL_BAND}
            strokeWidth="7.6"
            strokeLinecap="round"
            fill="none"
          />
        ))}
        {railPaths.map(({ edge, d }) => (
          <path
            key={`rail-dash-${edge.id}`}
            d={d}
            stroke={RAIL_DASH}
            strokeWidth="2"
            strokeLinecap="butt"
            strokeDasharray="8 9"
            fill="none"
            opacity="0.96"
          />
        ))}
      </g>

      <g className="slots">
        {nodes.map((node) => {
          if (node.kind !== 'normal' || node.seat === null) return null
          // 只有目标格在落子后仍被占用时才需要临时方框；
          // 同归于尽的目标格最终为空，应正常保留棋盘方框
          const slotGhost = node.id === slotGhostId && occupied.has(node.id)
          // 棋子会完整覆盖方格，因此有棋子时不再绘制方格；行走中的目标格例外
          if (occupied.has(node.id) && !slotGhost) return null
          const p = positions[node.id]
          const { w, h } = slotSize(node, perspective)
          const rx = Math.min(w, h) * 0.24
          return (
            <g
              key={
                slotGhost
                  ? `slot-ghost-${node.id}-${slotGhostKey ?? 0}`
                  : `slot-${node.id}`
              }
              className={slotGhost ? 'slot-ghost' : undefined}
              data-node={node.id}
              style={
                slotGhost
                  ? { ['--slot-hide-delay' as string]: `${slotGhostDelay}ms` }
                  : undefined
              }
            >
              <rect
                x={p.x - w / 2}
                y={p.y - h / 2}
                width={w}
                height={h}
                rx={rx}
                fill="url(#slot-fill)"
                stroke="#20323e"
                strokeWidth="4.8"
              />
              <rect
                x={p.x - w / 2}
                y={p.y - h / 2}
                width={w}
                height={h}
                rx={rx - 0.6}
                fill="none"
                stroke="#93b5cc"
                strokeWidth="2.8"
              />
            </g>
          )
        })}
      </g>

      <g className="hqs">
        {hqNodeIds.map((nodeId) => {
          const p = positions[nodeId]
          return (
            <g key={`hq-${nodeId}`}>
              <circle
                cx={p.x}
                cy={p.y}
                r={HQ_RADIUS}
                fill="url(#ring-fill)"
                stroke="#2c3d15"
                strokeWidth="5.6"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={HQ_RADIUS - 0.6}
                fill="none"
                stroke="#a9c96d"
                strokeWidth="3.2"
              />
            </g>
          )
        })}
      </g>

      <g className="camps">
        {campNodeIds.map((nodeId) => {
          const p = positions[nodeId]
          return (
            <g key={`camp-${nodeId}`}>
              <circle
                cx={p.x}
                cy={p.y}
                r={CAMP_RADIUS}
                fill="url(#ring-fill)"
                stroke="#3d2812"
                strokeWidth="5.2"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={CAMP_RADIUS - 0.6}
                fill="none"
                stroke="#e19f60"
                strokeWidth="3.1"
              />
            </g>
          )
        })}
      </g>

      <g className="center-grid">
        {centerNodeIds.map((nodeId) => {
          const p = positions[nodeId]
          const half = CENTER_SIZE / 2
          return (
            <g key={`center-${nodeId}`}>
              <rect
                x={p.x - half}
                y={p.y - half}
                width={CENTER_SIZE}
                height={CENTER_SIZE}
                rx="4.4"
                fill="url(#slot-fill)"
                stroke="#20323e"
                strokeWidth="4.6"
              />
              <rect
                x={p.x - half + 0.8}
                y={p.y - half + 0.8}
                width={CENTER_SIZE - 1.6}
                height={CENTER_SIZE - 1.6}
                rx="3.8"
                fill="none"
                stroke="#93b5cc"
                strokeWidth="2.7"
              />
            </g>
          )
        })}
      </g>
    </svg>
  )
}

export function Board() {
  const state = useJunqi()
  const { stage, layouts, game, timeline, replayIndex, perspective, settings } = state
  // 实时对局始终播放；复盘只有向前进入新的走子步骤时才播放动画。
  // 跳过 / 超时等步骤沿用上一步 record，回退后再前进不能重播上一次走子；后退直接定位
  const replayStepRecord =
    replayIndex !== null ? (timeline[replayIndex]?.record?.index ?? 0) : 0
  const replayPrevRecord =
    replayIndex !== null && replayIndex > 0
      ? (timeline[replayIndex - 1]?.record?.index ?? 0)
      : 0
  const animateMoveStep =
    replayIndex === null ||
    (state.replayForward && replayStepRecord !== replayPrevRecord)
  // 复盘回退时棋子直接定位，避免棋子滑动期间目标方格提前消失
  const replayBackward = replayIndex !== null && !state.replayForward
  const displayGame = replayIndex !== null ? timeline[replayIndex] : game
  const displayBoard =
    stage === 'setup' ? boardFromLayouts(layouts) : (displayGame?.board ?? {})
  const revealedFlags = displayGame?.revealedFlags ?? { 0: false, 1: false, 2: false, 3: false }
  const aiMode = settings.mode === 'ai'
  const onlineMode = settings.mode === 'online'
  const viewerSeat: Seat | null =
    stage === 'setup'
      ? // 联机旁观者在布阵阶段不查看任何一家的真实阵型
        onlineMode && state.mySeat === null
        ? null
        : state.setupSeat
      : replayIndex !== null || stage === 'end' || displayGame?.winner != null
        ? null
        : aiMode
          ? HUMAN_SEAT
          : onlineMode
            ? state.mySeat
            : (displayGame?.turn ?? null)
  const turnSeat = stage === 'play' && replayIndex === null ? (displayGame?.turn ?? null) : null
  const live =
    stage === 'play' && replayIndex === null && !state.handoff && displayGame?.winner == null
  const setupInvalid = stage === 'setup' ? visibleLayoutErrorNodes(state.setupErrors) : new Set<string>()
  const selectedNode =
    stage === 'setup' ? state.setupSelected : replayIndex === null ? state.selected : null
  const legalTargets = new Set(
    stage === 'play' && replayIndex === null && !state.handoff ? state.legalTargets : [],
  )
  const [markTarget, setMarkTarget] = useState<{ nodeId: string; pieceId: string } | null>(null)
  const isMobile = useIsMobile()
  const longPressTimer = useRef<number | null>(null)
  const longPressFired = useRef(false)
  const pressOrigin = useRef<{ x: number; y: number } | null>(null)

  useEffect(
    () => () => {
      if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    },
    [],
  )

  // 局面切换时关闭标记面板：渲染期按 key 变化重置，避免在 effect 中同步 setState
  const markResetKey = [
    stage,
    replayIndex,
    state.handoff === null ? '' : 'handoff',
    displayGame?.moveCount,
    displayGame?.turn,
    displayGame?.winner,
  ].join('|')
  const [lastMarkResetKey, setLastMarkResetKey] = useState(markResetKey)
  if (lastMarkResetKey !== markResetKey) {
    setLastMarkResetKey(markResetKey)
    setMarkTarget(null)
  }

  const positions = useMemo(() => {
    const result: Record<string, Vec> = {}
    for (const node of nodes) result[node.id] = toBoardPx(rotatedNodePos(node, perspective))
    return result
  }, [perspective])

  const pieceEntries: Array<[string, Piece]> = []
  for (const [nodeId, piece] of Object.entries(displayBoard)) {
    if (piece) pieceEntries.push([nodeId, piece])
  }
  const occupied = new Set(pieceEntries.map(([nodeId]) => nodeId))

  const handleNode = (nodeId: string) => {
    if (state.handoff || replayIndex !== null) return
    if (stage === 'setup') state.selectSetupNode(nodeId)
    else if (stage === 'play') state.selectBoardNode(nodeId)
  }

  const publicOnly =
    onlineMode &&
    state.mySeat === null &&
    stage === 'play' &&
    replayIndex === null &&
    displayGame?.winner == null
  const isPieceFaceUp = (piece: Piece) =>
    stage === 'setup'
      ? viewerSeat !== null && piece.owner === viewerSeat
      : canSeePiece(piece, viewerSeat, settings.visibility, revealedFlags, {
          eliminated: displayGame?.eliminated,
          teams: displayGame?.teams,
          publicOnly,
        })

  // 暗棋中右键（桌面）或长按（移动端）任意翻面棋子，打开本地标记面板
  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    pressOrigin.current = null
  }

  const startLongPress = (nodeId: string, event: PointerEvent<HTMLButtonElement>) => {
    if (!isMobile || !live) return
    const piece = displayBoard[nodeId]
    if (!piece || isPieceFaceUp(piece)) return
    clearLongPress()
    longPressFired.current = false
    pressOrigin.current = { x: event.clientX, y: event.clientY }
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null
      longPressFired.current = true
      setMarkTarget({ nodeId, pieceId: piece.id })
    }, 460)
  }

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const origin = pressOrigin.current
    if (!origin) return
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) clearLongPress()
  }

  const handleNodeClick = (nodeId: string) => {
    // 长按已经打开标记面板时，抬手不再触发选子
    if (longPressFired.current) {
      longPressFired.current = false
      return
    }
    handleNode(nodeId)
  }

  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>, nodeId: string) => {
    if (!live) return
    const piece = displayBoard[nodeId]
    if (!piece || isPieceFaceUp(piece)) {
      if (isMobile) event.preventDefault()
      return
    }
    event.preventDefault()
    clearLongPress()
    if (isMobile) longPressFired.current = true
    setMarkTarget({ nodeId, pieceId: piece.id })
  }

  const markPos = markTarget ? positions[markTarget.nodeId] : null
  const pickerPosition = markPos
    ? (() => {
        const width = 224
        const height = 318
        const left = Math.min(Math.max(markPos.x - width / 2, 6), BOARD_SIZE - width - 6)
        const above = markPos.y + 28 + height > BOARD_SIZE
        const top = Math.min(
          Math.max(above ? markPos.y - height - 28 : markPos.y + 28, 6),
          BOARD_SIZE - height - 6,
        )
        return { left, top }
      })()
    : null

  const effectPos = state.effect ? positions[state.effect.nodeId] : null
  const lastMove = displayGame?.lastMove ?? null
  const moverSeat = displayGame?.record?.seat ?? null
  const moveRecord = displayGame?.record ?? null
  const movePath = lastMove ? (lastMove.path ?? [lastMove.from, lastMove.to]) : null
  const trailPoints = movePath
    ? movePath.map((id) => positions[id]).filter((point) => Boolean(point))
    : []
  // 被吃 / 同归于尽时进攻方会从棋盘上消失，用临时棋子补上行走动画，抵达后再隐藏
  const ghostPiece: Piece | null =
    lastMove && moveRecord
      ? { id: moveRecord.pieceId, type: moveRecord.pieceType, owner: moveRecord.seat }
      : null
  const combatGhost =
    animateMoveStep &&
    lastMove !== null &&
    moveRecord !== null &&
    ghostPiece !== null &&
    trailPoints.length > 1 &&
    (moveRecord.outcome === 'defenderWins' || moveRecord.outcome === 'bothDie')
      ? {
          piece: ghostPiece,
          record: moveRecord,
          nodeId: lastMove.to,
          x: positions[lastMove.to]?.x ?? 0,
          y: positions[lastMove.to]?.y ?? 0,
          travel: { key: moveRecord.index, points: trailPoints },
        }
      : null
  const ghostTerritory = combatGhost ? (nodesById[combatGhost.nodeId]?.seat ?? null) : null
  const ghostTilt = ghostTerritory !== null ? seatTilt(ghostTerritory, perspective) : 0
  const travelMs = travelDuration(Math.max(0, trailPoints.length - 1))
  // 被吃 / 同归于尽时防守方会立即从棋盘移除，用临时棋子保留到进攻方抵达的那一刻
  const capturedOwner = moveRecord?.capturedOwner ?? null
  const capturedType = moveRecord?.capturedType ?? null
  const defenderPiece: Piece | null =
    capturedOwner !== null
      ? {
          id: `captured-${moveRecord?.index ?? 0}`,
          type: capturedType ?? 'platoonCommander',
          owner: capturedOwner,
        }
      : null
  const defenderGhost =
    animateMoveStep &&
    lastMove !== null &&
    moveRecord !== null &&
    defenderPiece !== null &&
    trailPoints.length > 1 &&
    (moveRecord.outcome === 'attackerWins' || moveRecord.outcome === 'bothDie')
      ? {
          piece: defenderPiece,
          nodeId: lastMove.to,
          x: positions[lastMove.to]?.x ?? 0,
          y: positions[lastMove.to]?.y ?? 0,
          faceUp: capturedType !== null && isPieceFaceUp(defenderPiece),
        }
      : null
  const defenderTerritory = defenderGhost
    ? (nodesById[defenderGhost.nodeId]?.seat ?? null)
    : null
  const defenderTilt =
    defenderTerritory !== null ? seatTilt(defenderTerritory, perspective) : 0
  // 战斗特效延迟到进攻方抵达时再播放；复盘向前步进同样生效
  const impactKind =
    animateMoveStep && moveRecord !== null && trailPoints.length > 1
      ? moveRecord.outcome === 'bothDie'
        ? 'boom'
        : moveRecord.outcome === 'attackerWins' || moveRecord.outcome === 'defenderWins'
          ? 'capture'
          : moveRecord.outcome === 'flagCaptured'
            ? 'flag'
            : null
      : null
  const impactPos = moveRecord ? positions[moveRecord.to] : null
  const delayedImpact =
    impactKind !== null && impactPos && moveRecord !== null
      ? {
          key: moveRecord.index,
          kind: impactKind,
          x: impactPos.x,
          y: impactPos.y,
          delay: travelMs,
        }
      : null
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const isVerticalNode = (nodeId: string) => {
    const territory = nodesById[nodeId]?.seat ?? null
    return territory !== null && seatIsVertical(territory, perspective)
  }
  // 同归于尽、被对方吃掉或踩雷时，进攻方不会停在目标点，仍保留攻击位置红框
  const destinationSlotId =
    animateMoveStep && lastMove !== null && moveRecord !== null && trailPoints.length > 1
      ? lastMove.to
      : null
  const attackFramePos =
    lastMove &&
    (displayGame?.record?.outcome === 'bothDie' || displayGame?.record?.outcome === 'defenderWins')
      ? positions[lastMove.to]
      : null
  const attackFrameVertical = lastMove ? isVerticalNode(lastMove.to) : false

  return (
    <>
      <div
        className={`board stage-${stage}${state.handoff ? ' is-handoff' : ''}${
          replayBackward ? ' is-replay-back' : ''
        }`}
        style={{ left: BOARD_LEFT, top: BOARD_TOP, width: BOARD_SIZE, height: BOARD_SIZE }}
      >
      <div className="board-emblem" aria-hidden="true">
        <svg viewBox="0 0 220 220">
          <circle cx="110" cy="110" r="94" fill="none" stroke="#d8ca8c" strokeWidth="1.2" strokeDasharray="2 7" />
          <circle cx="110" cy="110" r="76" fill="none" stroke="#d8ca8c" strokeWidth="1.6" opacity="0.75" />
          <path
            d="M110 20 L119 101 L200 110 L119 119 L110 200 L101 119 L20 110 L101 101 Z"
            fill="rgba(216, 202, 140, 0.16)"
            stroke="#e3d59b"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M110 48 L115 105 L172 110 L115 115 L110 172 L105 115 L48 110 L105 105 Z"
            fill="none"
            stroke="#e3d59b"
            strokeWidth="1"
            opacity="0.7"
          />
          <circle cx="110" cy="110" r="27" fill="rgba(16, 24, 9, 0.4)" stroke="#d8ca8c" strokeWidth="1.4" />
          <text
            x="110"
            y="121"
            textAnchor="middle"
            fontSize="27"
            fontFamily="STKaiti, KaiTi, serif"
            fill="#e3d59b"
          >
            军
          </text>
        </svg>
      </div>
      <div className="board-vignette" />
      <BoardLines
        perspective={perspective}
        occupied={occupied}
        slotGhostId={destinationSlotId}
        slotGhostKey={moveRecord?.index ?? null}
        slotGhostDelay={travelMs + 30}
      />

      {movePath &&
        movePath.slice(0, -1).map((nodeId, index) => {
          const from = positions[nodeId]
          const to = positions[movePath[index + 1]]
          if (!from || !to) return null
          const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 90
          return (
            <span
              key={`path-${index}-${nodeId}`}
              className="path-arrow"
              style={{
                left: from.x,
                top: from.y,
                transform: `translate(-50%, -50%) rotate(${angle}deg)`,
              }}
            >
              <svg viewBox="0 0 16 18" aria-hidden="true">
                <path d="M8 1.6 L14.6 9.2 L10.2 9.2 L10.2 16.4 L5.8 16.4 L5.8 9.2 L1.4 9.2 Z" />
              </svg>
            </span>
          )
        })}

      {Array.from(legalTargets).map((nodeId) => {
        const p = positions[nodeId]
        const occupied = Boolean(displayBoard[nodeId])
        const vertical = occupied && isVerticalNode(nodeId)
        return (
          <span
            key={`target-${nodeId}`}
            className={`move-marker ${occupied ? 'capture' : 'empty'}${vertical ? ' vertical' : ''}`}
            style={{ left: p.x, top: p.y }}
          />
        )
      })}

      {attackFramePos && (
        <span
          className={`last-move-frame${attackFrameVertical ? ' vertical' : ''}`}
          style={{ left: attackFramePos.x, top: attackFramePos.y }}
        />
      )}

      {nodes.map((node: BoardNode) => {
        const p = positions[node.id]
        return (
          <button
            key={`hit-${node.id}`}
            type="button"
            className="node-hit"
            aria-label="棋盘落点"
            style={{
              left: p.x - NODE_HIT / 2,
              top: p.y - NODE_HIT / 2,
              width: NODE_HIT,
              height: NODE_HIT,
            }}
            onClick={() => handleNodeClick(node.id)}
            onPointerDown={(event) => startLongPress(node.id, event)}
            onPointerMove={handlePointerMove}
            onPointerUp={clearLongPress}
            onPointerLeave={clearLongPress}
            onPointerCancel={clearLongPress}
            onContextMenu={(event) => handleContextMenu(event, node.id)}
            onMouseEnter={() => setHoveredNode(node.id)}
            onMouseLeave={() => setHoveredNode((current) => (current === node.id ? null : current))}
          />
        )
      })}

      {pieceEntries.map(([nodeId, piece]) => {
        const p = positions[nodeId]
        // 布阵阶段只亮明当前布阵方的棋子，其他家保持翻面，开局后才按明暗模式展示
        const faceUp = isPieceFaceUp(piece)
        const territory = nodesById[nodeId]?.seat ?? null
        // 棋子方向跟随所在场地；中央九宫无归属，统一横向
        const vertical = territory !== null && seatIsVertical(territory, perspective)
        const tilt = territory !== null ? seatTilt(territory, perspective) : 0
        // 左侧场地文字顺时针旋转，右侧场地逆时针旋转，与截图一致
        const textRotation = tilt === -1 ? 90 : tilt === 1 ? -90 : 0
        // 实时对局中，刚走完的棋子沿路径逐段前进；复盘切步与重连不补播
        const travel =
          animateMoveStep &&
          movePath !== null &&
          movePath.length > 1 &&
          lastMove?.to === nodeId &&
          moveRecord !== null &&
          moverSeat !== null &&
          piece.owner === moverSeat
            ? {
                key: moveRecord.index,
                points: trailPoints,
              }
            : null
        return (
          <PieceView
            key={piece.id}
            piece={piece}
            nodeId={nodeId}
            x={p.x}
            y={p.y}
            wordMode={settings.wordMode}
            faceUp={faceUp}
            selected={selectedNode === nodeId}
            invalid={setupInvalid.has(nodeId)}
            active={live && piece.owner === turnSeat}
            hovered={
              live &&
              hoveredNode === nodeId &&
              piece.owner === turnSeat &&
              selectedNode !== nodeId
            }
            justMoved={
              lastMove?.to === nodeId && moverSeat !== null && piece.owner === moverSeat
            }
            vertical={vertical}
            textRotation={textRotation}
            mark={state.marks[piece.id] ?? null}
            travel={travel}
          />
        )
      })}

      {defenderGhost && (
        <PieceView
          key={`combat-defender-${moveRecord?.index ?? 0}`}
          piece={defenderGhost.piece}
          nodeId={defenderGhost.nodeId}
          x={defenderGhost.x}
          y={defenderGhost.y}
          wordMode={settings.wordMode}
          faceUp={defenderGhost.faceUp}
          selected={false}
          invalid={false}
          active={false}
          hovered={false}
          justMoved={false}
          vertical={defenderTerritory !== null && seatIsVertical(defenderTerritory, perspective)}
          textRotation={defenderTilt === -1 ? 90 : defenderTilt === 1 ? -90 : 0}
          mark={null}
          hideAfterMs={travelMs + 60}
        />
      )}

      {combatGhost && (
        <PieceView
          key={`combat-ghost-${combatGhost.record.index}`}
          piece={combatGhost.piece}
          nodeId={combatGhost.nodeId}
          x={combatGhost.x}
          y={combatGhost.y}
          wordMode={settings.wordMode}
          faceUp={isPieceFaceUp(combatGhost.piece)}
          selected={false}
          invalid={false}
          active={false}
          hovered={false}
          justMoved
          vertical={ghostTerritory !== null && seatIsVertical(ghostTerritory, perspective)}
          textRotation={ghostTilt === -1 ? 90 : ghostTilt === 1 ? -90 : 0}
          mark={state.marks[combatGhost.piece.id] ?? null}
          travel={combatGhost.travel}
          animateOnMount
          hideOnArrive
        />
      )}

      {state.effect &&
        effectPos &&
        !(delayedImpact && state.effect.kind === delayedImpact.kind) && (
        <div
          key={state.effect.id}
          className={`fx fx-${state.effect.kind}`}
          style={{ left: effectPos.x, top: effectPos.y }}
        >
          {state.effect.kind === 'boom' && (
            <span className="fx-particles">
              {Array.from({ length: 10 }, (_, index) => (
                <i key={index} style={{ ['--i' as string]: index }} />
              ))}
            </span>
          )}
          <span className="fx-core" />
        </div>
      )}

      {delayedImpact && (
        <div
          key={`impact-${delayedImpact.key}-${delayedImpact.kind}`}
          className={`fx fx-${delayedImpact.kind} fx-delayed`}
          style={{
            left: delayedImpact.x,
            top: delayedImpact.y,
            ['--fx-delay' as string]: `${delayedImpact.delay}ms`,
          }}
        >
          {delayedImpact.kind === 'boom' && (
            <span className="fx-particles">
              {Array.from({ length: 10 }, (_, index) => (
                <i key={index} style={{ ['--i' as string]: index }} />
              ))}
            </span>
          )}
          <span className="fx-core" />
        </div>
      )}

      </div>

      {markTarget &&
        isMobile &&
        createPortal(
          <div className="mark-layer mobile-mark-layer">
            <MarkPicker
              x={0}
              y={0}
              current={state.marks[markTarget.pieceId] ?? null}
              onSelect={(mark) => {
                state.setPieceMark(markTarget.pieceId, mark)
                setMarkTarget(null)
              }}
              onClear={() => {
                state.setPieceMark(markTarget.pieceId, null)
                setMarkTarget(null)
              }}
              onClose={() => setMarkTarget(null)}
            />
          </div>,
          document.body,
        )}

      {markTarget && !isMobile && pickerPosition && (
        <div
          className="mark-layer"
          style={{ left: BOARD_LEFT, top: BOARD_TOP, width: BOARD_SIZE, height: BOARD_SIZE }}
        >
          <MarkPicker
            x={pickerPosition.left}
            y={pickerPosition.top}
            current={state.marks[markTarget.pieceId] ?? null}
            onSelect={(mark) => {
              state.setPieceMark(markTarget.pieceId, mark)
              setMarkTarget(null)
            }}
            onClear={() => {
              state.setPieceMark(markTarget.pieceId, null)
              setMarkTarget(null)
            }}
            onClose={() => setMarkTarget(null)}
          />
        </div>
      )}
    </>
  )
}
