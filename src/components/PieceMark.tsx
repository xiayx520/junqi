import type { PieceMark } from '../game/types'
import { useDialogFocus } from '../ui/useDialogFocus'

interface SymbolOption {
  id: PieceMark
  label: string
}

interface BarOption {
  id: PieceMark
  count: number
}

interface RankOption {
  id: PieceMark
  label: string
}

const MARK_SYMBOLS: SymbolOption[] = [
  { id: 'alert', label: '!' },
  { id: 'question', label: '?' },
  { id: 'big', label: '大' },
  { id: 'small', label: '小' },
]

const MARK_BARS: BarOption[] = [
  { id: 'bar1', count: 1 },
  { id: 'bar2', count: 2 },
  { id: 'bar3', count: 3 },
]

const MARK_RANKS: RankOption[] = [
  { id: 'commander', label: '司' },
  { id: 'armyCommander', label: '军' },
  { id: 'divisionCommander', label: '师' },
  { id: 'bomb', label: '炸' },
  { id: 'brigadeCommander', label: '旅' },
  { id: 'regimentCommander', label: '团' },
  { id: 'battalionCommander', label: '营' },
  { id: 'mine', label: '雷' },
  { id: 'companyCommander', label: '连' },
  { id: 'platoonCommander', label: '排' },
  { id: 'engineer', label: '兵' },
  { id: 'flag', label: '旗' },
]

const rankLabel = (mark: PieceMark) => MARK_RANKS.find((item) => item.id === mark)?.label ?? ''

export function PieceMarkBadge({ mark, rotation }: { mark: PieceMark; rotation: number }) {
  const style = rotation ? { transform: `rotate(${rotation}deg)` } : undefined
  if (mark.startsWith('bar')) {
    const count = Number(mark.slice(3))
    return (
      <span className="piece-mark bars" style={style} aria-label={`标记：${count} 道横杠`}>
        {Array.from({ length: count }, (_, index) => (
          <i key={index} />
        ))}
      </span>
    )
  }
  if (rankLabel(mark)) {
    return (
      <span className="piece-mark rank" style={style} aria-label={`标记：${rankLabel(mark)}`}>
        {rankLabel(mark)}
      </span>
    )
  }
  const symbol = MARK_SYMBOLS.find((item) => item.id === mark)
  return (
    <span className="piece-mark symbol" style={style} aria-label={`标记：${symbol?.label ?? '未知'}`}>
      {symbol?.label ?? '?'}
    </span>
  )
}

interface MarkPickerProps {
  x: number
  y: number
  current: PieceMark | null
  onSelect: (mark: PieceMark) => void
  onClear: () => void
  onClose: () => void
}

export function MarkPicker({ x, y, current, onSelect, onClear, onClose }: MarkPickerProps) {
  const { ref } = useDialogFocus<HTMLDivElement>({
    open: true,
    onClose,
    inertBackground: true,
  })
  return (
    <>
      <div className="mark-picker-backdrop" onMouseDown={onClose} />
      <div
        ref={ref}
        className="mark-picker"
        style={{ left: x, top: y }}
        role="dialog"
        aria-modal="true"
        aria-label="选择图案标记棋"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mark-picker-head">
          <span>选择图案标记棋</span>
          <button type="button" className="mark-picker-close" onClick={onClose} aria-label="关闭标记面板">
            ×
          </button>
        </div>

        <div className="mark-symbol-grid">
          {MARK_SYMBOLS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`mark-symbol-btn ${current === option.id ? 'active' : ''}`}
              aria-pressed={current === option.id}
              onClick={() => onSelect(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="mark-bar-grid">
          {MARK_BARS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`mark-bar-btn ${current === option.id ? 'active' : ''}`}
              aria-pressed={current === option.id}
              onClick={() => onSelect(option.id)}
              aria-label={`${option.count} 道横杠`}
            >
              {Array.from({ length: option.count }, (_, index) => (
                <i key={index} />
              ))}
            </button>
          ))}
        </div>

        <div className="mark-rank-grid">
          {MARK_RANKS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`mark-rank-btn ${current === option.id ? 'active' : ''}`}
              aria-pressed={current === option.id}
              onClick={() => onSelect(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <button type="button" className="mark-clear" onClick={onClear}>
          清除标记
        </button>
      </div>
    </>
  )
}
