import { memo, useId } from 'react'
import type { AvatarEmotion } from '../game/emotions'

interface ChibiAvatarProps {
  variant: number
  className?: string
  emotion?: AvatarEmotion
  animate?: boolean
}

interface ChibiPalette {
  skin: string
  skinLight: string
  skinShade: string
  hair: string
  hairDark: string
  hairLight: string
  uniform: string
  uniformLight: string
  uniformDark: string
  trim: string
  accent: string
  eye: string
}

const CHIBI_PALETTES: ChibiPalette[] = [
  {
    skin: '#ffd9bd',
    skinLight: '#fff0e2',
    skinShade: '#e6a98a',
    hair: '#4a3428',
    hairDark: '#2b1c16',
    hairLight: '#805d45',
    uniform: '#3fbf9d',
    uniformLight: '#8be8ce',
    uniformDark: '#228673',
    trim: '#ffe17a',
    accent: '#ff8a70',
    eye: '#2d8d78',
  },
  {
    skin: '#ffe0c9',
    skinLight: '#fff3e9',
    skinShade: '#e8ae90',
    hair: '#644230',
    hairDark: '#3d251b',
    hairLight: '#96694e',
    uniform: '#4b9ee8',
    uniformLight: '#9bd5ff',
    uniformDark: '#2a69b3',
    trim: '#ffe17a',
    accent: '#ff86a6',
    eye: '#3a79ba',
  },
  {
    skin: '#ffd5b4',
    skinLight: '#ffeddc',
    skinShade: '#dca07b',
    hair: '#7e7a86',
    hairDark: '#50505e',
    hairLight: '#c9c7d3',
    uniform: '#f08a55',
    uniformLight: '#ffc19c',
    uniformDark: '#ba5a32',
    trim: '#ffe27a',
    accent: '#ffd166',
    eye: '#9a5a32',
  },
  {
    skin: '#ffe0c7',
    skinLight: '#fff2e6',
    skinShade: '#e5ad90',
    hair: '#33263f',
    hairDark: '#1f162b',
    hairLight: '#665080',
    uniform: '#9b7ce8',
    uniformLight: '#d2bcff',
    uniformDark: '#6b4cb9',
    trim: '#ffe17a',
    accent: '#7fdccf',
    eye: '#7050bf',
  },
]

function ChibiEyes({
  palette,
  variant,
  emotion,
  animate,
}: {
  palette: ChibiPalette
  variant: number
  emotion: AvatarEmotion
  animate: boolean
}) {
  if (emotion === 'victory') {
    return (
      <g fill="none" stroke={palette.hairDark} strokeWidth="4.6" strokeLinecap="round">
        <path d="M43 105 Q56 91 69 105" />
        <path d="M91 105 Q104 91 117 105" />
      </g>
    )
  }
  if (emotion === 'defeat') {
    return (
      <g>
        <g fill="none" stroke={palette.hairDark} strokeWidth="4.2" strokeLinecap="round">
          <path d="M44 99 Q56 108 68 99" />
          <path d="M92 99 Q104 108 116 99" />
        </g>
        <path
          d="M119 110 C119 116 114.5 119 114.5 123.2 C114.5 126.5 116.6 128.6 119.4 128.6 C122.2 128.6 124.3 126.5 124.3 123.2 C124.3 119 121 116 119 110 Z"
          fill="#a6e6ff"
          stroke="#4ba6cf"
          strokeWidth="1.4"
        />
      </g>
    )
  }

  const thinking = emotion === 'thinking'
  const tense = emotion === 'tense'
  const narrow = tense ? 0.86 : 1
  const pupilDx = thinking ? 2.4 : 0
  const pupilDy = thinking ? -1.6 : tense ? 1 : 0

  const eye = (cx: number) => (
    <g key={cx}>
      <ellipse
        cx={cx}
        cy="103"
        rx="10.6"
        ry={13 * narrow}
        fill="#fffdf8"
        stroke="#433854"
        strokeWidth="1.8"
      />
      <g transform={`translate(${cx + pupilDx} ${103 + pupilDy})`}>
        <ellipse cx="0" cy="0" rx="7.8" ry={10.2 * narrow} fill={palette.eye} />
        <ellipse cx="0" cy="0.6" rx="4" ry={5.9 * narrow} fill="#231d34" />
        <circle cx="2.8" cy="-4.2" r="3" fill="#ffffff" />
        <circle cx="-2.5" cy="3.2" r="1.5" fill="#ffffff" opacity="0.82" />
      </g>
      <path
        d={`M${cx - 10} 96 Q${cx} 89 ${cx + 10} 96`}
        fill="none"
        stroke={palette.hairDark}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </g>
  )

  const eyes = [57, 103].map(eye)
  const blink = animate && !tense
  if (!blink) return <g>{eyes}</g>
  return (
    <g
      className="avatar-anim avatar-blink"
      style={{ animationDelay: `-${variant * 1.25 + 0.5}s` }}
    >
      {eyes}
    </g>
  )
}

