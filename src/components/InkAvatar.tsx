import { memo, useId } from 'react'
import type { AvatarEmotion } from '../game/emotions'

interface InkAvatarProps {
  variant: number
  className?: string
  emotion?: AvatarEmotion
  animate?: boolean
}

interface InkPalette {
  skin: string
  skinLight: string
  skinShade: string
  hair: string
  hairDark: string
  hairLight: string
  robe: string
  robeLight: string
  robeDark: string
  trim: string
  accent: string
  eye: string
  ink: string
  wash: string
}

// 四名角色沿用原有配色识别：青衫客取松烟青、沙鸥取靛青朱砂、北辰取赭石纸白、听雨取紫墨
const INK_PALETTES: InkPalette[] = [
  {
    skin: '#f1dcc0',
    skinLight: '#fbf0dd',
    skinShade: '#c49670',
    hair: '#2d2924',
    hairDark: '#151310',
    hairLight: '#71675a',
    robe: '#dbe2d5',
    robeLight: '#eff2e7',
    robeDark: '#7c9080',
    trim: '#9a3a2d',
    accent: '#557364',
    eye: '#2e3b31',
    ink: '#26221c',
    wash: '#3d574b',
  },
  {
    skin: '#f4e1c9',
    skinLight: '#fdf3e4',
    skinShade: '#cc9d7a',
    hair: '#332a26',
    hairDark: '#191411',
    hairLight: '#796255',
    robe: '#dfe6e8',
    robeLight: '#f4f3ec',
    robeDark: '#6c8290',
    trim: '#a03e32',
    accent: '#b45647',
    eye: '#334b59',
    ink: '#26221e',
    wash: '#435b66',
  },
  {
    skin: '#edd8ba',
    skinLight: '#f9ecd8',
    skinShade: '#bf906b',
    hair: '#969084',
    hairDark: '#3d3a34',
    hairLight: '#d8d1c4',
    robe: '#e4d5bd',
    robeLight: '#f4ecdc',
    robeDark: '#927559',
    trim: '#8b382a',
    accent: '#98703c',
    eye: '#3d3025',
    ink: '#27221c',
    wash: '#6c523b',
  },
  {
    skin: '#f2dec8',
    skinLight: '#fbf0e2',
    skinShade: '#c79878',
    hair: '#2e2735',
    hairDark: '#18141e',
    hairLight: '#6d5d78',
    robe: '#e4dae7',
    robeLight: '#f4eef4',
    robeDark: '#766285',
    trim: '#9f3c32',
    accent: '#674d79',
    eye: '#4a3a5c',
    ink: '#251f2a',
    wash: '#54415f',
  },
]

const STAR_PATH =
  'M0 -5 L1.5 -1.6 L5 -1.2 L2.3 1.1 L3.1 4.6 L0 2.7 L-3.1 4.6 L-2.3 1.1 L-5 -1.2 L-1.5 -1.6 Z'

const BROW_PATHS: Array<[string, string, number]> = [
  ['M52 52 Q60 47.5 68 51', 'M92 51 Q100 47.5 108 52', 2.4],
  ['M53 52 Q61 49 68 52', 'M92 52 Q99 49 107 52', 1.9],
  ['M50 52 Q59 46.5 69 50.5', 'M91 50.5 Q101 46.5 110 52', 2.9],
  ['M52 52 Q60 48 68 51', 'M92 50.5 Q100 47.5 108 51', 2.2],
]

const BROW_EMOTION: Record<
  AvatarEmotion,
  { dy: number; leftRotate: number; rightRotate: number }
> = {
  idle: { dy: 0, leftRotate: 0, rightRotate: 0 },
  thinking: { dy: 0.8, leftRotate: -4, rightRotate: 3 },
  proud: { dy: -2, leftRotate: -2, rightRotate: 2 },
  tense: { dy: 1.4, leftRotate: 11, rightRotate: -11 },
  victory: { dy: -2.4, leftRotate: -3, rightRotate: 3 },
  defeat: { dy: 1.2, leftRotate: -8, rightRotate: 8 },
}

