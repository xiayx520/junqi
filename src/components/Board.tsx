import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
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
import { PIECE_DEFS } from '../game/pieces'
import { canSeePiece } from '../game/view'
import { describeNode, findDirectionalNeighbor, type BoardArrowDirection } from '../ui/boardA11y'
import type { Board as BoardState, BoardNode, Piece, RailEdge, Seat, Vec } from '../game/types'
import { useJunqi, visibleLayoutErrorNodes, type BoardEffect } from '../store/gameStore'
import { prefersReducedMotion, resolveAnimationLevel } from '../theme/applyVisualSettings'
import {
  BOARD_LEFT,
  BOARD_SIZE,
  BOARD_TOP,
  CAMP_RADIUS,
  CELL_LONG,
  CELL_SHORT,
  CENTER_SIZE,
  HQ_RADIUS,
  MAX_TOUCH_HIT_PX,
  MIN_TOUCH_TARGET_PX,
  NODE_HIT,
  PIECE_H,
  PIECE_W,
  toBoardPx,
  travelDuration,
} from '../ui/constants'
import { useIsMobile } from '../ui/responsive.ts'
import { MarkPicker } from './PieceMark'
import { BoardDecor } from './BoardDecor'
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

const BoardStaticLines = memo(function BoardStaticLines({ perspective }: { perspective: Seat }) {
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

  // 独立静态层：铁路 / 公路带主题滤镜，只在视角旋转时重绘，走子更新棋子时不再连带重栅格化整张线路
  return (
    <svg
      className="board-svg board-svg-static"
      viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
      aria-hidden="true"
    >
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
    </svg>
  )
})