function ChibiMouth({ palette, variant, emotion }: { palette: ChibiPalette; variant: number; emotion: AvatarEmotion }) {
  if (emotion === 'thinking') {
    return (
      <g>
        <ellipse cx="82" cy="131" rx="3.4" ry="4" fill="#b95c68" />
        <path d="M72 124 Q77 121.5 82 124" fill="none" stroke={palette.hairDark} strokeWidth="2.4" strokeLinecap="round" />
      </g>
    )
  }
  if (emotion === 'proud') {
    return (
      <g>
        <path d="M68 124 Q80 121 92 124 Q89 141 80 141 Q71 141 68 124 Z" fill="#b95464" stroke="#8d3d4c" strokeWidth="1.2" />
        <path d="M73 132 Q80 129 87 132 Q84 138 80 138 Q76 138 73 132 Z" fill="#ff9eaa" />
        <path d="M71 125.2 Q80 123.6 89 125.2 L88 128 Q80 126.8 72 128 Z" fill="#fffdf5" />
      </g>
    )
  }
  if (emotion === 'tense') {
    return (
      <path
        d="M70 131 Q74 127 78 131 T86 131 T92 129"
        fill="none"
        stroke="#a24e5a"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )
  }
  if (emotion === 'victory') {
    return (
      <g>
        <path d="M65 122 Q80 118 95 122 Q92 145 80 145 Q68 145 65 122 Z" fill="#b64f61" stroke="#893846" strokeWidth="1.3" />
        <path d="M68 123.4 Q80 121.4 92 123.4 L90.5 128 Q80 126.2 69.5 128 Z" fill="#fffdf5" />
        <path d="M73 136 Q80 131 87 136 Q84 143 80 143 Q76 143 73 136 Z" fill="#ff9eaa" />
      </g>
    )
  }
  if (emotion === 'defeat') {
    return (
      <path d="M70 135 Q80 126 90 135" fill="none" stroke="#a24e5a" strokeWidth="2.8" strokeLinecap="round" />
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path d="M71 124 Q80 122 89 124 Q87 137 80 137 Q73 137 71 124 Z" fill="#c55f70" stroke="#9c4555" strokeWidth="1.1" />
        <path d="M75 132 Q80 130 85 132 Q83 136 80 136 Q77 136 75 132 Z" fill="#ffa1aa" />
      </g>
    )
  }
  if (variant === 3) {
    return (
      <path d="M71 129 Q80 134 88 126" fill="none" stroke="#a24e5a" strokeWidth="2.6" strokeLinecap="round" />
    )
  }
  return (
    <path
      d="M71 127 Q80 136 89 127"
      fill="none"
      stroke="#a24e5a"
      strokeWidth={variant === 2 ? 2.2 : 2.7}
      strokeLinecap="round"
    />
  )
}

