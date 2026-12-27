import { memo, useId } from 'react'
import type { AvatarEmotion } from '../game/emotions'
import { useJunqi } from '../store/gameStore'
import { normalizeThemeId } from '../theme/themes'
import { ChibiAvatar } from './ChibiAvatar'
import { InkAvatar } from './InkAvatar'

interface AvatarProps {
  variant: number
  className?: string
  emotion?: AvatarEmotion
  // 只在允许动态立绘且未减弱动画时添加眨眼 / 呼吸动画分组
  animate?: boolean
}

const BROW_SPECS: Array<[string, string, number]> = [
  ['M52 55 C58 49 66 49 71 53', 'M89 53 C94 49 102 49 108 55', 2.4],
  ['M53 54 C59 47 66 47 71 52', 'M89 52 C94 47 101 47 107 54', 1.8],
  ['M50 55 C58 48 67 48 72 53', 'M88 53 C93 48 102 48 110 55', 3],
  ['M53 55 C59 49 66 49 71 53', 'M89 51 C95 46 102 47 107 53', 2.1],
]

const BROW_EMOTION: Record<
  AvatarEmotion,
  { dy: number; leftRotate: number; rightRotate: number }
> = {
  idle: { dy: 0, leftRotate: 0, rightRotate: 0 },
  thinking: { dy: 1.2, leftRotate: 6, rightRotate: -6 },
  proud: { dy: -2.2, leftRotate: -3, rightRotate: 3 },
  tense: { dy: 1.8, leftRotate: 11, rightRotate: -11 },
  victory: { dy: -2.8, leftRotate: -4, rightRotate: 4 },
  defeat: { dy: 1.6, leftRotate: -9, rightRotate: 9 },
}

interface Palette {
  skinLight: string
  skin: string
  skinShade: string
  hair: string
  hairDark: string
  hairLight: string
  uniform: string
  uniformDark: string
  uniformLight: string
  trim: string
  accent: string
  eye: string
}

const PALETTES: Palette[] = [
  {
    skinLight: '#ffe3c6',
    skin: '#f0bd92',
    skinShade: '#c68a60',
    hair: '#33231a',
    hairDark: '#1d1310',
    hairLight: '#5f422c',
    uniform: '#687a46',
    uniformDark: '#37451f',
    uniformLight: '#8ca260',
    trim: '#d9b45c',
    accent: '#a9c070',
    eye: '#5b3a22',
  },
  {
    skinLight: '#ffe6cf',
    skin: '#f5c8a9',
    skinShade: '#d09472',
    hair: '#3b2a21',
    hairDark: '#221611',
    hairLight: '#6d4a33',
    uniform: '#34587a',
    uniformDark: '#1a3146',
    uniformLight: '#537fa6',
    trim: '#dcc37c',
    accent: '#9ec2df',
    eye: '#4a6a4f',
  },
  {
    skinLight: '#f9dab8',
    skin: '#e6b387',
    skinShade: '#b27a51',
    hair: '#4b4037',
    hairDark: '#2b241f',
    hairLight: '#bdb3a4',
    uniform: '#6d4a2e',
    uniformDark: '#3a2312',
    uniformLight: '#9a7145',
    trim: '#d8b25a',
    accent: '#c98c4a',
    eye: '#3f2a18',
  },
  {
    skinLight: '#ffe5cb',
    skin: '#f3c39f',
    skinShade: '#cf8f68',
    hair: '#221a2c',
    hairDark: '#120d18',
    hairLight: '#4c3a60',
    uniform: '#584171',
    uniformDark: '#2f2141',
    uniformLight: '#82649e',
    trim: '#d8b96d',
    accent: '#b58ad4',
    eye: '#5b4b7c',
  },
]

function TorsoBase({ id, palette }: { id: string; palette: Palette }) {
  const p = palette
  return (
    <g>
      {/* 高立领后片从肩线两侧升起包住脖颈，填住颈侧与肩部之间的背景空隙 */}
      <path
        d="M43 141 C47 130 53 121 59 114 C62 110 67 108 73 107 L87 107 C93 108 98 110 101 114 C107 121 113 130 117 141 L108 150 L52 150 Z"
        fill={`url(#uniform-${id})`}
        stroke={p.uniformDark}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* 领口内侧抬到颈根后方，避免衣领与脖子之间露出背景 */}
      <path
        d="M21 220 L21 184 C22 165 29 150 43 141 L58 132 C66 129 73 128 80 128 C87 128 94 129 102 132 L117 141 C131 150 138 165 139 184 L139 220 Z"
        fill={`url(#uniform-${id})`}
        stroke={p.uniformDark}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M23 220 L23 184 C24 168 30 154 42 146 L50 139 L45 220 Z" fill={p.uniformDark} opacity="0.32" />
      <path d="M137 220 L137 184 C136 168 130 154 118 146 L110 139 L115 220 Z" fill={p.uniformDark} opacity="0.32" />
      <path d="M50 160 C56 176 58 198 57 220" fill="none" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.4" />
      <path d="M110 160 C104 176 102 198 103 220" fill="none" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.4" />
    </g>
  )
}