function InkEyes({
  palette,
  variant,
  emotion,
  animate,
}: {
  palette: InkPalette
  variant: number
  emotion: AvatarEmotion
  animate: boolean
}) {
  const p = palette
  const ink = p.hairDark
  const blink = animate && emotion !== 'victory' && emotion !== 'defeat' && emotion !== 'tense'

  if (emotion === 'victory') {
    return (
      <g fill="none" stroke={ink} strokeLinecap="round">
        <path d="M51 65 Q60 56 69 65" strokeWidth="2.2" />
        <path d="M91 65 Q100 56 109 65" strokeWidth="2.2" />
        <path d="M55 69 Q60 66.5 65 69" strokeWidth="0.9" opacity="0.35" />
        <path d="M95 69 Q100 66.5 105 69" strokeWidth="0.9" opacity="0.35" />
      </g>
    )
  }
  if (emotion === 'defeat') {
    return (
      <g fill="none" stroke={ink} strokeLinecap="round">
        <path d="M51 63 Q60 69.5 69 63" strokeWidth="2.1" />
        <path d="M91 63 Q100 69.5 109 63" strokeWidth="2.1" />
        <path d="M51 63 L49 61.5" strokeWidth="1.2" opacity="0.7" />
        <path d="M109 63 L111 61.5" strokeWidth="1.2" opacity="0.7" />
      </g>
    )
  }

  const tense = emotion === 'tense'
  const thinking = emotion === 'thinking'
  const narrow = tense ? 0.8 : variant === 2 ? 0.9 : 1
  const pupilDx = thinking ? 2 : 0
  const pupilDy = thinking ? -1.2 : tense ? 0.8 : 0

  const eye = (cx: number) => (
    <g key={cx} transform={`translate(${cx} 63) scale(1 ${narrow})`}>
      <path
        d="M-8.8 0 Q0 -6.4 8.8 0 Q0 5.4 -8.8 0 Z"
        fill="#fffaf0"
        stroke={p.ink}
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <g transform={`translate(${pupilDx} ${pupilDy})`}>
        <circle cx="0" cy="0.2" r="3.7" fill={p.eye} />
        <circle cx="0" cy="0.5" r="1.7" fill="#191511" />
        <circle cx="1.2" cy="-1.4" r="1.05" fill="#fffdf6" opacity="0.95" />
      </g>
      <path
        d="M-9.2 0.2 Q0 -6.8 9.2 0.2"
        fill="none"
        stroke={ink}
        strokeWidth="2"
        strokeLinecap="round"
      />
      {variant === 1 && (
        <path d="M8.6 -0.4 L11 -2" stroke={ink} strokeWidth="1.2" strokeLinecap="round" />
      )}
      {variant === 3 && (
        <path d="M-8.8 -0.2 L-10.4 -1.6" stroke={ink} strokeWidth="1.1" strokeLinecap="round" />
      )}
    </g>
  )

  const eyes = [60, 100].map(eye)
  if (!blink) return <g>{eyes}</g>
  return (
    <g
      className="avatar-anim avatar-blink"
      style={{ animationDelay: `-${variant * 1.27 + 0.55}s` }}
    >
      {eyes}
    </g>
  )
}

