import { memo, useLayoutEffect, useRef } from 'react'
import { PIECE_DEFS } from '../game/pieces'
import { seatShape } from '../game/relations'
import type { Piece, PieceMark, Vec } from '../game/types'
import { PIECE_H, PIECE_W, travelDuration } from '../ui/constants'
import { PieceMarkBadge } from './PieceMark'
import { PieceGlyph } from './PieceGlyph'
import { SeatShapeIcon } from './SeatShapeIcon'

export interface PieceTravel {
  key: number
  points: Vec[]
}

interface PieceViewProps {
  piece: Piece
  nodeId: string
  x: number
  y: number
  wordMode: 'two' | 'one'
  faceUp: boolean
  selected: boolean
  invalid: boolean
  focused?: boolean
  dragging?: boolean
  active: boolean
  hovered: boolean
  lastMoveState: 'flash' | 'settled' | null
  colorBlind: boolean
  vertical: boolean
  textRotation: number
  mark: PieceMark | null
  moved?: boolean
  showMovedMarker?: boolean
  travel?: PieceTravel | null
  // 实际生效动画档位为减弱 / 低性能时不播放位移动画，棋子直接落在终点
  reducedMotion?: boolean
  // 棋子在战斗后消失（被吃 / 同归于尽）时由补位棋子挂载即播放，并在抵达后隐藏
  animateOnMount?: boolean
  hideOnArrive?: boolean
  // 静态棋子延时隐藏：被吃棋子在进攻方抵达前保持可见
  hideAfterMs?: number
}