function ChibiAccents({ emotion }: { emotion: AvatarEmotion }) {
  if (emotion === 'thinking') {
    return (
      <g className="avatar-accents avatar-accents-thinking" aria-hidden="true">
        <circle cx="132" cy="27" r="3.6" fill="#fffbe6" stroke="#e9a94c" strokeWidth="1.6" />
        <circle cx="143" cy="18" r="4.8" fill="#fffbe6" stroke="#e9a94c" strokeWidth="1.6" />
        <circle cx="153" cy="8" r="5.8" fill="#fffbe6" stroke="#e9a94c" strokeWidth="1.6" />
      </g>
    )
  }
  if (emotion === 'proud' || emotion === 'victory') {
    return (
      <g
        className={`avatar-accents avatar-accents-${emotion}`}
        aria-hidden="true"
        fill="#ffe36e"
        stroke="#e39a2e"
        strokeWidth="1"
        strokeLinejoin="round"
      >
        <path d="M132 20 l2.6 5.6 5.6 2.6 -5.6 2.6 -2.6 5.6 -2.6 -5.6 -5.6 -2.6 5.6 -2.6 z" />
        <path d="M148 42 l1.8 4 4 1.8 -4 1.8 -1.8 4 -1.8 -4 -4 -1.8 4 -1.8 z" />
        <path d="M20 42 l2 4.4 4.4 2 -4.4 2 -2 4.4 -2 -4.4 -4.4 -2 4.4 -2 z" />
      </g>
    )
  }
  if (emotion === 'tense') {
    return (
      <g className="avatar-accents avatar-accents-tense" aria-hidden="true">
        <path
          d="M139 55 C139 63 133 66.5 133 72 C133 76.2 135.8 79 139.2 79 C142.6 79 145.4 76.2 145.4 72 C145.4 66.5 141 63 139 55 Z"
          fill="#a6e6ff"
          stroke="#4ba6cf"
          strokeWidth="1.5"
        />
        <path d="M136.5 71.4 C136.8 68.8 138 67.4 139 66" fill="none" stroke="#e9fbff" strokeWidth="1.4" strokeLinecap="round" />
      </g>
    )
  }
  return null
}