function InkMouth({
  variant,
  emotion,
}: {
  variant: number
  emotion: AvatarEmotion
}) {
  const lip = variant === 1 ? '#a94b41' : '#96493c'
  if (emotion === 'thinking') {
    return (
      <path
        d="M74 89 Q80 87 86 89.5"
        fill="none"
        stroke={lip}
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    )
  }
  if (emotion === 'proud') {
    return (
      <>
        <path
          d="M69 85.5 Q80 96 91 85.5"
          fill="none"
          stroke={lip}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M75 91.2 Q80 93.4 85 91.2"
          fill="none"
          stroke="#71372f"
          strokeWidth="0.8"
          strokeLinecap="round"
          opacity="0.55"
        />
      </>
    )
  }
  if (emotion === 'tense') {
    return (
      <path
        d="M72 90 Q76 87.6 80 90 Q84 92.4 88 89.6"
        fill="none"
        stroke={lip}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )
  }
  if (emotion === 'victory') {
    return (
      <>
        <path
          d="M69 85 Q80 84.4 91 85 Q89.5 96.6 80 97.6 Q70.5 96.6 69 85 Z"
          fill="#a7483d"
          stroke="#78332b"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path
          d="M72 86.2 Q80 87.4 88 86.2 L87.4 88.8 Q80 89.8 72.6 88.8 Z"
          fill="#fff8e9"
          opacity="0.92"
        />
        <path
          d="M75 93 Q80 91.2 85 93 Q83.5 95.8 80 95.8 Q76.5 95.8 75 93 Z"
          fill="#d98270"
          opacity="0.9"
        />
      </>
    )
  }
  if (emotion === 'defeat') {
    return (
      <path
        d="M72 93 Q80 86.8 88 93"
        fill="none"
        stroke={lip}
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    )
  }
  if (variant === 0) {
    return (
      <>
        <path
          d="M73 89 Q80 93.4 87 88.6"
          fill="none"
          stroke={lip}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M75 91.6 Q80 93.4 84.6 91.6"
          fill="none"
          stroke="#71372f"
          strokeWidth="0.8"
          opacity="0.5"
        />
      </>
    )
  }
  if (variant === 1) {
    return (
      <>
        <path
          d="M73 88.4 Q80 85.6 87 88.4 Q84.4 93.4 80 93.6 Q75.6 93.4 73 88.4 Z"
          fill="#b65a4d"
          stroke="#843a33"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <path d="M76 91.8 Q80 92.8 84 91.8" fill="none" stroke="#e7a79a" strokeWidth="0.8" opacity="0.8" />
      </>
    )
  }
  if (variant === 2) {
    return (
      <path
        d="M73 89.4 Q80 91.4 87 89.4"
        fill="none"
        stroke={lip}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    )
  }
  return (
    <path
      d="M73 89.5 Q80 93.4 87.5 87.6"
      fill="none"
      stroke={lip}
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  )
}

function InkAccents({ emotion }: { emotion: AvatarEmotion }) {
  if (emotion === 'idle') return null
  if (emotion === 'thinking') {
    return (
      <g className="avatar-accents avatar-accents-thinking" fill="#ecd9b3" aria-hidden="true">
        <circle cx="132" cy="29" r="2" opacity="0.86" />
        <circle cx="140.5" cy="21.5" r="2.6" opacity="0.76" />
        <circle cx="148.5" cy="13.5" r="3.2" opacity="0.66" />
      </g>
    )
  }
  if (emotion === 'proud') {
    return (
      <g className="avatar-accents avatar-accents-proud" aria-hidden="true">
        <path d={STAR_PATH} transform="translate(132 20) scale(1.02)" fill="#efd59a" stroke="#8e6b34" strokeWidth="0.45" />
        <path d={STAR_PATH} transform="translate(146 34) scale(0.72)" fill="#eed5a0" stroke="#8e6b34" strokeWidth="0.45" opacity="0.9" />
        <path d={STAR_PATH} transform="translate(122 37) scale(0.55)" fill="#e8c98c" opacity="0.82" />
      </g>
    )
  }
  if (emotion === 'tense') {
    return (
      <g className="avatar-accents avatar-accents-tense" aria-hidden="true">
        <path
          d="M131 38 C131 45 126.4 48.4 126.4 52.8 C126.4 56.4 129.2 58.6 132.4 58.6 C135.6 58.6 138.4 56.4 138.4 52.8 C138.4 48.4 134.4 45 131 38 Z"
          fill="#ccdde0"
          stroke="#69868c"
          strokeWidth="1.2"
        />
        <path
          d="M128.5 51.8 C128.5 53.8 129.8 55.4 131.6 55.7"
          fill="none"
          stroke="#fbf6ea"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.8"
        />
      </g>
    )
  }
  if (emotion === 'victory') {
    return (
      <g className="avatar-accents avatar-accents-victory" aria-hidden="true">
        <path d={STAR_PATH} transform="translate(80 7) scale(1.15)" fill="#f0d28f" stroke="#8d6a32" strokeWidth="0.5" />
        <path d={STAR_PATH} transform="translate(129 25) scale(0.85)" fill="#ecd09a" stroke="#8d6a32" strokeWidth="0.45" />
        <path d={STAR_PATH} transform="translate(31 29) scale(0.7)" fill="#ead09d" stroke="#8d6a32" strokeWidth="0.45" />
      </g>
    )
  }
  return (
    <g
      className="avatar-accents avatar-accents-defeat"
      aria-hidden="true"
      stroke="#857c70"
      strokeWidth="1.2"
      strokeLinecap="round"
      opacity="0.58"
    >
      <path d="M127 24 L127 34" />
      <path d="M134 19 L134 31" />
      <path d="M141 25 L141 34" />
    </g>
  )
}