const BoardLines = memo(function BoardLines({
  perspective,
  board,
  slotGhostId = null,
  slotGhostKey = null,
  slotGhostDelay = 0,
}: {
  perspective: Seat
  board: BoardState
  // 棋子正在走向目标格时，目标方框要保留到棋子真正落点
  slotGhostId?: string | null
  slotGhostKey?: number | null
  slotGhostDelay?: number
}) {
  const occupied = useMemo(() => {
    const result = new Set<string>()
    for (const [nodeId, piece] of Object.entries(board)) {
      if (piece) result.add(nodeId)
    }
    return result
  }, [board])

  const positions = useMemo(() => {
    const result: Record<string, Vec> = {}
    for (const node of nodes) result[node.id] = toBoardPx(rotatedNodePos(node, perspective))
    return result
  }, [perspective])

  return (
    <svg
      className="board-svg board-svg-dynamic"
      viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
      aria-hidden="true"
    >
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
})

type StoreSnapshot = ReturnType<typeof useJunqi.getState>

const EMPTY_BOARD: BoardState = {}
const EMPTY_STRING_SET = new Set<string>()

// 实时对局中（stage=play、非复盘、无交接、未分胜负）按当前视角判断棋子是否明面
const isPieceFaceUpInState = (state: StoreSnapshot, piece: Piece): boolean => {
  const game = state.game
  if (!game) return false
  const aiMode = state.settings.mode === 'ai'
  const onlineMode = state.settings.mode === 'online'
  const viewerSeat: Seat | null = aiMode ? HUMAN_SEAT : onlineMode ? state.mySeat : game.turn
  const publicOnly = onlineMode && state.mySeat === null && game.winner == null
  return canSeePiece(piece, viewerSeat, state.settings.visibility, game.revealedFlags, {
    eliminated: game.eliminated,
    teams: game.teams,
    publicOnly,
  })
}

const canEditSetupInState = (state: StoreSnapshot): boolean => {
  if (state.stage !== 'setup' || state.handoff) return false
  const mode = state.settings.mode
  if (mode === 'ai') return state.setupSeat === HUMAN_SEAT
  if (mode === 'online') {
    return (
      state.roomStatus === 'setup' &&
      state.mySeat !== null &&
      state.mySeat === state.setupSeat &&
      !state.confirmed[state.mySeat]
    )
  }
  return true
}

interface NodeHitHandlers {
  onClick: (nodeId: string, event: MouseEvent<HTMLButtonElement>) => void
  onPointerDown: (nodeId: string, event: PointerEvent<HTMLButtonElement>) => void
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void
  onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void
  onPointerLeave: () => void
  onPointerCancel: () => void
  onContextMenu: (event: MouseEvent<HTMLButtonElement>, nodeId: string) => void
  onMouseEnter: (nodeId: string) => void
  onMouseLeave: (nodeId: string) => void
  onFocus: (nodeId: string) => void
  onKeyDown: (nodeId: string, event: KeyboardEvent<HTMLButtonElement>) => void
}

// 落点按钮：props 全部稳定，悬停/选子引起的重渲染不会重新渲染 129 个按钮。
// size 用于移动端触控热区补偿（板面坐标），命中区重叠时由最近落点重映射保证选对目标。
const NodeHit = memo(function NodeHit({
  nodeId,
  x,
  y,
  handlers,
  ariaLabel,
  tabIndex,
  size = NODE_HIT,
  selected,
}: {
  nodeId: string
  x: number
  y: number
  handlers: NodeHitHandlers
  ariaLabel: string
  tabIndex: number
  size?: number
  selected: boolean
}) {
  return (
    <button
      type="button"
      className={`node-hit${size > NODE_HIT ? ' node-hit-expanded' : ''}`}
      data-node={nodeId}
      aria-label={ariaLabel}
      aria-pressed={selected}
      tabIndex={tabIndex}
      style={{
        left: x - size / 2,
        top: y - size / 2,
        width: size,
        height: size,
      }}
      onClick={(event) => handlers.onClick(nodeId, event)}
      onPointerDown={(event) => handlers.onPointerDown(nodeId, event)}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerLeave={handlers.onPointerLeave}
      onPointerCancel={handlers.onPointerCancel}
      onContextMenu={(event) => handlers.onContextMenu(event, nodeId)}
      onMouseEnter={() => handlers.onMouseEnter(nodeId)}
      onMouseLeave={() => handlers.onMouseLeave(nodeId)}
      onFocus={() => handlers.onFocus(nodeId)}
      onKeyDown={(event) => handlers.onKeyDown(nodeId, event)}
    />
  )
})

function FxParticles() {
  return (
    <span className="fx-particles">
      {Array.from({ length: 10 }, (_, index) => (
        <i key={index} style={{ ['--i' as string]: index }} />
      ))}
    </span>
  )
}

// 走子瞬时特效独立订阅 effect：900ms 后清理 effect 只重渲染本组件，不再牵动整个棋盘
const BoardFx = memo(function BoardFx({
  perspective,
  suppressKind,
  simpleFx,
}: {
  perspective: Seat
  suppressKind: BoardEffect['kind'] | null
  simpleFx: boolean
}) {
  const effect = useJunqi((state) => state.effect)
  if (!effect) return null
  if (suppressKind !== null && effect.kind === suppressKind) return null
  const node = nodesById[effect.nodeId]
  if (!node) return null
  const p = toBoardPx(rotatedNodePos(node, perspective))
  return (
    <div key={effect.id} className={`fx fx-${effect.kind}`} style={{ left: p.x, top: p.y }}>
      {effect.kind === 'boom' && !simpleFx && <FxParticles />}
      <span className="fx-core" />
    </div>
  )
})

export const Board = memo(function Board({ touchScale = 0 }: { touchScale?: number }) {
  const stage = useJunqi((state) => state.stage)
  const layouts = useJunqi((state) => state.layouts)
  const game = useJunqi((state) => state.game)
  const timeline = useJunqi((state) => state.timeline)
  const replayIndex = useJunqi((state) => state.replayIndex)
  const replayForward = useJunqi((state) => state.replayForward)
  const perspective = useJunqi((state) => state.perspective)
  const settings = useJunqi((state) => state.settings)
  // 实际生效档位：同时消费用户设置与系统「减少动态效果」偏好，低性能模式同样跳过位移动画
  const motionReduced =
    settings.lowPerformanceMode ||
    resolveAnimationLevel(settings.animationLevel, prefersReducedMotion()) === 'reduced'
  const handoff = useJunqi((state) => state.handoff)
  const modal = useJunqi((state) => state.modal)
  const paused = useJunqi((state) => state.paused)
  const gameInstanceId = useJunqi((state) => state.gameInstanceId)
  const moveSeq = useJunqi((state) => state.moveSeq)
  const setupErrors = useJunqi((state) => state.setupErrors)
  const setupSelected = useJunqi((state) => state.setupSelected)
  const setupFocusNode = useJunqi((state) => state.setupFocusNode)
  const selected = useJunqi((state) => state.selected)
  const legalTargetsState = useJunqi((state) => state.legalTargets)
  const marks = useJunqi((state) => state.marks)
  const mySeat = useJunqi((state) => state.mySeat)
  const setupSeat = useJunqi((state) => state.setupSeat)
  const setPieceMark = useJunqi((state) => state.setPieceMark)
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
    (replayForward && replayStepRecord !== replayPrevRecord)
  // 复盘回退时棋子直接定位，避免棋子滑动期间目标方格提前消失
  const replayBackward = replayIndex !== null && !replayForward
  const displayGame = replayIndex !== null ? timeline[replayIndex] : game
  // 布阵阶段按布局实时生成棋盘；其余情况复用局面内的 board 引用，保证子组件 memo 命中
  const displayBoard = useMemo(
    () => (stage === 'setup' ? boardFromLayouts(layouts) : (displayGame?.board ?? EMPTY_BOARD)),
    [stage, layouts, displayGame],
  )
  // “已机动”只依据公开走子记录里的 pieceId，按当前显示步数截断，不区分棋种
  const displayRecord = displayGame?.record ?? null
  const movedPieceIds = useMemo(() => {
    const ids = new Set<string>()
    if (stage === 'setup') return ids
    const endIndex = replayIndex !== null ? replayIndex : timeline.length - 1
    for (let index = 1; index <= endIndex; index += 1) {
      const record = timeline[index]?.record
      if (record) ids.add(record.pieceId)
    }
    if (replayIndex === null && displayRecord) ids.add(displayRecord.pieceId)
    return ids
  }, [stage, replayIndex, timeline, displayRecord])
  const revealedFlags = displayGame?.revealedFlags ?? { 0: false, 1: false, 2: false, 3: false }
  const aiMode = settings.mode === 'ai'
  const onlineMode = settings.mode === 'online'
  const viewerSeat: Seat | null =
    stage === 'setup'
      ? // 联机旁观者在布阵阶段不查看任何一家的真实阵型
        onlineMode && mySeat === null
        ? null
        : setupSeat
      : replayIndex !== null || stage === 'end' || displayGame?.winner != null
        ? null
        : aiMode
          ? HUMAN_SEAT
          : onlineMode
            ? mySeat
            : (displayGame?.turn ?? null)
  const turnSeat = stage === 'play' && replayIndex === null ? (displayGame?.turn ?? null) : null
  const live =
    stage === 'play' &&
    replayIndex === null &&
    !handoff &&
    !paused &&
    displayGame?.winner == null
  const setupInvalid = useMemo(
    () => (stage === 'setup' ? visibleLayoutErrorNodes(setupErrors) : EMPTY_STRING_SET),
    [stage, setupErrors],
  )
  const selectedNode =
    stage === 'setup' ? setupSelected : replayIndex === null ? selected : null
  const legalTargets = useMemo(
    () => new Set(stage === 'play' && replayIndex === null && !handoff && !paused ? legalTargetsState : []),
    [stage, replayIndex, handoff, paused, legalTargetsState],
  )
  const [markTarget, setMarkTarget] = useState<{ nodeId: string; pieceId: string } | null>(null)
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  // 棋盘落点使用 roving tabindex：同一时刻只有一个落点进入 Tab 序，避免 129 个重复停靠点
  const [rovingNodeId, setRovingNodeId] = useState<string | null>(null)
  const [setupDrag, setSetupDrag] = useState<{
    from: string
    x: number
    y: number
    target: string | null
  } | null>(null)
  const isMobile = useIsMobile()
  const boardRef = useRef<HTMLDivElement>(null)
  const longPressTimer = useRef<number | null>(null)
  const longPressFired = useRef(false)
  const pressOrigin = useRef<{ x: number; y: number } | null>(null)
  const pendingSetupDrag = useRef<{
    from: string
    x: number
    y: number
    pointerId: number
  } | null>(null)
  const draggingSetupRef = useRef(false)
  const suppressSetupClickRef = useRef(false)

  useEffect(
    () => () => {
      if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    },
    [],
  )

  // 校验 / 风险聚焦时把焦点落到问题棋子；移动端同时把棋子滚动进棋盘可视区
  useEffect(() => {
    if (stage !== 'setup' || !setupFocusNode) return
    const board = boardRef.current
    if (!board) return
    const hit = board.querySelector(
      `.node-hit[data-node="${setupFocusNode}"]`,
    ) as HTMLElement | null
    hit?.focus({ preventScroll: true })
    if (isMobile) {
      const piece = board.querySelector(
        `.piece[data-node="${setupFocusNode}"]`,
      ) as HTMLElement | null
      if (piece) {
        piece.scrollIntoView({
          block: 'center',
          inline: 'center',
          behavior: motionReduced ? 'auto' : 'smooth',
        })
      }
    }
  }, [
    setupFocusNode,
    setupSeat,
    stage,
    isMobile,
    motionReduced,
  ])

  // 局面切换时关闭标记面板：渲染期按 key 变化重置，避免在 effect 中同步 setState
  const markResetKey = [
    stage,
    replayIndex,
    modal,
    handoff === null ? '' : 'handoff',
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

  // 把指针坐标换算成板面坐标后取最近落点中心。
  // 移动端触控热区按缩放补偿放大后相互重叠，命中按钮不一定是离指尖最近的落点，
  // 点击 / 按下 / 拖拽目标统一按最近落点重映射；鼠标在 44px 命中圆内的最近落点恒为按钮自身，行为不变。
  const nearestNodeAt = useCallback(
    (clientX: number, clientY: number): string | null => {
      const rect = boardRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) return null
      const bx = ((clientX - rect.left) / rect.width) * BOARD_SIZE
      const by = ((clientY - rect.top) / rect.height) * BOARD_SIZE
      let best: string | null = null
      let bestDist = Number.POSITIVE_INFINITY
      for (const node of nodes) {
        const p = positions[node.id]
        const dx = p.x - bx
        const dy = p.y - by
        const dist = dx * dx + dy * dy
        if (dist < bestDist) {
          bestDist = dist
          best = node.id
        }
      }
      return best
    },
    [positions],
  )

  const resolveSetupDragTarget = useCallback(
    (clientX: number, clientY: number, from: string): string | null => {
      const nodeId = nearestNodeAt(clientX, clientY)
      if (!nodeId || nodeId === from) return null
      const state = useJunqi.getState()
      const seat = state.setupSeat
      const node = nodesById[nodeId]
      if (!node || node.seat !== seat || node.kind === 'camp') return null
      return state.layouts[seat][nodeId] ? nodeId : null
    },
    [nearestNodeAt],
  )

  // 移动端落点触控热区：按整体缩放补偿到屏幕上至少 24px（板面坐标上限见 MAX_TOUCH_HIT_PX）
  const nodeHitSize = useMemo(() => {
    if (touchScale <= 0) return NODE_HIT
    const required = Math.ceil(MIN_TOUCH_TARGET_PX / touchScale)
    return Math.min(Math.max(required, NODE_HIT), MAX_TOUCH_HIT_PX)
  }, [touchScale])

  const pieceEntries = useMemo(() => {
    const entries: Array<[string, Piece]> = []
    for (const [nodeId, piece] of Object.entries(displayBoard)) {
      if (piece) entries.push([nodeId, piece])
    }
    return entries
  }, [displayBoard])

  const publicOnly =
    onlineMode &&
    mySeat === null &&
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

  // 键盘选子的读屏实时播报：选中 / 取消与可落点数量。
  // 按选中变化在渲染期重置文案（与 markResetKey 同一模式），避免在 effect 中同步 setState
  const [announcementState, setAnnouncementState] = useState<{
    selected: string | null
    text: string
  }>({ selected: null, text: '' })
  let boardAnnouncement = announcementState.text
  if (announcementState.selected !== selectedNode) {
    const previous = announcementState.selected
    let text = boardAnnouncement
    if (!selectedNode) {
      if (previous !== null) text = '已取消选中'
    } else {
      const node = nodesById[selectedNode]
      if (node) {
        const piece = displayBoard[selectedNode]
        const pieceText = piece
          ? isPieceFaceUp(piece)
            ? PIECE_DEFS[piece.type].name
            : '未知棋子'
          : null
        const label = describeNode(
          { seat: node.seat, row: node.r, col: node.c, kind: node.kind },
          pieceText,
        )
        const legalCount =
          stage === 'play' && replayIndex === null && !handoff && !paused ? legalTargets.size : 0
        text = legalCount > 0 ? `已选中${label}，有 ${legalCount} 处可落子` : `已选中${label}`
      }
    }
    setAnnouncementState({ selected: selectedNode, text })
    boardAnnouncement = text
  }

  // 暗棋中右键（桌面）或长按（移动端）任意翻面棋子，打开本地标记面板
  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    pressOrigin.current = null
  }, [])

  // 事件回调一律从 store 取最新状态，保持函数引用稳定，让 NodeHit 等子组件可以跳过重渲染
  const startLongPress = useCallback(
    (nodeId: string, event: PointerEvent<HTMLButtonElement>) => {
      if (!isMobile) return
      const current = useJunqi.getState()
      const { stage: currentStage, game: currentGame, replayIndex: currentReplay, handoff: currentHandoff } = current
      const liveNow =
        currentStage === 'play' &&
        currentReplay === null &&
        !currentHandoff &&
        !current.paused &&
        current.modal === 'none' &&
        currentGame?.winner == null
      if (!liveNow) return
      const piece = currentGame?.board[nodeId]
      if (!piece || isPieceFaceUpInState(current, piece)) return
      const pieceMoveCount = currentGame?.moveCount
      clearLongPress()
      longPressFired.current = false
      pressOrigin.current = { x: event.clientX, y: event.clientY }
      longPressTimer.current = window.setTimeout(() => {
        longPressTimer.current = null
        // 460ms 期间可能已有弹窗 / 交接幕布 / 暂停 / 终局到达，触发前重新读取最新状态
        const latest = useJunqi.getState()
        const stillLive =
          latest.stage === 'play' &&
          latest.replayIndex === null &&
          !latest.handoff &&
          !latest.paused &&
          latest.modal === 'none' &&
          latest.game?.winner == null
        const pieceStillAtNode =
          latest.game?.board[nodeId]?.id === piece.id &&
          latest.game?.moveCount === pieceMoveCount
        if (!stillLive || !pieceStillAtNode) {
          pressOrigin.current = null
          return
        }
        longPressFired.current = true
        setMarkTarget({ nodeId, pieceId: piece.id })
      }, 460)
    },
    [isMobile, clearLongPress],
  )

  const handleNodePointerDown = useCallback(
    (nodeId: string, event: PointerEvent<HTMLButtonElement>) => {
      // 触控 / 笔输入命中区经缩放补偿后相互重叠，按最近落点中心重映射到真实目标
      const mapped =
        event.pointerType === 'mouse'
          ? nodeId
          : (nearestNodeAt(event.clientX, event.clientY) ?? nodeId)
      startLongPress(mapped, event)
      const current = useJunqi.getState()
      if (!canEditSetupInState(current)) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (!current.layouts[current.setupSeat]?.[mapped]) return
      if (
        pendingSetupDrag.current &&
        pendingSetupDrag.current.pointerId !== event.pointerId
      ) {
        pendingSetupDrag.current = null
        draggingSetupRef.current = false
        setSetupDrag(null)
        return
      }
      pendingSetupDrag.current = {
        from: mapped,
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // 某些浏览器在指针已释放时会抛错，忽略即可，仍可依靠节点内事件完成交换
      }
    },
    [startLongPress, nearestNodeAt],
  )

  const handlePointerMove = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const origin = pressOrigin.current
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) {
      clearLongPress()
    }
    const pending = pendingSetupDrag.current
    if (!pending || event.pointerId !== pending.pointerId) return
    const distance = Math.hypot(event.clientX - pending.x, event.clientY - pending.y)
    if (!draggingSetupRef.current) {
      if (distance <= 8) return
      const state = useJunqi.getState()
      if (!canEditSetupInState(state) || !state.layouts[state.setupSeat]?.[pending.from]) {
        pendingSetupDrag.current = null
        setSetupDrag(null)
        return
      }
      draggingSetupRef.current = true
      if (state.setupSelected) useJunqi.setState({ setupSelected: null })
    }
    const board = boardRef.current
    const rect = board?.getBoundingClientRect()
    if (!rect || rect.width === 0) return
    const x = ((event.clientX - rect.left) / rect.width) * BOARD_SIZE
    const y = ((event.clientY - rect.top) / rect.height) * BOARD_SIZE
    const target = resolveSetupDragTarget(event.clientX, event.clientY, pending.from)
    setSetupDrag({ from: pending.from, x, y, target })
  }, [clearLongPress, resolveSetupDragTarget])

  const handleNodePointerUp = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      clearLongPress()
      const pending = pendingSetupDrag.current
      if (!pending || event.pointerId !== pending.pointerId) return
      pendingSetupDrag.current = null
      if (!draggingSetupRef.current) return
      draggingSetupRef.current = false
      const target = resolveSetupDragTarget(event.clientX, event.clientY, pending.from)
      setSetupDrag(null)
      // 拖拽结束后浏览器可能补发一次 click，压掉它避免额外选中 / 交换
      suppressSetupClickRef.current = true
      window.setTimeout(() => {
        suppressSetupClickRef.current = false
      }, 0)
      if (target && target !== pending.from) {
        useJunqi.getState().swapSetupNodes(pending.from, target)
      }
    },
    [clearLongPress, resolveSetupDragTarget],
  )

  const handleNodePointerCancel = useCallback(() => {
    clearLongPress()
    longPressFired.current = false
    pendingSetupDrag.current = null
    draggingSetupRef.current = false
    setSetupDrag(null)
  }, [clearLongPress])

  const handleNodeClick = useCallback(
    (nodeId: string, event: MouseEvent<HTMLButtonElement>) => {
      if (suppressSetupClickRef.current) {
        suppressSetupClickRef.current = false
        return
      }
      // 长按已经打开标记面板时，抬手不再触发选子
      if (longPressFired.current) {
        longPressFired.current = false
        return
      }
      // 键盘 Enter 触发的 click 没有指针坐标（detail=0），直接使用按钮自身落点；
      // 指针点击按最近落点中心重映射，触控热区重叠时也能选中离指尖最近的落点
      const mapped =
        event.detail === 0 || (event.clientX === 0 && event.clientY === 0)
          ? nodeId
          : (nearestNodeAt(event.clientX, event.clientY) ?? nodeId)
      const current = useJunqi.getState()
      if (current.handoff || current.replayIndex !== null) return
      if (current.stage === 'setup') current.selectSetupNode(mapped)
      else if (current.stage === 'play') current.selectBoardNode(mapped)
    },
    [nearestNodeAt],
  )

  const handleContextMenu = useCallback(
    (event: MouseEvent<HTMLButtonElement>, nodeId: string) => {
      // 触控热区重叠时按最近落点重映射；鼠标命中圆内最近落点恒为按钮自身
      const mapped = nearestNodeAt(event.clientX, event.clientY) ?? nodeId
      const current = useJunqi.getState()
      const { stage: currentStage, game: currentGame, replayIndex: currentReplay, handoff: currentHandoff } = current
      const liveNow =
        currentStage === 'play' &&
        currentReplay === null &&
        !currentHandoff &&
        !current.paused &&
        current.modal === 'none' &&
        currentGame?.winner == null
      if (!liveNow) return
      const piece = currentGame?.board[mapped]
      if (!piece || isPieceFaceUpInState(current, piece)) {
        if (isMobile) event.preventDefault()
        return
      }
      event.preventDefault()
      clearLongPress()
      if (isMobile) longPressFired.current = true
      setMarkTarget({ nodeId: mapped, pieceId: piece.id })
    },
    [isMobile, clearLongPress, nearestNodeAt],
  )

  const handleNodeEnter = useCallback((nodeId: string) => setHoveredNode(nodeId), [])
  const handleNodeLeave = useCallback(
    (nodeId: string) => setHoveredNode((current) => (current === nodeId ? null : current)),
    [],
  )
  const handleNodeFocus = useCallback((nodeId: string) => setRovingNodeId(nodeId), [])
  const handleNodeKeyDown = useCallback(
    (nodeId: string, event: KeyboardEvent<HTMLButtonElement>) => {
      const direction = event.key
      if (
        direction !== 'ArrowUp' &&
        direction !== 'ArrowDown' &&
        direction !== 'ArrowLeft' &&
        direction !== 'ArrowRight'
      ) {
        return
      }
      const nextNodeId = findDirectionalNeighbor(nodeId, direction as BoardArrowDirection, positions)
      if (!nextNodeId) return
      event.preventDefault()
      event.stopPropagation()
      setRovingNodeId(nextNodeId)
      boardRef.current
        ?.querySelector<HTMLButtonElement>(`button.node-hit[data-node="${nextNodeId}"]`)
        ?.focus()
    },
    [positions],
  )
  const nodeHitHandlers = useMemo<NodeHitHandlers>(
    () => ({
      onClick: handleNodeClick,
      onPointerDown: handleNodePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handleNodePointerUp,
      onPointerLeave: clearLongPress,
      onPointerCancel: handleNodePointerCancel,
      onContextMenu: handleContextMenu,
      onMouseEnter: handleNodeEnter,
      onMouseLeave: handleNodeLeave,
      onFocus: handleNodeFocus,
      onKeyDown: handleNodeKeyDown,
    }),
    [
      handleNodeClick,
      handleNodePointerDown,
      handlePointerMove,
      handleNodePointerUp,
      clearLongPress,
      handleNodePointerCancel,
      handleContextMenu,
      handleNodeEnter,
      handleNodeLeave,
      handleNodeFocus,
      handleNodeKeyDown,
    ],
  )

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

  const lastMove = displayGame?.lastMove ?? null
  const moverSeat = displayGame?.record?.seat ?? null
  const moveRecord = displayGame?.record ?? null
  const currentMoveKey = moveRecord?.index ?? null
  // 用局面实例、新走子序号 + 走子内容签名识别“新走子”：
  // 重置局面后重复同一步也会因 moveSeq 递增重新闪烁；
  // 同一局面的联机快照克隆（聊天等重广播）moveSeq 与内容不变，不会重复触发闪烁
  const moveSignature = moveRecord
    ? `${gameInstanceId ?? ''}|${moveSeq}|${currentMoveKey}|${moveRecord.pieceId}|${moveRecord.pieceType}|${moveRecord.from}|${moveRecord.to}|${moveRecord.outcome}`
    : null
  const [flashMove, setFlashMove] = useState<{ key: number; seq: number } | null>(null)
  const flashSeqRef = useRef(0)
  const flashTimerRef = useRef<number | null>(null)
  const lastMoveSignatureRef = useRef<string | null>(moveSignature)
  const lastMoveKeyRef = useRef<number | null>(currentMoveKey)
  const simpleFx = settings.battleFxLevel === 'simple' || settings.lowPerformanceMode

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    },
    [],
  )

  // 新走子或复盘向前步进时短暂强调最后一步；回退或首次挂载不补闪。
  // 统一在这里管理闪烁计时器，重置局面时立即取消上一轮计时，避免旧计时器晚到清掉新走子的闪烁
  useEffect(() => {
    const previousSignature = lastMoveSignatureRef.current
    const previousKey = lastMoveKeyRef.current
    lastMoveSignatureRef.current = moveSignature
    lastMoveKeyRef.current = currentMoveKey
    if (moveSignature === null || currentMoveKey === null) {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = null
      }
      return
    }
    if (moveSignature === previousSignature) return
    if (previousKey !== null && currentMoveKey < previousKey) {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current)
        flashTimerRef.current = null
      }
      setFlashMove(null)
      return
    }
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashSeqRef.current += 1
    const token = flashSeqRef.current
    setFlashMove({ key: currentMoveKey, seq: token })
    const duration = motionReduced ? 450 : 1200
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null
      setFlashMove((current) => (current?.seq === token ? null : current))
    }, duration)
  }, [moveSignature, currentMoveKey, motionReduced])

  const movePath = lastMove ? (lastMove.path ?? [lastMove.from, lastMove.to]) : null
  const movePathKey = movePath ? movePath.join('|') : ''
  // 路径点按 movePathKey 缓存，保证未走子时引用稳定，走子棋子的 travel 不会在无关重渲染中变化
  const trailPoints = useMemo(
    () => (movePath ? movePath.map((id) => positions[id]).filter((point) => Boolean(point)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [movePathKey, positions],
  )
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
  const travelMs = motionReduced ? 0 : travelDuration(Math.max(0, trailPoints.length - 1))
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
  const impactKind: BoardEffect['kind'] | null =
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
  const isVerticalNode = (nodeId: string) => {
    const territory = nodesById[nodeId]?.seat ?? null
    return territory !== null && seatIsVertical(territory, perspective)
  }
  // 同归于尽、被对方吃掉或踩雷时，进攻方不会停在目标点，仍保留攻击位置红框
  const destinationSlotId =
    animateMoveStep && lastMove !== null && moveRecord !== null && trailPoints.length > 1
      ? lastMove.to
      : null
  // 同归于尽时目标格最终为空，用独立红框占位；被对方吃掉（defenderWins）时
  // 目标格仍有防守棋子，直接在该棋子上复用与移动 / 吃子相同的最后一步红框
  const emptyTargetFramePos =
    lastMove && displayGame?.record?.outcome === 'bothDie' ? positions[lastMove.to] : null
  const emptyTargetFrameVertical = lastMove ? isVerticalNode(lastMove.to) : false

  const defaultNodeId = nodes[0]?.id ?? null
  const tabbableNodeId =
    rovingNodeId && nodesById[rovingNodeId] ? rovingNodeId : defaultNodeId

  return (
    <>
      <div
        ref={boardRef}
        className={`board stage-${stage}${handoff ? ' is-handoff' : ''}${
          replayBackward ? ' is-replay-back' : ''
        }${setupDrag ? ' is-setup-dragging' : ''}`}
        role="group"
        aria-label="军棋棋盘"
        style={{ left: BOARD_LEFT, top: BOARD_TOP, width: BOARD_SIZE, height: BOARD_SIZE }}
      >
      <div className="board-emblem" aria-hidden="true">
        <svg viewBox="0 0 220 220" aria-hidden="true" focusable="false">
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
      <BoardDecor />
      <BoardStaticLines perspective={perspective} />
      <BoardLines
        perspective={perspective}
        board={displayBoard}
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
            aria-hidden="true"
            style={{
              left: p.x,
              top: p.y,
              ...(occupied
                ? {
                    width: vertical ? PIECE_H : PIECE_W,
                    height: vertical ? PIECE_W : PIECE_H,
                  }
                : {}),
            }}
          />
        )
      })}

      {emptyTargetFramePos && (
        <span
          className={`last-move-frame${emptyTargetFrameVertical ? ' vertical' : ''}`}
          style={{ left: emptyTargetFramePos.x, top: emptyTargetFramePos.y }}
        />
      )}

      {nodes.map((node: BoardNode) => {
        const p = positions[node.id]
        const hitPiece = displayBoard[node.id]
        const pieceLabel = hitPiece
          ? isPieceFaceUp(hitPiece)
            ? PIECE_DEFS[hitPiece.type].name
            : '未知棋子'
          : null
        const nodeSelected = selectedNode === node.id
        const isLegalTarget = legalTargets.has(node.id)
        // 选中 / 可落子状态暴露到 aria 名称，读屏用户无需依赖灰色移动标记
        const ariaLabel = `${describeNode(
          { seat: node.seat, row: node.r, col: node.c, kind: node.kind },
          pieceLabel,
        )}${nodeSelected ? '，已选中' : isLegalTarget ? '，可落子' : ''}`
        return (
          <NodeHit
            key={`hit-${node.id}`}
            nodeId={node.id}
            x={p.x}
            y={p.y}
            handlers={nodeHitHandlers}
            ariaLabel={ariaLabel}
            tabIndex={node.id === tabbableNodeId ? 0 : -1}
            size={nodeHitSize}
            selected={nodeSelected}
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
            focused={stage === 'setup' && setupFocusNode === nodeId}
            dragging={setupDrag?.from === nodeId}
            active={live && piece.owner === turnSeat}
            hovered={
              live &&
              hoveredNode === nodeId &&
              piece.owner === turnSeat &&
              selectedNode !== nodeId
            }
            lastMoveState={
              lastMove?.to === nodeId &&
              moverSeat !== null &&
              (piece.owner === moverSeat || moveRecord?.outcome === 'defenderWins')
                ? flashMove?.key === moveRecord?.index
                  ? 'flash'
                  : 'settled'
                : null
            }
            colorBlind={settings.colorBlindAssist}
            vertical={vertical}
            textRotation={textRotation}
            mark={marks[piece.id] ?? null}
            moved={movedPieceIds.has(piece.id)}
            showMovedMarker={settings.showMovedMarker}
            travel={travel}
            reducedMotion={motionReduced}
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
          lastMoveState={null}
          colorBlind={settings.colorBlindAssist}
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
          lastMoveState={null}
          colorBlind={settings.colorBlindAssist}
          vertical={ghostTerritory !== null && seatIsVertical(ghostTerritory, perspective)}
          textRotation={ghostTilt === -1 ? 90 : ghostTilt === 1 ? -90 : 0}
          mark={marks[combatGhost.piece.id] ?? null}
          travel={combatGhost.travel}
          reducedMotion={motionReduced}
          animateOnMount
          hideOnArrive
        />
      )}

      {setupDrag?.target && positions[setupDrag.target] && (
        <span
          className={`setup-drop-target${
            isVerticalNode(setupDrag.target) ? ' vertical' : ''
          }`}
          style={{
            left: positions[setupDrag.target].x,
            top: positions[setupDrag.target].y,
          }}
          aria-hidden="true"
        />
      )}

      {setupDrag &&
        (() => {
          const piece = displayBoard[setupDrag.from]
          const territory = nodesById[setupDrag.from]?.seat ?? null
          if (!piece) return null
          const vertical = territory !== null && seatIsVertical(territory, perspective)
          const tilt = territory !== null ? seatTilt(territory, perspective) : 0
          return (
            <div
              className="setup-drag-ghost"
              style={{ left: setupDrag.x, top: setupDrag.y }}
              aria-hidden="true"
            >
              <PieceView
                piece={piece}
                nodeId={setupDrag.from}
                x={0}
                y={0}
                wordMode={settings.wordMode}
                faceUp
                selected={false}
                invalid={false}
                focused={false}
                dragging={false}
                active={false}
                hovered={false}
                lastMoveState={null}
                colorBlind={settings.colorBlindAssist}
                vertical={vertical}
                textRotation={tilt === -1 ? 90 : tilt === 1 ? -90 : 0}
                mark={null}
              />
            </div>
          )
        })()}

      <BoardFx
        perspective={perspective}
        suppressKind={delayedImpact ? delayedImpact.kind : null}
        simpleFx={simpleFx}
      />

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
          {delayedImpact.kind === 'boom' && !simpleFx && <FxParticles />}
          <span className="fx-core" />
        </div>
      )}

      {paused && stage === 'play' && settings.mode !== 'online' && replayIndex === null && !handoff && (
        <div className="board-paused" role="status" aria-live="polite">
          <span className="board-paused-badge">已暂停</span>
          <span className="board-paused-hint">回合计时与电脑思考已冻结</span>
          <button
            type="button"
            className="btn btn-gold board-paused-btn"
            onClick={() => useJunqi.getState().togglePause()}
          >
            继续
          </button>
        </div>
      )}

      {/* 键盘选子 / 取消的读屏实时播报区 */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {boardAnnouncement}
      </div>

      </div>

      {markTarget &&
        isMobile &&
        createPortal(
          <div className="mark-layer mobile-mark-layer">
            <MarkPicker
              x={0}
              y={0}
              current={marks[markTarget.pieceId] ?? null}
              onSelect={(mark) => {
                longPressFired.current = false
                setPieceMark(markTarget.pieceId, mark)
                setMarkTarget(null)
              }}
              onClear={() => {
                longPressFired.current = false
                setPieceMark(markTarget.pieceId, null)
                setMarkTarget(null)
              }}
              onClose={() => {
                longPressFired.current = false
                setMarkTarget(null)
              }}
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
            current={marks[markTarget.pieceId] ?? null}
            onSelect={(mark) => {
              longPressFired.current = false
              setPieceMark(markTarget.pieceId, mark)
              setMarkTarget(null)
            }}
            onClear={() => {
              longPressFired.current = false
              setPieceMark(markTarget.pieceId, null)
              setMarkTarget(null)
            }}
            onClose={() => {
              longPressFired.current = false
              setMarkTarget(null)
            }}
          />
        </div>
      )}
    </>
  )
})