function ChibiAvatarBase({
  variant,
  className,
  emotion = 'idle',
  animate = true,
}: ChibiAvatarProps) {
  const id = useId().replace(/[:]/g, '')
  const index = ((variant % CHIBI_PALETTES.length) + CHIBI_PALETTES.length) % CHIBI_PALETTES.length
  const p = CHIBI_PALETTES[index]
  const classes = [className, 'avatar-emotion', 'avatar-chibi', `avatar-emotion-${emotion}`]
    .filter(Boolean)
    .join(' ')
  const browRotateLeft =
    emotion === 'tense' ? 12 : emotion === 'thinking' ? -4 : emotion === 'victory' ? 3 : emotion === 'defeat' ? -8 : 0
  const browRotateRight =
    emotion === 'tense' ? -12 : emotion === 'thinking' ? 2 : emotion === 'victory' ? -3 : emotion === 'defeat' ? 8 : 0
  const browLift = emotion === 'proud' || emotion === 'victory' ? -2.5 : emotion === 'thinking' ? 1.4 : 0
  const browWidth = index === 2 ? 4.4 : index === 3 ? 3.2 : 3.4

  return (
    <svg
      className={classes}
      data-emotion={emotion}
      data-avatar-style="chibi"
      viewBox="0 0 160 220"
      role="img"
      aria-label="玩家角色 Q 版立绘"
    >
      <defs>
        <linearGradient id={`chibi-skin-${id}`} x1="0.3" y1="0" x2="0.7" y2="1">
          <stop offset="0%" stopColor={p.skinLight} />
          <stop offset="58%" stopColor={p.skin} />
          <stop offset="100%" stopColor={p.skin} />
        </linearGradient>
        <linearGradient id={`chibi-hair-${id}`} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor={p.hairLight} />
          <stop offset="46%" stopColor={p.hair} />
          <stop offset="100%" stopColor={p.hairDark} />
        </linearGradient>
        <linearGradient id={`chibi-uniform-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor={p.uniformLight} />
          <stop offset="48%" stopColor={p.uniform} />
          <stop offset="100%" stopColor={p.uniformDark} />
        </linearGradient>
        <linearGradient id={`chibi-beret-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#9d82dc" />
          <stop offset="55%" stopColor="#7657bb" />
          <stop offset="100%" stopColor="#543a91" />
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
            cy="96"
            r="73"
            fill="none"
            stroke="#ffe58a"
            strokeWidth="3"
            strokeDasharray="5 9"
            strokeLinecap="round"
            opacity="0.72"
          />
        )}
        <ellipse cx="80" cy="208" rx="44" ry="7.5" fill="rgba(42, 96, 122, 0.24)" />

        {index === 1 && (
          <g>
            <path
              d="M111 48 C139 42 156 68 150 102 C145 129 128 146 113 137 C106 133 108 123 116 114 C130 98 134 77 119 61 Z"
              fill={`url(#chibi-hair-${id})`}
              stroke={p.hairDark}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M132 62 C144 76 143 99 134 116 C138 98 138 80 128 66 Z"
              fill={p.hairLight}
              opacity="0.36"
            />
            <path d="M129 56 C120 50 114 52 111 59 C118 60 123 62 127 66 Z" fill={p.accent} stroke="#b34763" strokeWidth="1.2" />
            <path d="M130 56 C139 49 147 51 149 59 C141 60 136 62 132 66 Z" fill={p.accent} stroke="#b34763" strokeWidth="1.2" />
            <circle cx="130" cy="59" r="5" fill="#ffe27a" stroke="#c9862d" strokeWidth="1.3" />
          </g>
        )}

        {/* 圆滚滚的军校制服与肩章 */}
        <path
          d="M25 220 C25 185 45 155 80 155 C115 155 135 185 135 220 Z"
          fill={`url(#chibi-uniform-${id})`}
          stroke={p.uniformDark}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <path
          d="M31 211 C35 181 51 162 80 162 C109 162 125 181 129 211"
          fill="none"
          stroke={p.uniformLight}
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.5"
        />
        <path
          d="M57 156 L80 177 L103 156 C97 153 89 152 80 152 C71 152 63 153 57 156 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M73 177 L80 171 L87 177 L82 192 L80 184 L78 192 Z" fill={p.accent} stroke={p.uniformDark} strokeWidth="1.2" strokeLinejoin="round" />
        <circle cx="80" cy="175.5" r="3.4" fill={p.trim} stroke={p.uniformDark} strokeWidth="1" />

        <g transform="rotate(-20 44 164)">
          <rect x="30" y="158" width="30" height="11" rx="5.5" fill={p.trim} stroke={p.uniformDark} strokeWidth="1.4" />
          <circle cx="45" cy="163.5" r="3" fill={p.uniformDark} opacity="0.65" />
        </g>
        <g transform="rotate(20 116 164)">
          <rect x="100" y="158" width="30" height="11" rx="5.5" fill={p.trim} stroke={p.uniformDark} strokeWidth="1.4" />
          <circle cx="115" cy="163.5" r="3" fill={p.uniformDark} opacity="0.65" />
        </g>

        {/* 小圆耳与头部 */}
        <circle cx="23" cy="100" r="9" fill={`url(#chibi-skin-${id})`} stroke={p.skinShade} strokeWidth="2" />
        <circle cx="137" cy="100" r="9" fill={`url(#chibi-skin-${id})`} stroke={p.skinShade} strokeWidth="2" />
        <path
          d="M80 36 C114 36 137 59 137 94 C137 125 115 147 80 147 C45 147 23 125 23 94 C23 59 46 36 80 36 Z"
          fill={`url(#chibi-skin-${id})`}
          stroke={p.skinShade}
          strokeWidth="2.2"
        />
        <path d="M42 67 C50 54 65 46 83 46 C65 51 53 61 47 75 Z" fill="#ffffff" opacity="0.22" />
        <ellipse cx="44" cy="119" rx="8" ry="4.6" fill="#ff8fa0" opacity="0.46" />
        <ellipse cx="116" cy="119" rx="8" ry="4.6" fill="#ff8fa0" opacity="0.46" />
        <path d="M80 112 C77 116 77 118.5 79 119.8 C80.3 120.8 82.2 120.6 83.4 119.6" fill="none" stroke={p.skinShade} strokeWidth="1.8" strokeLinecap="round" opacity="0.85" />

        <g transform={`rotate(${browRotateLeft} 56 86) translate(0 ${browLift})`}>
          <path
            d={index === 2 ? 'M45 86 Q56 82 67 87' : 'M46 86 Q56 81 67 86'}
            fill="none"
            stroke={p.hairDark}
            strokeWidth={browWidth}
            strokeLinecap="round"
          />
        </g>
        <g transform={`rotate(${browRotateRight} 104 86) translate(0 ${browLift})`}>
          <path
            d={index === 2 ? 'M93 87 Q104 82 115 86' : 'M93 86 Q104 81 114 86'}
            fill="none"
            stroke={p.hairDark}
            strokeWidth={browWidth}
            strokeLinecap="round"
          />
        </g>

        <ChibiEyes palette={p} variant={index} emotion={emotion} animate={animate} />

        {index === 2 && (
          <>
            <path
              d="M60 118 C68 111 75 112 80 118 C85 112 92 111 100 118 C92 124 86 124.4 80 122.4 C74 124.4 68 124 60 118 Z"
              fill={p.hairDark}
              opacity="0.94"
            />
            <path d="M41 106 L47 123" stroke="#b86a56" strokeWidth="2" strokeLinecap="round" opacity="0.86" />
            <path d="M42.2 110 L45.8 109" stroke="#b86a56" strokeWidth="1.3" opacity="0.8" />
            <path d="M43.8 116 L47.2 115" stroke="#b86a56" strokeWidth="1.3" opacity="0.8" />
          </>
        )}

        <ChibiMouth palette={p} variant={index} emotion={emotion} />

        {index === 0 && (
          <path
            d="M21 100 C17 58 44 28 80 28 C116 28 143 58 139 100 C134 78 123 64 107 56 C91 68 69 70 51 60 C39 67 29 82 21 100 Z"
            fill={`url(#chibi-hair-${id})`}
            stroke={p.hairDark}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        )}
        {index === 0 && (
          <>
            <path d="M46 50 C57 37 75 33 93 36 C74 38 60 45 50 57 Z" fill={p.hairLight} opacity="0.42" />
            <path d="M112 48 C125 58 133 74 134 94 C129 76 121 61 107 53 Z" fill={p.hairDark} opacity="0.32" />
          </>
        )}

        {index === 1 && (
          <>
            <path
              d="M21 100 C17 58 44 28 80 28 C116 28 143 58 139 100 C134 79 121 64 103 57 C86 67 63 69 46 62 C35 70 27 84 21 100 Z"
              fill={`url(#chibi-hair-${id})`}
              stroke={p.hairDark}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path d="M52 40 C66 30 86 29 105 38 C86 36 69 40 55 50 C51 48 50 43 52 40 Z" fill={p.hairLight} opacity="0.4" />
            <path d="M116 48 C126 58 132 72 134 88 C128 73 120 61 109 54 Z" fill={p.hairLight} opacity="0.34" />
          </>
        )}

        {index === 2 && (
          <>
            <path
              d="M22 98 C19 60 45 30 80 30 C115 30 141 60 138 98 C135 80 126 67 114 61 C102 55 94 51 82 51 C70 51 58 56 45 62 C34 68 26 80 22 98 Z"
              fill={`url(#chibi-hair-${id})`}
              stroke={p.hairDark}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path d="M43 58 C51 46 64 38 79 36 C64 42 52 51 46 65 Z" fill="#e6e3ec" opacity="0.46" />
            <path d="M111 52 C125 61 133 75 136 92 C130 75 122 63 109 57 Z" fill={p.hairLight} opacity="0.42" />
            <path d="M80 32 C84 25 92 24 96 28 C90 28 86 31 84 36 Z" fill={p.hairDark} />
          </>
        )}

        {index === 3 && (
          <>
            <path
              d="M23 96 C20 58 47 32 80 32 C113 32 141 58 137 96 C133 77 119 63 103 58 C90 64 72 65 54 60 C42 68 30 81 23 96 Z"
              fill={`url(#chibi-hair-${id})`}
              stroke={p.hairDark}
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            <path
              d="M27 73 C28 42 54 20 86 21 C113 22 137 40 140 65 C141 76 133 84 121 81 C96 75 65 75 42 85 C33 88 26 83 27 73 Z"
              fill={`url(#chibi-beret-${id})`}
              stroke="#392763"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <path d="M38 77 C63 66 100 65 132 73 C133 81 127 86 117 84 C93 78 66 80 45 88 C39 88 36 83 38 77 Z" fill="#493177" />
            <path d="M90 22 L92 13" stroke="#392763" strokeWidth="3" strokeLinecap="round" />
            <circle cx="100" cy="54" r="7.2" fill={p.trim} stroke="#8c5a1f" strokeWidth="1.5" />
            <path d="M100 49.5 L101.9 52.8 L105.6 53.3 L103 55.8 L103.6 59.5 L100 57.7 L96.4 59.5 L97 55.8 L94.4 53.3 L98.1 52.8 Z" fill="#7c521d" />
            <path d="M47 47 C59 35 76 28 93 28 C74 32 60 41 51 54 Z" fill="#ffffff" opacity="0.2" />
          </>
        )}

        <ChibiAccents emotion={emotion} />
      </g>
    </svg>
  )
}

export const ChibiAvatar = memo(ChibiAvatarBase)