function HairBack({ id, palette, variant }: { id: string; palette: InkPalette; variant: number }) {
  const p = palette
  if (variant === 1) {
    return (
      <g>
        {/* 沙鸥：耳后垂发与右侧长马尾，以朱砂色发带束起 */}
        <path
          d="M47 42 C35 54 30 74 33 96 C35 110 42 121 52 127 C57 130 61 126 59 120 C50 108 47 93 49 77 C50 64 55 53 62 45 Z"
          fill={p.hairDark}
        />
        <path
          d="M108 32 C129 24 147 41 148 69 C149 93 139 117 124 131 C117 137 107 133 110 124 C124 108 132 88 130 68 C128 52 118 43 103 45 Z"
          fill={`url(#ink-hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M127 43 C140 55 142 80 135 100 C130 114 124 124 117 131 C125 118 132 102 135 86 C137 68 134 54 124 45 Z"
          fill={p.hairLight}
          opacity="0.34"
        />
        <path d="M119 49 C127 62 130 80 127 97" fill="none" stroke={p.hairDark} strokeWidth="1.1" opacity="0.48" />
        <path
          d="M112 36 C121 30 131 33 136 40 C127 41 120 44 115 49 Z"
          fill={p.accent}
          stroke="#792f26"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <path
          d="M113 39 C121 43 127 49 130 56 C123 52 117 48 112 44 Z"
          fill={p.accent}
          stroke="#792f26"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <circle cx="113" cy="39" r="3.2" fill={p.hairDark} />
        <circle cx="113" cy="39" r="1.4" fill="#e5c483" />
      </g>
    )
  }
  if (variant === 3) {
    return (
      <g>
        <path
          d="M46 45 C38 60 37 84 45 102 C49 111 58 113 63 107 L60 92 C52 80 51 64 57 52 Z"
          fill={p.hairDark}
        />
        <path
          d="M113 48 C119 62 120 82 114 99 C111 106 105 108 101 104 L104 92 C110 79 110 63 106 52 Z"
          fill={p.hair}
        />
      </g>
    )
  }
  if (variant === 0) {
    return (
      <g>
        <path
          d="M49 52 C43 66 44 86 51 99 C55 105 61 107 66 103 L62 94 C56 82 55 68 58 55 Z"
          fill={p.hairDark}
        />
        <path
          d="M111 52 C117 66 116 86 109 99 C105 105 99 107 94 103 L98 94 C104 82 105 68 102 55 Z"
          fill={p.hairDark}
        />
      </g>
    )
  }
  return (
    <g>
      <path
        d="M48 54 C43 68 44 86 51 97 L59 95 C53 83 53 71 57 58 Z"
        fill={p.hair}
      />
      <path
        d="M112 54 C117 68 116 86 109 97 L101 95 C107 83 107 71 103 58 Z"
        fill={p.hair}
      />
    </g>
  )
}

function HairFront({ id, palette, variant }: { id: string; palette: InkPalette; variant: number }) {
  const p = palette
  if (variant === 0) {
    return (
      <g>
        <path
          d="M45 55 C43 34 54 16 73 11 C88 7 105 11 114 23 C120 31 119 44 116 57 C114 48 111 42 105 37 C96 30 82 28 69 32 C58 35 51 43 48 56 Z"
          fill={`url(#ink-hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M53 37 C62 25 78 20 94 22 C80 23 66 29 57 41 Z" fill={p.hairLight} opacity="0.42" />
        <path d="M102 25 C110 32 114 41 114 52 C111 41 106 33 99 28 Z" fill={p.hairDark} opacity="0.34" />
        <path d="M58 24 C69 16 84 13 97 16" fill="none" stroke={p.hairLight} strokeWidth="1.5" strokeLinecap="round" opacity="0.34" />
        <path d="M49 46 C46 51 45 56 46 62" fill="none" stroke={p.hairDark} strokeWidth="2" strokeLinecap="round" />
      </g>
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path
          d="M45 54 C44 32 56 16 76 12 C95 8 111 16 117 31 C120 39 118 51 115 59 C113 46 106 36 95 31 C82 25 64 28 54 40 C50 45 48 51 48 59 C46 59 45 57 45 54 Z"
          fill={`url(#ink-hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M58 20 C72 17 88 22 101 31 C107 36 111 43 114 51 C107 41 98 34 86 30 C74 26 64 28 55 34 C54 28 55 23 58 20 Z"
          fill={p.hair}
          stroke={p.hairDark}
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
        <path d="M51 42 C57 29 70 22 85 22 C72 27 63 35 59 48 Z" fill={p.hairLight} opacity="0.36" />
        <path d="M106 25 C114 33 118 44 117 57 C114 44 109 35 102 29 Z" fill={p.hairLight} opacity="0.3" />
        <path d="M48 46 C44 52 44 60 46 66 C48 68 50 65 50 61 C50 56 51 52 53 48 Z" fill={p.hair} />
      </g>
    )
  }
  if (variant === 2) {
    return (
      <g>
        <path
          d="M44 55 C42 32 54 14 74 9 C90 5 108 10 115 24 C120 33 119 45 116 57 C114 49 111 43 105 38 C96 31 83 29 70 33 C59 36 52 44 49 56 Z"
          fill={`url(#ink-hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M51 39 C57 27 67 18 80 15 C68 22 59 32 55 45 Z" fill={p.hairLight} opacity="0.5" />
        <path d="M70 15 C80 12 92 13 101 18 C88 17 78 20 68 26 Z" fill={p.hairLight} opacity="0.36" />
        <path d="M106 25 C114 33 117 44 116 57 C113 45 109 36 102 30 Z" fill={p.hairDark} opacity="0.28" />
        <path d="M57 27 C50 37 48 47 48 58" fill="none" stroke={p.hairDark} strokeWidth="1.1" strokeLinecap="round" opacity="0.32" />
        <path d="M100 24 C108 30 113 39 114 51" fill="none" stroke={p.hairDark} strokeWidth="1.1" strokeLinecap="round" opacity="0.34" />
      </g>
    )
  }
  return (
    <g>
      <path
        d="M45 54 C44 38 52 24 68 17 C84 11 103 13 114 24 C119 30 120 40 117 52 C113 44 107 38 98 35 C84 31 68 34 56 42 C51 46 48 51 47 58 Z"
        fill={`url(#ink-hair-${id})`}
        stroke={p.hairDark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M52 45 C61 37 74 34 88 36 C98 37 106 41 112 47 C100 43 87 42 76 45 C66 47 58 51 52 56 Z"
        fill={p.hair}
        stroke={p.hairDark}
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <path d="M57 38 C67 30 81 28 95 31 C82 32 69 36 60 44 Z" fill={p.hairLight} opacity="0.38" />
      <path d="M115 49 C119 55 119 62 117 67 C115 69 113 66 113 62 C113 57 112 53 110 50 Z" fill={p.hairDark} />
    </g>
  )
}

function Headwear({ id, palette, variant }: { id: string; palette: InkPalette; variant: number }) {
  const p = palette
  if (variant === 3) {
    return (
      <g>
        {/* 听雨：紫墨色画家帽、纸金五角星与垂在肩前的小辫 */}
        <path
          d="M29 45 C34 22 57 9 84 10 C110 11 130 23 134 37 C136 45 130 49 122 47 C99 39 77 39 55 45 C44 48 34 50 29 45 Z"
          fill={`url(#ink-beret-${id})`}
          stroke={p.ink}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M32 46 C56 39 86 37 112 42 C124 44 131 46 133 49 C130 56 121 57 111 54 C91 49 68 50 47 56 C38 58 31 54 32 46 Z"
          fill="#4d3b59"
          stroke={p.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path d="M43 36 C53 23 70 16 90 16 C70 20 55 28 46 41 Z" fill="#cbbbd5" opacity="0.28" />
        <circle cx="103" cy="25" r="6" fill="#ead6ab" stroke="#806332" strokeWidth="0.9" />
        <path d={STAR_PATH} transform="translate(103 25) scale(0.8)" fill="#7d5d2e" />
        {/* 帽侧垂下的细辫与朱砂发绳 */}
        <path
          d="M124 54 C129 66 127 80 122 94 C119 103 117 110 118 118"
          fill="none"
          stroke={p.hairDark}
          strokeWidth="4.6"
          strokeLinecap="round"
        />
        <path
          d="M124 56 C128 67 126 81 121 94 C118 103 117 110 118 118"
          fill="none"
          stroke={p.hairLight}
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeDasharray="2 4"
          opacity="0.55"
        />
        <path d="M115 116 L122 115 L123 123 L116 124 Z" fill={p.trim} stroke="#6c261d" strokeWidth="0.7" />
        <path d="M117 123 C115 127 113 130 112 133 M120 123 C121 128 123 131 124 134" stroke={p.hairDark} strokeWidth="1.2" strokeLinecap="round" />
      </g>
    )
  }
  return null
}

function InkAvatarBase({
  variant,
  className,
  emotion = 'idle',
  animate = true,
}: InkAvatarProps) {
  const id = useId().replace(/[:]/g, '')
  const index = ((variant % INK_PALETTES.length) + INK_PALETTES.length) % INK_PALETTES.length
  const p = INK_PALETTES[index]
  const classes = [className, 'avatar-emotion', 'avatar-ink', `avatar-emotion-${emotion}`]
    .filter(Boolean)
    .join(' ')
  const brow = BROW_EMOTION[emotion]
  const browSpec = BROW_PATHS[index] ?? BROW_PATHS[0]
  const facePath =
    index === 1
      ? 'M47 50 C47 28 62 18 80 18 C98 18 113 28 113 50 C113 72 108 90 96 100 C90 105 85 107 80 107 C75 107 70 105 64 100 C52 90 47 72 47 50 Z'
      : index === 2
        ? 'M43 50 C43 26 59 15 80 15 C101 15 117 26 117 50 C117 74 111 93 98 103 C91 108 86 110 80 110 C74 110 69 108 62 103 C49 93 43 74 43 50 Z'
        : 'M46 50 C46 27 61 17 80 17 C99 17 114 27 114 50 C114 73 108 91 95 101 C89 106 84 108 80 108 C76 108 71 106 65 101 C52 91 46 73 46 50 Z'

  return (
    <svg
      className={classes}
      data-emotion={emotion}
      data-avatar-style="ink"
      viewBox="0 0 160 220"
      role="img"
      aria-label="玩家角色国画立绘"
    >
      <defs>
        <radialGradient id={`ink-glow-${id}`} cx="50%" cy="44%" r="58%">
          <stop offset="0%" stopColor="#f2e5ca" stopOpacity="0.34" />
          <stop offset="62%" stopColor="#e7d6b6" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#e7d6b6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`ink-skin-${id}`} x1="0.3" y1="0" x2="0.7" y2="1">
          <stop offset="0%" stopColor={p.skinLight} />
          <stop offset="62%" stopColor={p.skin} />
          <stop offset="100%" stopColor={p.skin} />
        </linearGradient>
        <linearGradient id={`ink-hair-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={p.hairLight} />
          <stop offset="42%" stopColor={p.hair} />
          <stop offset="100%" stopColor={p.hairDark} />
        </linearGradient>
        <linearGradient id={`ink-robe-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={p.robeLight} />
          <stop offset="52%" stopColor={p.robe} />
          <stop offset="100%" stopColor={p.robeDark} />
        </linearGradient>
        <linearGradient id={`ink-beret-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#8a7099" />
          <stop offset="55%" stopColor="#614d70" />
          <stop offset="100%" stopColor="#42334f" />
        </linearGradient>
      </defs>

      <g
        className={animate ? 'avatar-anim avatar-breathe' : undefined}
        style={animate ? { animationDelay: `-${index * 0.9}s` } : undefined}
      >
        {emotion === 'victory' && (
          <circle
            className="avatar-halo"
            cx="80"
            cy="76"
            r="61"
            fill="none"
            stroke="#e8c987"
            strokeWidth="1.8"
            strokeDasharray="3 8"
            strokeLinecap="round"
            opacity="0.64"
          />
        )}

        <ellipse cx="80" cy="94" rx="60" ry="70" fill={`url(#ink-glow-${id})`} />
        <ellipse cx="80" cy="211" rx="44" ry="6.5" fill="rgba(8, 8, 6, 0.34)" />

        <HairBack id={id} palette={p} variant={index} />

        {/* 脖颈与下颌投影；下端收进衣领内，由高领与交叠外领完整包住 */}
        <path
          d="M69 94 L91 94 C91 102 90.6 108 91 112.5 C91.6 117 93.4 121 96 125 C90 131 85 134 80 134 C75 134 70 131 64 125 C66.6 121 68.4 117 69 112.5 C69.4 108 69 102 69 94 Z"
          fill={`url(#ink-skin-${id})`}
          stroke={p.skinShade}
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M69 101 C75 109 85 109 91 101 C90.6 106 90.2 109.5 90 112 C85 116 75 116 70 112 C69.8 109.5 69.4 106 69 101 Z"
          fill={p.skinShade}
          opacity="0.24"
        />
        <path d="M69 106 C69.6 113 68 118 66 122" fill="none" stroke={p.skinShade} strokeWidth="1.4" strokeLinecap="round" opacity="0.3" />
        <path d="M91 106 C90.4 113 92 118 94 122" fill="none" stroke={p.skinShade} strokeWidth="1.4" strokeLinecap="round" opacity="0.26" />

        {/* 国画长袍：宽肩、交领与墨色皴擦；领口压在颈根之上 */}
        <path
          d="M20 220 C20 188 28 161 45 145 C55 136 63 132 71 129 L89 129 C97 132 105 136 115 145 C132 161 140 188 140 220 Z"
          fill={`url(#ink-robe-${id})`}
          stroke={p.ink}
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M20 220 C21 190 29 164 44 148 C39 167 38 194 42 220 Z"
          fill={p.wash}
          opacity="0.24"
        />
        <path
          d="M140 220 C139 190 131 164 116 148 C121 167 122 194 118 220 Z"
          fill={p.ink}
          opacity="0.13"
        />
        <path
          d="M44 154 C48 174 48 198 46 220 M116 154 C112 174 112 198 114 220"
          fill="none"
          stroke={p.ink}
          strokeWidth="1.1"
          strokeLinecap="round"
          opacity="0.28"
        />
        <path
          d="M58 170 C60 184 61 202 60 220 M102 170 C100 184 99 202 100 220"
          fill="none"
          stroke={p.robeDark}
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.42"
        />

        {/* 深色内领封住颈根，外领在胸前交叠 */}
        <path
          d="M62 124 C68 121 74 122 80 126 C86 122 92 121 98 124 L100 134 C93 133 87 136 80 143 C73 136 67 133 60 134 Z"
          fill={p.robeDark}
          stroke={p.ink}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M58 129 C66 134 73 141 79 150 L79 166 C72 153 64 142 53 137 Z"
          fill={p.robeLight}
          stroke={p.ink}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M102 129 C94 134 87 141 81 150 L81 166 C88 153 96 142 107 137 Z"
          fill={p.robeLight}
          stroke={p.ink}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path d="M80 150 C80 166 80 198 80 220" fill="none" stroke={p.ink} strokeWidth="1" opacity="0.3" />
        <path d="M60 132 L78 150 M100 132 L82 150" fill="none" stroke={p.trim} strokeWidth="1" opacity="0.7" />

        {/* 腰带与垂绦 */}
        <path
          d="M33 190 Q80 198 127 190 L129 201 Q80 209 31 201 Z"
          fill={p.trim}
          stroke={p.ink}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path d="M35 194 Q80 201 125 194" fill="none" stroke="#f3dfb6" strokeWidth="1" opacity="0.55" />
        <path d="M77 202 L75 219 L82 215 L85 220 L87 202 Z" fill={p.trim} stroke={p.ink} strokeWidth="1" strokeLinejoin="round" />
        <circle cx="80" cy="198" r="4.2" fill={p.robeDark} stroke={p.ink} strokeWidth="1" />
        <circle cx="80" cy="198" r="1.7" fill="#eddaae" />

        <ellipse cx={index === 1 ? 44 : index === 2 ? 42 : 44} cy="67" rx="6.4" ry="9.8" fill={`url(#ink-skin-${id})`} stroke={p.skinShade} strokeWidth="1.1" />
        <ellipse cx={index === 1 ? 116 : index === 2 ? 118 : 116} cy="67" rx="6.4" ry="9.8" fill={`url(#ink-skin-${id})`} stroke={p.skinShade} strokeWidth="1.1" />
        {index === 1 && (
          <>
            <circle cx="43.5" cy="81" r="1.8" fill={p.trim} stroke={p.ink} strokeWidth="0.5" />
            <circle cx="116.5" cy="81" r="1.8" fill={p.trim} stroke={p.ink} strokeWidth="0.5" />
          </>
        )}
        {index === 3 && <circle cx="117" cy="82" r="1.9" fill={p.accent} stroke={p.ink} strokeWidth="0.5" />}

        {/* 面部：淡赭底、两颊淡染、墨线五官 */}
        <path d={facePath} fill={`url(#ink-skin-${id})`} stroke={p.ink} strokeWidth="1.35" strokeLinejoin="round" />
        <path
          d={index === 2 ? 'M111 53 C114 73 109 93 97 102 C103 91 105 74 103 57 Z' : 'M108 53 C111 74 106 93 95 102 C101 90 103 73 101 57 Z'}
          fill={p.skinShade}
          opacity="0.2"
        />
        <path d="M53 44 C59 34 70 29 83 29 C72 34 63 41 58 52 Z" fill="#fffaf0" opacity="0.18" />
        <ellipse cx="55" cy="79" rx="8" ry="4.6" fill="#c76e58" opacity="0.18" />
        <ellipse cx="105" cy="79" rx="8" ry="4.6" fill="#c76e58" opacity="0.18" />
        <path
          d="M80 62 C77 70 77 75.4 79.4 78.8 C81.2 81 84 81.2 86 79.8"
          fill="none"
          stroke={p.skinShade}
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <ellipse cx="84.6" cy="79.2" rx="1.4" ry="0.8" fill={p.skinShade} opacity="0.55" />

        {index === 2 && (
          <>
            <path d="M52 69 L58 88" stroke="#9f5e49" strokeWidth="1.6" strokeLinecap="round" opacity="0.82" />
            <path d="M53.4 73 L57.4 72" stroke="#9f5e49" strokeWidth="1" opacity="0.72" />
            <path d="M55.2 80 L59 79" stroke="#9f5e49" strokeWidth="1" opacity="0.72" />
          </>
        )}

        <g transform={`rotate(${brow.leftRotate} 60 52) translate(0 ${brow.dy})`}>
          <path
            d={browSpec[0]}
            fill="none"
            stroke={p.hairDark}
            strokeWidth={browSpec[2]}
            strokeLinecap="round"
          />
        </g>
        <g transform={`rotate(${brow.rightRotate} 100 52) translate(0 ${brow.dy})`}>
          <path
            d={browSpec[1]}
            fill="none"
            stroke={p.hairDark}
            strokeWidth={browSpec[2]}
            strokeLinecap="round"
          />
        </g>

        <InkEyes palette={p} variant={index} emotion={emotion} animate={animate} />
        <InkMouth variant={index} emotion={emotion} />

        {index === 2 && (
          <>
            <path
              d="M64 85 C70 81 76 82 80 86 C84 82 90 81 96 85 C90 89.5 85 90 80 88 C75 90 70 89.5 64 85 Z"
              fill={p.hairDark}
              opacity="0.9"
            />
            <path
              d="M73 98 C75 106 78 113 80 118 C82 113 85 106 87 98 C84 103 76 103 73 98 Z"
              fill={p.hairDark}
              opacity="0.86"
            />
          </>
        )}

        <HairFront id={id} palette={p} variant={index} />
        <Headwear id={id} palette={p} variant={index} />
        <InkAccents emotion={emotion} />
      </g>
    </svg>
  )
}

export const InkAvatar = memo(InkAvatarBase)