function Neck({ id, palette }: { id: string; palette: Palette }) {
  const p = palette
  return (
    <g>
      {/* 从下颌自然收束到颈根，底部收在衣领内，不宽出领口 */}
      <path
        d="M67 95 L93 95 C93 103 92 108.5 92.3 112.5 C92.7 117 94 121 96 125 C91 131 86 135 80 135 C74 135 69 131 64 125 C66 121 67.3 117 67.7 112.5 C68 108.5 67 103 67 95 Z"
        fill={`url(#skin-${id})`}
        stroke={p.skinShade}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* 下颌投影 */}
      <path
        d="M67 102 C73 110 87 110 93 102 C92.5 108 92 111.5 91.5 114 C85 118 75 118 68.5 114 C68 111.5 67.5 108 67 102 Z"
        fill={p.skinShade}
        opacity="0.22"
      />
      {/* 颈部两侧与喉结处的轻微明暗，避免平直色块 */}
      <path
        d="M67 105 C68 113 67 119 65 123.5 C64.5 124.5 64.2 125 64 125 C66 121 67.3 117 67.7 112.5 Z"
        fill={p.skinShade}
        opacity="0.22"
      />
      <path
        d="M93 105 C92 113 93 119 95 123.5 C95.5 124.5 95.8 125 96 125 C94 121 92.7 117 92.3 112.5 Z"
        fill={p.skinShade}
        opacity="0.2"
      />
      <path
        d="M80 119 L80 129"
        fill="none"
        stroke={p.skinShade}
        strokeWidth="0.9"
        strokeLinecap="round"
        opacity="0.22"
      />
    </g>
  )
}

function Epaulette({
  x,
  y,
  flip,
  palette,
  id,
  stars,
}: {
  x: number
  y: number
  flip: boolean
  palette: Palette
  id: string
  stars: number
}) {
  const p = palette
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
      <path
        d="M0 0 L26 2 C31 3 34 8 32 13 L2 15 C-2 14 -4 9 0 0 Z"
        fill={`url(#metal-${id})`}
        stroke="#8a6a24"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <path d="M3 3.4 L27 5.4" stroke="#f8e7b0" strokeWidth="1" opacity="0.7" />
      {Array.from({ length: stars }, (_, index) => (
        <path
          key={index}
          d="M12 3.8 L13.3 6.4 L16.2 6.8 L14.1 8.8 L14.7 11.7 L12 10.2 L9.3 11.7 L9.9 8.8 L7.8 6.8 L10.7 6.4 Z"
          fill={p.uniformDark}
          transform={`translate(${index * 7} 0)`}
        />
      ))}
    </g>
  )
}

