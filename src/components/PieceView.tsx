import { PIECE_DEFS } from '../game/pieces'
import type { Piece, PieceMark } from '../game/types'
import { PIECE_H, PIECE_W } from '../ui/constants'
import { PieceMarkBadge } from './PieceMark'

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
}: PieceViewProps) {
  const def = PIECE_DEFS[piece.type]
  const label = wordMode === 'one' ? def.oneChar : def.name
  const width = vertical ? PIECE_H : PIECE_W
  const height = vertical ? PIECE_W : PIECE_H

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
      className={classes}
      data-node={nodeId}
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
