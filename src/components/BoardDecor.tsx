import { memo } from 'react'

const CONTOURS = [
  'M-40 190 C130 95 285 270 470 195 S775 90 1040 185',
  'M-35 320 C150 225 330 390 515 300 S825 215 1040 315',
  'M-45 520 C135 425 315 585 500 470 S845 405 1045 505',
  'M-30 700 C155 605 345 770 530 660 S855 585 1040 685',
  'M-40 875 C140 785 320 940 510 835 S840 760 1040 850',
  'M220 -30 C310 120 205 270 320 415 S430 690 360 1030',
  'M640 -35 C555 110 675 260 590 405 S525 710 620 1035',
  'M455 90 C540 160 500 235 575 310 S600 440 520 505',
]

const COLS = ['A', 'B', 'C', 'D', 'E', 'F']
const ROWS = ['1', '2', '3', '4', '5', '6']

const colX = (index: number) => 90 + index * 164
const rowY = (index: number) => 78 + index * 168.8

// 棋盘装饰层：不订阅 store，两个主题的装饰同时挂载，由 html[data-theme] 与低性能 / 移动端样式切换显示
export const BoardDecor = memo(function BoardDecor() {
  return (
    <div className="board-decor" aria-hidden="true">
      <svg className="decor-svg decor-classic" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M38 96V38h58 M38 38l28 28 M38 64h22" />
          <path d="M962 96V38h-58 M962 38l-28 28 M962 64h-22" />
          <path d="M38 904V962h58 M38 962l28-28 M38 936h22" />
          <path d="M962 904V962h-58 M962 962l-28-28 M962 936h-22" />
        </g>
      </svg>

      <svg className="decor-svg decor-field" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <g className="decor-detail decor-contours" fill="none" stroke="currentColor" strokeWidth="2.4">
          {CONTOURS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>

        <g className="decor-ticks">
          {COLS.map((label, index) => (
            <g key={label}>
              <text x={colX(index)} y="24" textAnchor="middle">
                {label}
              </text>
              <text x={colX(index)} y="990" textAnchor="middle">
                {label}
              </text>
              <line
                x1={colX(index)}
                y1="34"
                x2={colX(index)}
                y2="44"
                stroke="currentColor"
                strokeWidth="2"
              />
              <line
                x1={colX(index)}
                y1="956"
                x2={colX(index)}
                y2="966"
                stroke="currentColor"
                strokeWidth="2"
              />
            </g>
          ))}
          {ROWS.map((label, index) => (
            <g key={label}>
              <text x="22" y={rowY(index) + 4} textAnchor="middle">
                {label}
              </text>
              <text x="978" y={rowY(index) + 4} textAnchor="middle">
                {label}
              </text>
              <line
                x1="32"
                y1={rowY(index)}
                x2="42"
                y2={rowY(index)}
                stroke="currentColor"
                strokeWidth="2"
              />
              <line
                x1="958"
                y1={rowY(index)}
                x2="968"
                y2={rowY(index)}
                stroke="currentColor"
                strokeWidth="2"
              />
            </g>
          ))}
        </g>

        <g className="decor-detail decor-compass" transform="translate(888 106)">
          <circle r="50" fill="none" stroke="currentColor" strokeWidth="2.4" />
          <circle r="37" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="4 6" />
          <path d="M0-32 9-5 0 0-9-5Z" fill="currentColor" />
          <path d="M0 32 6 6 0 0-6 6Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M-32 0h10M32 0h-10M0-32v4M0 32v-4" stroke="currentColor" strokeWidth="2" />
          <text x="0" y="-38" textAnchor="middle">
            北
          </text>
        </g>

        <g className="decor-detail decor-stamp" transform="translate(122 862) rotate(-9)">
          <circle r="56" fill="none" stroke="currentColor" strokeWidth="4" />
          <circle r="45" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <text x="0" y="1" textAnchor="middle">
            作战沙盘
          </text>
          <text x="0" y="22" textAnchor="middle" className="decor-stamp-sub">
            FIELD MAP
          </text>
        </g>
      </svg>
    </div>
  )
})