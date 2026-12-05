import { useMemo } from 'react'
import {
  boardFromLayouts,
  campNodeIds,
  centerNodeIds,
  hqNodeIds,
  nodes,
  railEdges,
  railNodeIds,
  rotatedNodePos,
  seatIsVertical,
  roadEdges,
} from '../game/board'
import { canSeePiece } from '../game/view'
import type { BoardNode, Piece, RailEdge, Seat, Vec } from '../game/types'
import { useJunqi, visibleLayoutErrorNodes } from '../store/gameStore'
import {
  BOARD_LEFT,
  BOARD_SIZE,
  BOARD_TOP,
  CAMP_RADIUS,
  CENTER_SIZE,
  NODE_HIT,
  toBoardPx,
  UNIT,
} from '../ui/constants'
import { PieceView } from './PieceView'

const railPath = (edge: RailEdge, positions: Record<string, Vec>): string => {
  const a = positions[edge.a]
  const b = positions[edge.b]
  if (!edge.arc) return `M ${a.x} ${a.y} L ${b.x} ${b.y}`
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const len = Math.hypot(mx, my) || 1
  const cx = mx + (mx / len) * 11
  const cy = my + (my / len) * 11
  return `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`
}

function BoardLines({ perspective }: { perspective: Seat }) {
  const positions = useMemo(() => {
    const result: Record<string, Vec> = {}
    for (const node of nodes) result[node.id] = toBoardPx(rotatedNodePos(node, perspective))
    return result
  }, [perspective])

  return (
    <svg className="board-svg" viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} aria-hidden="true">
      <defs>
        <pattern id="board-net" width={UNIT} height={UNIT} patternUnits="userSpaceOnUse">
          <path
            d={`M 0 0 L ${UNIT} ${UNIT} M ${UNIT} 0 L 0 ${UNIT}`}
            stroke="#b8d089"
            strokeWidth="0.8"
            opacity="0.5"
          />
        </pattern>
        <radialGradient id="net-fade" cx="50%" cy="50%" r="52%">
          <stop offset="52%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#000000" />
        </radialGradient>
        <mask id="net-mask">
          <rect x="0" y="0" width={BOARD_SIZE} height={BOARD_SIZE} fill="url(#net-fade)" />
        </mask>
      </defs>

      <rect
        x="0"
        y="0"
        width={BOARD_SIZE}
        height={BOARD_SIZE}
        fill="url(#board-net)"
        opacity="0.34"
        mask="url(#net-mask)"
      />

      <g className="roads">
        {roadEdges.map(([a, b]) => (
          <line
            key={`road-under-${a}-${b}`}
            x1={positions[a].x}
            y1={positions[a].y}
            x2={positions[b].x}
            y2={positions[b].y}
            stroke="#1d2a10"
            strokeWidth="3.6"
            strokeLinecap="round"
            opacity="0.55"
          />
        ))}
        {roadEdges.map(([a, b]) => (
          <line
            key={`road-${a}-${b}`}
            x1={positions[a].x}
            y1={positions[a].y}
            x2={positions[b].x}
            y2={positions[b].y}
            stroke="#8aa85d"
            strokeWidth="1.7"
            strokeLinecap="round"
            opacity="0.72"
          />
        ))}
      </g>

      <g className="rails">
        {railEdges.map((edge) => (
          <path
            key={`rail-under-${edge.id}`}
            d={railPath(edge, positions)}
            stroke="#253a45"
            strokeWidth="10"
            strokeLinecap="round"
            fill="none"
          />
        ))}
        {railEdges.map((edge) => (
          <path
            key={`rail-${edge.id}`}
            d={railPath(edge, positions)}
            stroke="#8ca8ba"
            strokeWidth="6.8"
            strokeLinecap="round"
            fill="none"
          />
        ))}
        {[...railNodeIds].map((nodeId) => (
          <circle
            key={`rail-joint-${nodeId}`}
            cx={positions[nodeId].x}
            cy={positions[nodeId].y}
            r="4.6"
            fill="#8ca8ba"
            stroke="#253a45"
            strokeWidth="1.3"
          />
        ))}
        {railEdges.map((edge) => (
          <path
            key={`rail-dash-${edge.id}`}
            d={railPath(edge, positions)}
            stroke="#edf6fa"
            strokeWidth="1.15"
            strokeLinecap="butt"
            strokeDasharray="10 13"
            fill="none"
            opacity="0.95"
          />
        ))}
      </g>

      <g className="node-dots">
        {nodes.map((node) =>
          node.kind === 'normal' ? (
            <circle
              key={`dot-${node.id}`}
              cx={positions[node.id].x}
              cy={positions[node.id].y}
              r="1.5"
              fill="#1b280f"
              opacity="0.55"
            />
          ) : null,
        )}
      </g>

      <g className="hqs">
        {hqNodeIds.map((nodeId) => {
          const p = positions[nodeId]
          return (
            <g key={`hq-${nodeId}`}>
              <rect
                x={p.x - 11.5}
                y={p.y - 11.5}
                width="23"
                height="23"
                rx="4"
                fill="rgba(78,58,18,0.42)"
                stroke="#d3ab52"
                strokeWidth="2.6"
              />
              <rect
                x={p.x - 7.5}
                y={p.y - 7.5}
                width="15"
                height="15"
                rx="2.4"
                fill="none"
                stroke="rgba(255,226,142,0.4)"
                strokeWidth="1"
              />
              <path
                d={`M ${p.x} ${p.y - 4.4} L ${p.x + 1.4} ${p.y - 1.4} L ${p.x + 4.4} ${p.y} L ${p.x + 1.4} ${p.y + 1.4} L ${p.x} ${p.y + 4.4} L ${p.x - 1.4} ${p.y + 1.4} L ${p.x - 4.4} ${p.y} L ${p.x - 1.4} ${p.y - 1.4} Z`}
                fill="rgba(255,220,130,0.55)"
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
                fill="rgba(23,33,14,0.58)"
                stroke="#b8895c"
                strokeWidth="3.3"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={CAMP_RADIUS - 3}
                fill="none"
                stroke="rgba(255,238,205,0.2)"
                strokeWidth="1.1"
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
                width={half * 2}
                height={half * 2}
                rx="3.3"
                fill="rgba(24,35,20,0.72)"
                stroke="#8ca8ba"
                strokeWidth="3.3"
              />
              <rect
                x={p.x - half + 2.6}
                y={p.y - half + 2.6}
                width={half * 2 - 5.2}
                height={half * 2 - 5.2}
                rx="2"
                fill="none"
                stroke="rgba(220,238,246,0.28)"
                strokeWidth="1"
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
  const displayGame = replayIndex !== null ? timeline[replayIndex] : game
  const displayBoard =
    stage === 'setup' ? boardFromLayouts(layouts) : (displayGame?.board ?? {})
  const revealedFlags = displayGame?.revealedFlags ?? { 0: false, 1: false, 2: false, 3: false }
  const viewerSeat: Seat | null =
    stage === 'setup'
      ? state.setupSeat
      : replayIndex !== null || stage === 'end' || displayGame?.winner != null
        ? null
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

  const positions = useMemo(() => {
    const result: Record<string, Vec> = {}
    for (const node of nodes) result[node.id] = toBoardPx(rotatedNodePos(node, perspective))
    return result
  }, [perspective])

  const pieceEntries: Array<[string, Piece]> = []
  for (const [nodeId, piece] of Object.entries(displayBoard)) {
    if (piece) pieceEntries.push([nodeId, piece])
  }

  const handleNode = (nodeId: string) => {
    if (state.handoff || replayIndex !== null) return
    if (stage === 'setup') state.selectSetupNode(nodeId)
    else if (stage === 'play') state.selectBoardNode(nodeId)
  }

  const effectPos = state.effect ? positions[state.effect.nodeId] : null
  const lastMove = displayGame?.lastMove ?? null

  return (
    <div
      className={`board stage-${stage}${state.handoff ? ' is-handoff' : ''}`}
      style={{ left: BOARD_LEFT, top: BOARD_TOP, width: BOARD_SIZE, height: BOARD_SIZE }}
    >
      <div className="board-vignette" />
      <BoardLines perspective={perspective} />

      {lastMove && (
        <>
          {[lastMove.from, lastMove.to].map((nodeId) => {
            const p = positions[nodeId]
            return (
              <span
                key={`last-${nodeId}`}
                className="last-move-mark"
                style={{ left: p.x - 17, top: p.y - 17 }}
              />
            )
          })}
        </>
      )}

      {[...legalTargets].map((nodeId) => {
        const p = positions[nodeId]
        const occupied = Boolean(displayBoard[nodeId])
        return (
          <span
            key={`target-${nodeId}`}
            className={`move-marker ${occupied ? 'capture' : 'empty'}`}
            style={{ left: p.x, top: p.y }}
          />
        )
      })}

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
            onClick={() => handleNode(node.id)}
          />
        )
      })}

      {pieceEntries.map(([nodeId, piece]) => {
        const p = positions[nodeId]
        const faceUp = canSeePiece(piece, viewerSeat, settings.visibility, revealedFlags)
        return (
          <PieceView
            key={piece.id}
            piece={piece}
            x={p.x}
            y={p.y}
            wordMode={settings.wordMode}
            faceUp={faceUp}
            selected={selectedNode === nodeId}
            invalid={setupInvalid.has(nodeId)}
            active={live && piece.owner === turnSeat}
            vertical={seatIsVertical(piece.owner, perspective)}
          />
        )
      })}

      {state.effect && effectPos && (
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
    </div>
  )
}