function Collar({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  if (variant === 0) {
    return (
      <g>
        {/* 立领与翻领包住颈根，左右外领在前襟合拢覆盖胸口 */}
        <path
          d="M61 130 C67 128 73 130 79 135 L80 142 C74 139 68 138 62 139 C59 136 59 133 61 130 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M99 130 C93 128 87 130 81 135 L80 142 C86 139 92 138 98 139 C101 136 101 133 99 130 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M61 139 C68 138 74 139 80 142 L80 158 L72 184 L54 151 C55 145 57 141 61 139 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M99 139 C92 138 86 139 80 142 L80 158 L88 184 L106 151 C105 145 103 141 99 139 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M62 140 L80 158" fill="none" stroke={p.trim} strokeWidth="0.9" opacity="0.45" />
        <path d="M98 140 L80 158" fill="none" stroke={p.trim} strokeWidth="0.9" opacity="0.45" />
        <path d="M80 158 L81 220" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.6" />
        <circle cx="72" cy="174" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="72" cy="189" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="88" cy="174" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="88" cy="189" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <rect x="60" y="160" width="13" height="4.4" rx="1" fill="#7e3a34" />
        <rect x="61.4" y="160.8" width="3" height="2.8" fill="#e0b95f" />
        <rect x="65.4" y="160.8" width="3" height="2.8" fill="#5c7da5" />
        <rect x="69.4" y="160.8" width="2.4" height="2.8" fill="#e0b95f" />
      </g>
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path
          d="M61 129 C67 127 73 129 79 135 L80 142 C74 139 68 138 61 139 C58 136 58 132 61 129 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M99 129 C93 127 87 129 81 135 L80 142 C86 139 92 138 99 139 C102 136 102 132 99 129 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M61 139 C68 138 74 139 80 142 L80 158 L73 183 L54 152 C55 146 57 141 61 139 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M99 139 C92 138 86 139 80 142 L80 158 L87 183 L106 152 C105 146 103 141 99 139 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M62 140 L80 158" stroke={p.trim} strokeWidth="1.2" opacity="0.8" />
        <path d="M98 140 L80 158" stroke={p.trim} strokeWidth="1.2" opacity="0.8" />
        <path d="M77 148 L83 148 L85.5 172 L80 182 L74.5 172 Z" fill="#2b3f56" stroke="#1c2c3e" strokeWidth="0.8" />
        <path d="M78.5 151 L80 151 L81.8 171 L80 175 L78.2 171 Z" fill="#4f6c8c" opacity="0.65" />
        <path d="M76 137 L84 137 L85.5 146 L80 151 L74.5 146 Z" fill="#2b3f56" stroke="#1c2c3e" strokeWidth="0.8" strokeLinejoin="round" />
        <path d="M77.4 139 L79 139 L79.4 145 L80 147.4 L78 145.6 Z" fill="#4f6c8c" opacity="0.6" />
        <circle cx="71" cy="171" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="71" cy="186" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="89" cy="171" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="89" cy="186" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <path
          d="M115 151 C108 154 101 160 97 168 C94 175 92 182 92 188"
          fill="none"
          stroke={p.trim}
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.85"
        />
        <path
          d="M119 156 C112 160 106 167 103 174"
          fill="none"
          stroke={p.trim}
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.65"
        />
      </g>
    )
  }
  if (variant === 2) {
    return (
      <g>
        {/* 深色内领完整包住颈根 */}
        <path
          d="M59 128 C65 125 72 127 80 131 C88 127 95 125 101 128 L103 141 C96 138 88 140 80 146 C72 140 64 138 57 141 Z"
          fill="#2f241a"
          stroke="#18110a"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M62 140 L80 155 L74 180 L53 152 C54 146 57 142 62 140 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M98 140 L80 155 L86 180 L107 152 C106 146 103 142 98 140 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M63 141 L80 155" stroke={p.trim} strokeWidth="0.9" opacity="0.4" />
        <path d="M97 141 L80 155" stroke={p.trim} strokeWidth="0.9" opacity="0.4" />
        <path d="M116 150 L58 198 L55 192 L113 145 Z" fill="#4b3521" stroke="#2a1c0e" strokeWidth="1.1" />
        <rect x="76" y="177" width="12" height="9" rx="1.5" fill="#c9a45a" stroke="#7d5f26" strokeWidth="0.9" transform="rotate(-38 82 181)" />
        <rect x="58" y="162" width="15" height="16" rx="1.5" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="0.9" />
        <path d="M58 166 L73 166" stroke={p.uniformDark} strokeWidth="1" />
        <g>
          <rect x="58" y="182" width="6" height="4" fill="#a4462f" />
          <rect x="64" y="182" width="6" height="4" fill="#c9a45a" />
          <rect x="70" y="182" width="5" height="4" fill="#5f7f9e" />
          <path d="M68 187 L69.4 190 L72.4 190.4 L70.2 192.4 L70.8 195.4 L68 193.8 L65.2 195.4 L65.8 192.4 L63.6 190.4 L66.6 190 Z" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.6" />
        </g>
      </g>
    )
  }
  return (
    <g>
      {/* 深色内领与紫色立领衔接颈根 */}
      <path
        d="M59 128 C66 125 73 127 80 133 C87 127 94 125 101 128 L99 136 C93 133 87 135 80 140 C73 135 67 133 61 136 Z"
        fill="#3a2a4c"
        stroke="#241733"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M58 134 C64 131 72 132 79 137 L80 156 L68 161 L56 148 C55 142 55 137 58 134 Z"
        fill={p.uniform}
        stroke={p.uniformDark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M102 134 C96 131 88 132 81 137 L80 156 L92 161 L104 148 C105 142 105 137 102 134 Z"
        fill={p.uniformLight}
        stroke={p.uniformDark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M80 137 L80 156" stroke={p.uniformDark} strokeWidth="1" opacity="0.65" />
      <path d="M80 139 L80 220" stroke="#241733" strokeWidth="2.2" />
      <path d="M80 160 L80 214" stroke="#9a83bb" strokeWidth="0.9" strokeDasharray="2 2" opacity="0.8" />
      <path d="M66 178 L94 178" stroke="#3a2a4c" strokeWidth="3" />
      <rect x="74" y="174" width="12" height="8" rx="1.5" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.8" />
      <rect x="77.5" y="176" width="5" height="4" rx="0.8" fill="#4b3b60" />
      <path
        d="M124 69 C122 90 115 114 106 135"
        fill="none"
        stroke="#2a2033"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.9"
      />
      <path d="M109 137 L120 135 L121 145 L110 147 Z" fill="#8a72a8" stroke="#4a3964" strokeWidth="0.8" />
      <path d="M113 139 L113 143 L117 141 L113 139 Z" fill="#f0d98e" />
    </g>
  )
}

function Face({
  id,
  palette,
  variant,
  emotion,
  animate,
}: {
  id: string
  palette: Palette
  variant: number
  emotion: AvatarEmotion
  animate: boolean
}) {
  const p = palette
  const facePath =
    variant === 1
      ? 'M43 47 C43 22 61 14 80 14 C99 14 117 22 117 47 C117 72 112 91 99 101 C92 107 85 110 80 110 C75 110 68 107 61 101 C48 91 43 72 43 47 Z'
      : variant === 2
        ? 'M40 47 C40 19 58 12 80 12 C102 12 120 19 120 47 C120 73 115 94 102 104 C94 110 87 112 80 112 C73 112 66 110 58 104 C45 94 40 73 40 47 Z'
        : 'M41 47 C41 20 59 13 80 13 C101 13 119 20 119 47 C119 72 113 92 100 102 C92 108 86 111 80 111 C74 111 68 108 60 102 C47 92 41 72 41 47 Z'
  const browSpec = BROW_SPECS[variant] ?? BROW_SPECS[0]
  const browShift = BROW_EMOTION[emotion]
  const blink = animate && emotion !== 'victory' && emotion !== 'defeat'
  const eyeTransform =
    emotion === 'tense'
      ? (cx: number) => `translate(${cx} 66) scale(1 0.82)`
      : emotion === 'defeat'
        ? (cx: number) => `translate(${cx} 67.4) scale(1 0.68)`
        : (cx: number) => `translate(${cx} 66)`
  const pupilDx = emotion === 'thinking' ? 1.6 : 0
  const pupilDy = emotion === 'thinking' ? -0.2 : emotion === 'defeat' ? 0.9 : 0

  const renderEye = (cx: number) => {
    if (emotion === 'victory') {
      return (
        <g key={cx} transform={`translate(${cx} 66)`}>
          <path
            d="M-8.4 0.8 Q0 -6.4 8.4 0.8"
            fill="none"
            stroke={p.hairDark}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M-5.8 3.5 Q0 1.2 5.8 3.5"
            fill="none"
            stroke={p.skinShade}
            strokeWidth="0.9"
            strokeLinecap="round"
            opacity="0.6"
          />
        </g>
      )
    }
    return (
      <g key={cx} transform={eyeTransform(cx)}>
        <path
          d="M-8.6 0 Q0 -7 8.6 0 Q0 6 -8.6 0 Z"
          fill="#fffdf7"
          stroke="#9b6b50"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <g transform={`translate(${pupilDx} ${pupilDy})`}>
          <ellipse cx="0" cy="0.2" rx="3.5" ry="3.9" fill={p.eye} />
          <ellipse cx="0" cy="0.6" rx="1.6" ry="2.3" fill="#241811" />
          <circle cx="1.2" cy="-1.5" r="1.05" fill="#ffffff" opacity="0.95" />
          <circle cx="-1.2" cy="1.4" r="0.55" fill="#ffffff" opacity="0.55" />
        </g>
        <path d="M-8.6 0 Q0 -7 8.6 0" fill="none" stroke={p.hairDark} strokeWidth="1.3" strokeLinecap="round" />
        {variant === 1 && (
          <path d="M-9.2 -1.4 L-7.6 -3.6" stroke={p.hairDark} strokeWidth="1" strokeLinecap="round" />
        )}
      </g>
    )
  }

  const renderMouth = () => {
    if (emotion !== 'idle') {
      if (emotion === 'thinking') {
        return (
          <path
            d="M73 89 C77 87.4 83 88 87 89.4"
            fill="none"
            stroke="#a65046"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        )
      }
      if (emotion === 'proud') {
        return (
          <>
            <path
              d="M69 85.4 C73 94.8 87 94.8 91 85.4"
              fill="none"
              stroke="#a65046"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              d="M75 91.4 C78 93.2 82 93.2 85 91.4"
              fill="none"
              stroke="#7d3a33"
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
            d="M72 90 C75 88 77 91.6 80 89.8 C83 88 85 91.4 88 89.4"
            fill="none"
            stroke="#a65046"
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
              d="M68 84 C73 84.8 87 84.8 92 84 C91 95 86 99.2 80 99.2 C74 99.2 69 95 68 84 Z"
              fill="#b9544c"
              stroke="#8f3e37"
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <path
              d="M71.4 85.4 C76 86.8 84 86.8 88.6 85.4 L87.8 88.4 C83 89.4 77 89.4 72.2 88.4 Z"
              fill="#fff8ee"
              opacity="0.92"
            />
            <path
              d="M74.4 93.4 C77 91.4 83 91.4 85.6 93.4 C84 96.6 76 96.6 74.4 93.4 Z"
              fill="#e8847a"
              opacity="0.9"
            />
          </>
        )
      }
      return (
        <>
          <path
            d="M71 93 C75 87.6 85 87.6 89 93"
            fill="none"
            stroke="#8c4a3e"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M75 94.4 C78 92.8 82 92.8 85 94.4"
            fill="none"
            stroke="#7d3a33"
            strokeWidth="0.8"
            strokeLinecap="round"
            opacity="0.5"
          />
        </>
      )
    }
    return (
      <>
        {variant === 0 && (
          <>
            <path d="M72 88 C76 92 84 92 88 88" fill="none" stroke="#a65046" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M74 91 C77 93 83 93 86 91" fill="none" stroke="#7d3a33" strokeWidth="0.8" opacity="0.6" />
          </>
        )}
        {variant === 1 && (
          <>
            <path d="M71 87 C75 84.4 85 84.4 89 87 C87 92.4 83 94.6 80 94.6 C77 94.6 73 92.4 71 87 Z" fill="#c76a62" />
            <path d="M73 87.4 C77 85.4 83 85.4 87 87.4" fill="none" stroke="#9c4a45" strokeWidth="0.9" />
            <path d="M76 91.6 C78 92.4 82 92.4 84 91.6" fill="none" stroke="#f3b0a6" strokeWidth="0.8" opacity="0.8" />
          </>
        )}
        {variant === 2 && <path d="M72 90 C76 92 84 92 88 90" fill="none" stroke="#8c4a3e" strokeWidth="1.5" strokeLinecap="round" />}
        {variant === 3 && (
          <path d="M72 90 C76 94 84 93.4 88 87.8" fill="none" stroke="#a65046" strokeWidth="1.8" strokeLinecap="round" />
        )}
      </>
    )
  }

  return (
    <g>
      <path d={facePath} fill={`url(#skin-${id})`} stroke={p.skinShade} strokeWidth="1.4" />
      {/* 面部立体阴影与高光 */}
      <path
        d={variant === 1 ? 'M104 56 C108 74 104 90 94 98 C99 87 101 72 98 58 Z' : 'M105 56 C109 76 104 94 93 102 C99 90 101 73 97 57 Z'}
        fill={p.skinShade}
        opacity="0.18"
      />
      <path d="M54 43 C60 35 72 31 84 33 C74 38 64 46 59 55 Z" fill="#ffffff" opacity="0.14" />
      <ellipse cx="80" cy="99" rx="9" ry="4" fill="#ffffff" opacity="0.1" />
      <ellipse cx="53" cy="80" rx="8" ry="4.6" fill="#e98b7c" opacity="0.24" />
      <ellipse cx="107" cy="80" rx="8" ry="4.6" fill="#e98b7c" opacity="0.24" />
      {/* 鼻子 */}
      <path
        d="M80 62 C77 70 76.4 75 78.6 79 C80.4 81.4 83.4 81.8 85.6 80.4"
        fill="none"
        stroke={p.skinShade}
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.85"
      />
      <ellipse cx="84.4" cy="79.4" rx="1.5" ry="0.9" fill={p.skinShade} opacity="0.6" />
      {/* 眉与眼：只替换局部表情，常态路径保持原样 */}
      <g transform={`rotate(${browShift.leftRotate} 61 52) translate(0 ${browShift.dy})`}>
        <path
          d={browSpec[0]}
          fill="none"
          stroke={p.hairDark}
          strokeWidth={browSpec[2]}
          strokeLinecap="round"
        />
      </g>
      <g transform={`rotate(${browShift.rightRotate} 99 52) translate(0 ${browShift.dy})`}>
        <path
          d={browSpec[1]}
          fill="none"
          stroke={p.hairDark}
          strokeWidth={browSpec[2]}
          strokeLinecap="round"
        />
      </g>
      <g
        className={blink ? 'avatar-anim avatar-blink' : undefined}
        style={blink ? { animationDelay: `-${variant * 1.35 + 0.6}s` } : undefined}
      >
        {[61, 99].map(renderEye)}
      </g>
      {/* 嘴 */}
      {renderMouth()}
      {/* 胡须与伤疤 */}
      {variant === 2 && (
        <>
          <path
            d="M65 84 C70 79.6 75 79.8 80 83 C85 79.8 90 79.6 95 84 C90 88.4 86 89 80 87 C74 89 70 88.4 65 84 Z"
            fill={p.hairDark}
            opacity="0.92"
          />
          <path d="M54 68 L61 89" stroke="#a85f49" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
          <path d="M55.6 72 L59.2 71" stroke="#a85f49" strokeWidth="1" opacity="0.7" />
          <path d="M57.4 79 L60.6 78" stroke="#a85f49" strokeWidth="1" opacity="0.7" />
        </>
      )}
    </g>
  )
}

function HairBack({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  if (variant !== 1) return null
  return (
    <g>
      {/* 耳后与颈后头发藏在脸与耳朵之后，长发自然垂到肩线 */}
      <path
        d="M46 38 C35 49 30 68 32 88 C33 103 38 116 46 126 C50 132 56 130 57 123 C50 112 47 96 48 80 C49 65 53 53 60 45 Z"
        fill={p.hairDark}
      />
      <path
        d="M113 40 C122 49 128 64 130 82 C131 97 128 110 122 121 C118 128 110 126 111 118 C118 106 121 90 118 73 C116 60 111 50 104 44 Z"
        fill={p.hair}
      />
      {/* 侧马尾从后脑右上方束起，根部与头型相接并自然向右下收尖 */}
      <path
        d="M104 24 C119 18 135 26 141 43 C146 61 142 83 135 99 C130 111 124 121 117 128 C112 133 105 129 107 122 C114 110 122 95 127 79 C131 64 130 50 123 42 C117 36 109 35 101 38 Z"
        fill={`url(#hair-${id})`}
        stroke={p.hairDark}
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M120 38 C132 48 137 66 135 86 C134 99 130 111 125 120 C128 104 131 88 130 72 C129 58 125 47 118 41 Z"
        fill={p.hairLight}
        opacity="0.35"
      />
      <path d="M114 46 C122 58 125 74 124 91" fill="none" stroke={p.hairDark} strokeWidth="1.1" opacity="0.5" />
      <path
        d="M116 31 C123 30 130 34 134 41 L131 48 C127 42 121 38 114 39 Z"
        fill="#b9584e"
        stroke="#7e3a34"
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
      <circle cx="125" cy="38" r="1.4" fill="#e8b46a" />
    </g>
  )
}

function HairFront({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  if (variant === 0) {
    return (
      <g>
        {/* 发际线与颅骨轮廓贴合，鬓角自然收尖并留在耳前，不遮耳朵 */}
        <path
          d="M38 55 C37 35 47 18 66 11 C78 6 97 7 110 16 C118 21 122 33 121 47 C121 54 120 59 117 64 C116 57 115 49 112 43 C105 33 92 27 77 28 C62 29 51 37 47 49 C45 55 45 61 44 66 C41 67 38 62 38 55 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path d="M48 35 C57 22 73 16 90 18 C76 20 63 27 54 40 C51 38 49 36 48 35 Z" fill={p.hairLight} opacity="0.42" />
        <path d="M58 19 C72 12 89 12 101 18 C88 16 73 18 62 23 Z" fill={p.hairLight} opacity="0.28" />
        <path d="M112 29 C118 37 120 47 118 58 C116 46 112 37 105 31 Z" fill={p.hairDark} opacity="0.35" />
        <path d="M57 25 C47 35 44 47 45 59" fill="none" stroke={p.hairLight} strokeWidth="1" opacity="0.32" />
        <path d="M99 23 C108 29 113 38 114 50" fill="none" stroke={p.hairDark} strokeWidth="1" opacity="0.35" />
      </g>
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path
          d="M41 53 C38 35 48 19 68 13 C88 8 110 15 119 34 C123 43 122 53 117 60 C115 44 107 34 94 29 C78 23 60 27 51 40 C47 46 45 52 46 60 C43 62 41 58 41 53 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {/* 侧分刘海从左侧发线扫向右额，压在发际线上 */}
        <path
          d="M59 19 C73 17 88 21 100 29 C108 34 113 41 116 50 C111 42 104 35 94 30 C82 24 68 25 56 32 C53 28 55 22 59 19 Z"
          fill={p.hair}
          stroke={p.hairDark}
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
        <path d="M48 43 C54 29 67 21 82 21 C69 26 60 34 56 48 C53 47 50 45 48 43 Z" fill={p.hairLight} opacity="0.32" />
        <path d="M105 24 C114 32 119 43 118 57 C115 44 110 34 102 28 Z" fill={p.hairLight} opacity="0.28" />
        {/* 鬓角贴合颞部并收尖，耳钉与耳朵保持露出 */}
        <path d="M45 45 C41 50 40 55 42 60 C44 62 46 60 46 57 C46 53 47 50 48 47 Z" fill={p.hair} />
        <path d="M115 45 C119 50 120 56 118 62 C116 64 114 62 114 58 C114 54 113 50 112 47 Z" fill={p.hairDark} />
        <circle cx="40" cy="71" r="2.1" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.5" />
        <circle cx="119" cy="71" r="2.1" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.5" />
      </g>
    )
  }
  if (variant === 2) {
    return (
      <g>
        <path
          d="M39 54 C38 34 48 15 68 8 C82 4 101 6 112 17 C119 24 122 36 121 50 C121 56 120 61 117 65 C116 57 115 49 112 43 C104 33 92 27 78 28 C63 29 52 36 48 48 C46 54 45 60 44 66 C41 67 39 62 39 54 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {/* 灰白鬓发沿头型走向，短发轮廓干净，鬓角收尖不压耳朵 */}
        <path d="M44 43 C46 32 53 22 64 16 C57 24 52 34 51 47 C48 46 46 45 44 43 Z" fill="#d6cec0" opacity="0.42" />
        <path d="M60 17 C66 14 72 13 78 13 C69 18 61 25 56 34 C56 26 58 21 60 17 Z" fill="#d6cec0" opacity="0.26" />
        <path d="M108 22 C116 30 120 41 119 56 C116 44 111 35 103 29 Z" fill={p.hairLight} opacity="0.35" />
        <path d="M54 28 C47 38 45 49 45 60" fill="none" stroke={p.hairDark} strokeWidth="1" opacity="0.28" />
        <path d="M99 23 C108 29 113 38 114 50" fill="none" stroke={p.hairDark} strokeWidth="1" opacity="0.35" />
      </g>
    )
  }
  return (
    <g>
      <path
        d="M40 52 C39 35 48 21 65 15 C79 10 97 11 110 18 C118 24 121 35 120 49 C120 54 119 59 116 64 C115 56 114 49 111 44 C105 36 94 31 82 32 C67 32 55 39 49 50 C46 56 45 61 44 66 C41 67 40 61 40 52 Z"
        fill={`url(#hair-${id})`}
        stroke={p.hairDark}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* 贝雷帽下露出的斜分刘海 */}
      <path
        d="M48 46 C58 37 72 34 86 35 C96 36 104 39 111 44 C100 42 88 42 78 44 C67 46 57 50 50 56 C48 53 47 49 48 46 Z"
        fill={p.hair}
        stroke={p.hairDark}
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
      <path d="M53 42 C63 34 77 31 91 33 C79 34 66 38 57 46 C55 45 54 43 53 42 Z" fill={p.hairLight} opacity="0.38" />
      <path d="M44 58 C45 53 47 49 50 46 C51 51 50 57 48 63 C46 65 44 62 44 58 Z" fill={p.hairDark} />
      <path d="M115 47 C119 51 120 57 118 62 C116 64 114 62 114 58 C114 54 113 51 112 49 Z" fill={p.hairDark} />
    </g>
  )
}

function Accessories({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  if (variant === 3) {
    return (
      <g>
        <path
          d="M34 41 C39 22 60 10 84 10 C106 10 123 19 129 31 C132 37 130 42 124 41 C100 33 78 31 56 35 C46 37 39 39 34 41 Z"
          fill={`url(#beret-${id})`}
          stroke="#2d2138"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M35 41 C56 33 84 31 106 34 C118 36 126 39 129 42 C129 47 124 50 117 48 C98 42 74 41 52 45 C43 46 37 46 35 41 Z" fill="#392b49" />
        <circle cx="109" cy="25" r="5.4" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.8" />
        <path d="M109 21.6 L110.7 24.6 L114 25.1 L111.6 27.4 L112.3 30.7 L109 29 L105.7 30.7 L106.4 27.4 L104 25.1 L107.3 24.6 Z" fill="#5b4518" />
        <path d="M121 58 C125 60 126 65 126 69" fill="none" stroke={p.hairDark} strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="125" cy="70" r="4.2" fill="#241b30" stroke="#8f7bb0" strokeWidth="1" />
        <circle cx="125" cy="70" r="1.5" fill="#b9a7e0" />
        <path d="M121 73 C114 78 107 82 100 84" fill="none" stroke={p.hairDark} strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="99" cy="84" r="2.1" fill="#3a2c4a" stroke="#8f7bb0" strokeWidth="0.8" />
        <path d="M100 85 C98 92 97 101 97 112" fill="none" stroke={p.hairDark} strokeWidth="1.4" opacity="0.75" />
      </g>
    )
  }
  return null
}

function EmotionAccents({ emotion }: { emotion: AvatarEmotion }) {
  if (emotion === 'idle') return null
  if (emotion === 'thinking') {
    return (
      <g className="avatar-accents avatar-accents-thinking" aria-hidden="true">
        <circle cx="132" cy="24" r="2.1" fill="#f6edd7" opacity="0.92" />
        <circle cx="140" cy="18" r="2.8" fill="#f6edd7" opacity="0.88" />
        <circle cx="149" cy="11" r="3.4" fill="#f6edd7" opacity="0.82" />
      </g>
    )
  }
  if (emotion === 'proud') {
    return (
      <g
        className="avatar-accents avatar-accents-proud"
        aria-hidden="true"
        fill="#ffe28a"
        stroke="#946a1e"
        strokeWidth="0.5"
      >
        <path d="M128 16 l1.8 4.2 4.2 1.8 -4.2 1.8 -1.8 4.2 -1.8 -4.2 -4.2 -1.8 4.2 -1.8 z" />
        <path d="M143 32 l1.3 3 3 1.3 -3 1.3 -1.3 3 -1.3 -3 -3 -1.3 3 -1.3 z" />
        <path d="M121 36 l1 2.3 2.3 1 -2.3 1 -1 2.3 -1 -2.3 -2.3 -1 2.3 -1 z" opacity="0.85" />
      </g>
    )
  }
  if (emotion === 'tense') {
    return (
      <g className="avatar-accents avatar-accents-tense" aria-hidden="true">
        <path
          d="M131 38 C131 45 126.4 48 126.4 52.6 C126.4 56.3 129.2 58.6 132.4 58.6 C135.6 58.6 138.4 56.3 138.4 52.6 C138.4 48 134.4 45 131 38 Z"
          fill="#b9e4f7"
          stroke="#5b9dc2"
          strokeWidth="1.2"
        />
        <path
          d="M128.4 51.4 C128.4 53.6 129.8 55.2 131.8 55.4"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1"
          strokeLinecap="round"
          opacity="0.75"
        />
      </g>
    )
  }
  if (emotion === 'victory') {
    return (
      <g className="avatar-accents avatar-accents-victory" aria-hidden="true">
        <path
          d="M80 2 L82.4 7.4 L88 8.6 L83.8 12.2 L84.8 18 L80 15 L75.2 18 L76.2 12.2 L72 8.6 L77.6 7.4 Z"
          fill="#ffe289"
          stroke="#9a6a1e"
          strokeWidth="0.6"
        />
        <path
          d="M126 20 l1.7 4 4 1.7 -4 1.7 -1.7 4 -1.7 -4 -4 -1.7 4 -1.7 z"
          fill="#ffe9a6"
          stroke="#9a6a1e"
          strokeWidth="0.5"
        />
        <path
          d="M32 26 l1.4 3.2 3.2 1.4 -3.2 1.4 -1.4 3.2 -1.4 -3.2 -3.2 -1.4 3.2 -1.4 z"
          fill="#ffe9a6"
          stroke="#9a6a1e"
          strokeWidth="0.5"
        />
      </g>
    )
  }
  return (
    <g
      className="avatar-accents avatar-accents-defeat"
      aria-hidden="true"
      stroke="#6c7680"
      strokeWidth="1.3"
      strokeLinecap="round"
      opacity="0.55"
    >
      <path d="M126 24 L126 33" />
      <path d="M133 20 L133 31" />
      <path d="M140 25 L140 33" />
    </g>
  )
}

function AvatarBase({
  variant,
  className,
  emotion = 'idle',
  animate = true,
}: AvatarProps) {
  const id = useId().replace(/[:]/g, '')
  const themeId = useJunqi((state) => state.settings.theme)
  if (normalizeThemeId(themeId) === 'chibiAcademy') {
    return (
      <ChibiAvatar
        variant={variant}
        className={className}
        emotion={emotion}
        animate={animate}
      />
    )
  }
  if (normalizeThemeId(themeId) === 'inkLegion') {
    return (
      <InkAvatar
        variant={variant}
        className={className}
        emotion={emotion}
        animate={animate}
      />
    )
  }
  const index = ((variant % PALETTES.length) + PALETTES.length) % PALETTES.length
  const p = PALETTES[index]
  const classes = [className, 'avatar-emotion', `avatar-emotion-${emotion}`]
    .filter(Boolean)
    .join(' ')

  return (
    <svg
      className={classes}
      data-emotion={emotion}
      viewBox="0 0 160 220"
      role="img"
      aria-label="玩家角色立绘"
    >
      <defs>
        <linearGradient id={`skin-${id}`} x1="0.3" y1="0" x2="0.7" y2="1">
          <stop offset="0%" stopColor={p.skinLight} />
          <stop offset="62%" stopColor={p.skin} />
          <stop offset="100%" stopColor={p.skin} />
        </linearGradient>
        <linearGradient id={`hair-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={p.hairLight} />
          <stop offset="48%" stopColor={p.hair} />
          <stop offset="100%" stopColor={p.hairDark} />
        </linearGradient>
        <linearGradient id={`uniform-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={p.uniformLight} />
          <stop offset="45%" stopColor={p.uniform} />
          <stop offset="100%" stopColor={p.uniformDark} />
        </linearGradient>
        <linearGradient id={`metal-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f7e7ae" />
          <stop offset="45%" stopColor={p.trim} />
          <stop offset="100%" stopColor="#96712a" />
        </linearGradient>
        <linearGradient id={`beret-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#6c5387" />
          <stop offset="55%" stopColor="#4a3565" />
          <stop offset="100%" stopColor="#2c1e3d" />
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
            cy="72"
            r="59"
            fill="none"
            stroke="#ffe38a"
            strokeWidth="1.6"
            strokeDasharray="3 7"
            strokeLinecap="round"
            opacity="0.5"
          />
        )}
        <ellipse cx="80" cy="207" rx="34" ry="7" fill="rgba(0,0,0,0.22)" />
        <HairBack id={id} palette={p} variant={index} />
        <TorsoBase id={id} palette={p} />

        {index === 0 && (
          <>
            <Epaulette x={30} y={127} flip={false} palette={p} id={id} stars={1} />
            <Epaulette x={130} y={127} flip palette={p} id={id} stars={1} />
          </>
        )}
        {index === 1 && (
          <>
            <Epaulette x={29} y={127} flip={false} palette={p} id={id} stars={2} />
            <Epaulette x={131} y={127} flip palette={p} id={id} stars={2} />
          </>
        )}
        {index === 2 && (
          <g transform="translate(0 -4)">
            <path d="M28 133 L58 132 C63 133 65 138 62 143 L29 145 C24 143 23 137 28 133 Z" fill="#7a6a55" stroke="#4a3d2c" strokeWidth="1" />
            <path d="M132 133 L102 132 C97 133 95 138 98 143 L131 145 C136 143 137 137 132 133 Z" fill="#7a6a55" stroke="#4a3d2c" strokeWidth="1" />
            <circle cx="37" cy="138" r="1.4" fill="#3e3324" />
            <circle cx="49" cy="138" r="1.4" fill="#3e3324" />
            <circle cx="123" cy="138" r="1.4" fill="#3e3324" />
            <circle cx="111" cy="138" r="1.4" fill="#3e3324" />
          </g>
        )}
        {index === 3 && (
          <g transform="translate(0 -4)">
            <path d="M30 134 L58 133 C62 135 63 140 60 144 L31 145 C27 142 26 137 30 134 Z" fill="#3a2a4c" stroke="#241733" strokeWidth="0.9" />
            <path d="M130 134 L102 133 C98 135 97 140 100 144 L129 145 C133 142 134 137 130 134 Z" fill="#3a2a4c" stroke="#241733" strokeWidth="0.9" />
          </g>
        )}

        <Neck id={id} palette={p} />
        <Collar id={id} palette={p} variant={index} />

        <ellipse cx={index === 1 ? 41 : 40} cy="64" rx="7" ry="10.4" fill={`url(#skin-${id})`} stroke={p.skinShade} strokeWidth="1.2" />
        <ellipse cx={index === 1 ? 119 : 120} cy="64" rx="7" ry="10.4" fill={`url(#skin-${id})`} stroke={p.skinShade} strokeWidth="1.2" />
        <path d="M37.5 59 C41 62 41 67 38 70" fill="none" stroke={p.skinShade} strokeWidth="1" opacity="0.75" />
        <path d="M122.5 59 C119 62 119 67 122 70" fill="none" stroke={p.skinShade} strokeWidth="1" opacity="0.75" />

        <Face id={id} palette={p} variant={index} emotion={emotion} animate={animate} />
        <HairFront id={id} palette={p} variant={index} />
        <Accessories id={id} palette={p} variant={index} />
        <EmotionAccents emotion={emotion} />
      </g>
    </svg>
  )
}

export const Avatar = memo(AvatarBase)
