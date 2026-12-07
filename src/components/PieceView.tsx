import { useLayoutEffect, useRef } from 'react'
import { PIECE_DEFS } from '../game/pieces'
import type { Piece, PieceMark, Vec } from '../game/types'
import { PIECE_H, PIECE_W, travelDuration } from '../ui/constants'
import { PieceMarkBadge } from './PieceMark'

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
  active: boolean
  hovered: boolean
  justMoved: boolean
  vertical: boolean
  textRotation: number
  mark: PieceMark | null
  travel?: PieceTravel | null
  // 棋子在战斗后消失（被吃 / 同归于尽）时由补位棋子挂载即播放，并在抵达后隐藏
  animateOnMount?: boolean
  hideOnArrive?: boolean
  // 静态棋子延时隐藏：被吃棋子在进攻方抵达前保持可见
  hideAfterMs?: number
}

export function PieceView({
  piece,
  nodeId,
  x,
  y,
  wordMode,
  faceUp,
  selected,
  invalid,
  active,
  hovered,
  justMoved,
  vertical,
  textRotation,
  mark,
  travel,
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

  // 沿真实行走路径逐段播放动画，避免铁路弯道时从起点直线飞到终点而穿出地图
  useLayoutEffect(() => {
    const element = elementRef.current
    const current = travelRef.current
    if (!element || !current || current.points.length < 2) {
      travelKeyRef.current = null
      return
    }
    if (travelKeyRef.current === current.key) return
    travelKeyRef.current = current.key

    const points = current.points
    const segments = points.length - 1
    const duration = travelDuration(segments)
    element.style.transition = 'none'
    element.style.visibility = ''
    const animation = element.animate(
      points.map((point, index) => ({
        left: `${point.x - width / 2}px`,
        top: `${point.y - height / 2}px`,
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
  }, [travelKey, width, height, hideOnArrive])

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

  const classes = [
    'piece',
    `owner-${piece.owner}`,
    vertical ? 'vertical' : 'horizontal',
    wordMode === 'one' ? 'one-word' : 'two-word',
    faceUp ? 'face-up' : 'face-down',
    selected ? 'selected' : '',
    invalid ? 'invalid' : '',
    active ? 'active-piece' : '',
    hovered ? 'hovered' : '',
    justMoved ? 'just-moved' : '',
  ]
    .filter(Boolean)
    .join(' ')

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
      title={faceUp ? `${def.name}（${['下方', '右方', '上方', '左方'][piece.owner]}）` : '未知棋子'}
    >
      {faceUp ? (
        <span
          className="piece-label"
          style={textRotation ? { transform: `rotate(${textRotation}deg)` } : undefined}
        >
          {label}
        </span>
      ) : mark ? (
        <PieceMarkBadge mark={mark} rotation={textRotation} />
      ) : (
        <span className="piece-back" aria-label="未知棋子">
          ✦
        </span>
      )}
      <span className="piece-gloss" />
    </div>
  )
}