function PieceViewBase({
  piece,
  nodeId,
  x,
  y,
  wordMode,
  faceUp,
  selected,
  invalid,
  focused = false,
  dragging = false,
  active,
  hovered,
  lastMoveState,
  colorBlind,
  vertical,
  textRotation,
  mark,
  moved = false,
  showMovedMarker = false,
  travel,
  reducedMotion = false,
  animateOnMount = false,
  hideOnArrive = false,
  hideAfterMs,
}: PieceViewProps) {
  const def = PIECE_DEFS[piece.type]
  const label = wordMode === 'one' ? def.oneChar : def.name
  const width = vertical ? PIECE_H : PIECE_W
  const height = vertical ? PIECE_W : PIECE_H
  const elementRef = useRef<HTMLDivElement>(null)
  // 初始挂载时如果已经有历史走子，不再补播动画；只有组件存活期间出现新走子才播放。
  // 战斗后消失的棋子是临时挂载的，需要从挂载那一刻立即播放。
  const travelKeyRef = useRef<number | null>(animateOnMount ? null : (travel?.key ?? null))
  const travelRef = useRef<PieceTravel | null>(travel ?? null)
  const travelKey = travel?.key ?? null

  useLayoutEffect(() => {
    travelRef.current = travel ?? null
  }, [travel])

  // 沿真实行走路径逐段播放动画，避免铁路弯道时从起点直线飞到终点而穿出地图。
  // 动画只驱动 transform 位移（相对终点坐标），不改 left/top：轨迹完全相同，但不再逐帧触发布局。
  useLayoutEffect(() => {
    const element = elementRef.current
    const current = travelRef.current
    if (!element || !current || current.points.length < 2) {
      travelKeyRef.current = null
      if (element && hideOnArrive) element.style.visibility = 'hidden'
      return
    }
    if (reducedMotion) {
      // 减弱动画 / 低性能：不做位移插值，静态坐标已在终点
      travelKeyRef.current = current.key
      element.style.transition = ''
      element.style.visibility = hideOnArrive ? 'hidden' : ''
      return
    }
    if (travelKeyRef.current === current.key) return
    travelKeyRef.current = current.key

    const points = current.points
    const segments = points.length - 1
    const duration = travelDuration(segments)
    // 棋子的静态 left/top 已经是终点位置，首帧偏移量 = 路径点 - 终点
    const destination = points[segments]
    element.style.transition = 'none'
    element.style.visibility = ''
    const animation = element.animate(
      points.map((point, index) => ({
        transform: `translate(${point.x - destination.x}px, ${point.y - destination.y}px)`,
        offset: index / segments,
      })),
      { duration, easing: 'linear', fill: 'both' },
    )
    animation.onfinish = () => {
      element.style.transition = ''
      if (hideOnArrive) element.style.visibility = 'hidden'
      animation.cancel()
    }
    return () => {
      animation.cancel()
      element.style.transition = ''
      travelKeyRef.current = null
    }
  }, [travelKey, width, height, hideOnArrive, reducedMotion])

  // 被吃棋子先停留在目标点，等进攻方抵达后再消失
  useLayoutEffect(() => {
    const element = elementRef.current
    if (!element || hideAfterMs === undefined) return
    element.style.visibility = ''
    const timer = window.setTimeout(() => {
      element.style.visibility = 'hidden'
    }, hideAfterMs)
    return () => {
      window.clearTimeout(timer)
      element.style.visibility = ''
    }
  }, [hideAfterMs])

  const seatName = ['下方', '右方', '上方', '左方'][piece.owner] ?? ''
  const pieceAriaLabel = faceUp ? `${def.name}（${seatName}）` : `未知棋子（${seatName}）`
  const classes = [
    'piece',
    `owner-${piece.owner}`,
    faceUp ? `type-${piece.type}` : '',
    vertical ? 'vertical' : 'horizontal',
    wordMode === 'one' ? 'one-word' : 'two-word',
    faceUp ? 'face-up' : 'face-down',
    selected ? 'selected' : '',
    invalid ? 'invalid' : '',
    focused ? 'setup-focus' : '',
    dragging ? 'drag-source' : '',
    active ? 'active-piece' : '',
    hovered ? 'hovered' : '',
    lastMoveState === 'flash' ? 'last-move-flash' : '',
    lastMoveState === 'settled' ? 'last-move-settled' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const shape = seatShape(piece.owner)
  const rotationClass =
    textRotation === 90
      ? ' rot-90'
      : textRotation === -90
        ? ' rot-neg90'
        : textRotation === 180
          ? ' rot-180'
          : ''
  const rotationStyle = textRotation ? { transform: `rotate(${textRotation}deg)` } : undefined

  return (
    <div
      ref={elementRef}
      className={classes}
      data-node={nodeId}
      data-piece-id={piece.id}
      style={{
        left: x - width / 2,
        top: y - height / 2,
        width,
        height,
      }}
      title={pieceAriaLabel}
      aria-label={pieceAriaLabel}
    >
      {faceUp ? (
        <>
          <PieceGlyph type={piece.type} wordMode={wordMode} rotation={textRotation} />
          <span
            className="piece-label"
            style={textRotation ? { transform: `rotate(${textRotation}deg)` } : undefined}
          >
            {label}
          </span>
        </>
      ) : (
        <>
          <span className="piece-back" aria-label="未知棋子">
            <span className="piece-back-emblem" aria-hidden="true">
              ✦
            </span>
          </span>
          {moved && showMovedMarker && <span className="piece-moved-mark" aria-hidden="true" />}
          {mark && <PieceMarkBadge mark={mark} rotation={textRotation} />}
        </>
      )}
      <span className="piece-gloss" aria-hidden="true" />
      {lastMoveState === 'flash' && <span className="piece-last-move-ring" aria-hidden="true" />}
      {colorBlind && (
        <span
          className={`piece-seat-shape shape-${shape}${rotationClass}`}
          style={rotationStyle}
          aria-hidden="true"
        >
          <SeatShapeIcon shape={shape} />
        </span>
      )}
    </div>
  )
}

const arePieceViewPropsEqual = (prev: PieceViewProps, next: PieceViewProps): boolean => {
  if (
    prev.nodeId !== next.nodeId ||
    prev.x !== next.x ||
    prev.y !== next.y ||
    prev.wordMode !== next.wordMode ||
    prev.faceUp !== next.faceUp ||
    prev.selected !== next.selected ||
    prev.invalid !== next.invalid ||
    prev.focused !== next.focused ||
    prev.dragging !== next.dragging ||
    prev.active !== next.active ||
    prev.hovered !== next.hovered ||
    prev.lastMoveState !== next.lastMoveState ||
    prev.colorBlind !== next.colorBlind ||
    prev.vertical !== next.vertical ||
    prev.textRotation !== next.textRotation ||
    prev.mark !== next.mark ||
    prev.moved !== next.moved ||
    prev.showMovedMarker !== next.showMovedMarker ||
    prev.reducedMotion !== next.reducedMotion ||
    prev.animateOnMount !== next.animateOnMount ||
    prev.hideOnArrive !== next.hideOnArrive ||
    prev.hideAfterMs !== next.hideAfterMs
  ) {
    return false
  }
  if (prev.travel !== next.travel) {
    if (!prev.travel || !next.travel) return false
    if (prev.travel.key !== next.travel.key || prev.travel.points !== next.travel.points) {
      return false
    }
  }
  // 每步走子后棋盘棋子会整体克隆成新对象，按 id/类型/归属比较即可判断实质未变
  const a = prev.piece
  const b = next.piece
  return a === b || (a.id === b.id && a.type === b.type && a.owner === b.owner)
}

export const PieceView = memo(PieceViewBase, arePieceViewPropsEqual)
