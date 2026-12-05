import { useId } from 'react'

interface AvatarProps {
  variant: number
  className?: string
}

const HAIR = ['#6b4527', '#7d4b2c', '#2d2928', '#5a3523']
const SKIN = ['#f3c9a6', '#f5cbaa', '#efc19c', '#f4c7a2']

export function Avatar({ variant, className }: AvatarProps) {
  const id = useId().replace(/:/g, '')
  const hair = HAIR[variant % HAIR.length]
  const skin = SKIN[variant % SKIN.length]
  const skinShade = '#dda27d'
  const outline = '#4b2d20'
  const eye = '#3a2a23'

  const hairShape = () => {
    if (variant === 1) {
      return (
        <g>
          <circle cx="30" cy="31" r="17" fill={hair} stroke={outline} strokeWidth="1.6" />
          <circle cx="130" cy="31" r="17" fill={hair} stroke={outline} strokeWidth="1.6" />
          <path
            d="M40 62 Q38 24 80 20 Q122 24 120 62 L112 46 Q102 34 80 34 Q58 34 48 46 Z"
            fill={hair}
            stroke={outline}
            strokeWidth="1.6"
          />
          <path
            d="M45 48 Q54 32 76 33 Q62 40 58 56 Q51 50 45 48 Z"
            fill={hair}
            stroke={outline}
            strokeWidth="1.4"
          />
          <path d="M113 46 Q106 68 112 92" fill="none" stroke={hair} strokeWidth="9" strokeLinecap="round" />
          <path d="M47 46 Q54 68 48 92" fill="none" stroke={hair} strokeWidth="9" strokeLinecap="round" />
          <rect x="122" y="17" width="9" height="7" rx="3" fill="#e46a5a" stroke="#8b2f27" strokeWidth="1" />
        </g>
      )
    }
    if (variant === 2) {
      return (
        <g>
          <path
            d="M34 62 L42 22 L54 39 L66 14 L76 36 L88 12 L99 37 L112 20 L121 43 L127 62 L116 45 L104 50 L100 40 L88 46 L80 38 L70 49 L58 41 L48 51 L40 45 Z"
            fill={hair}
            stroke={outline}
            strokeWidth="1.6"
          />
          <path d="M42 52 Q54 32 78 31 Q62 40 58 57 Q50 50 42 52 Z" fill={hair} stroke="none" />
        </g>
      )
    }
    if (variant === 3) {
      return (
        <g>
          <path
            d="M37 60 Q36 22 80 19 Q124 22 123 60 Q116 67 110 58 Q106 38 80 36 Q54 38 50 58 Q44 67 37 60 Z"
            fill={hair}
            stroke={outline}
            strokeWidth="1.6"
          />
          <path d="M44 52 Q56 34 80 34 Q104 34 116 52 Q104 46 92 50 Q80 43 68 50 Q56 46 44 52 Z" fill={hair} />
        </g>
      )
    }
    return (
      <g>
        <path
          d="M36 61 Q32 21 80 18 Q128 21 124 61 Q118 68 112 58 Q104 40 80 38 Q56 40 48 58 Q42 68 36 61 Z"
          fill={hair}
          stroke={outline}
          strokeWidth="1.6"
        />
        <path d="M41 51 Q50 28 80 29 Q64 37 59 53 Q52 46 41 51 Z" fill={hair} />
        <path d="M82 30 Q108 28 120 48 Q112 38 94 40 Q86 35 82 30 Z" fill={hair} />
      </g>
    )
  }

  return (
    <svg className={className} viewBox="0 0 160 220" role="img" aria-label="玩家角色">
      <defs>
        <linearGradient id={`skin-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffe0c4" />
          <stop offset="100%" stopColor={skin} />
        </linearGradient>
        <linearGradient id={`shirt-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fffdf2" />
          <stop offset="100%" stopColor="#ded8c4" />
        </linearGradient>
      </defs>

      <ellipse cx="80" cy="205" rx="32" ry="7" fill="rgba(0,0,0,0.22)" />

      <rect x="64" y="158" width="13" height="42" rx="6.5" fill={`url(#skin-${id})`} stroke={skinShade} strokeWidth="1.2" />
      <rect x="83" y="158" width="13" height="42" rx="6.5" fill={`url(#skin-${id})`} stroke={skinShade} strokeWidth="1.2" />
      <ellipse cx="70.5" cy="201" rx="9" ry="5" fill={skin} stroke={skinShade} strokeWidth="1" />
      <ellipse cx="89.5" cy="201" rx="9" ry="5" fill={skin} stroke={skinShade} strokeWidth="1" />

      <path
        d="M58 134 Q80 143 102 134 L106 163 Q92 170 80 163 Q68 170 54 163 Z"
        fill={`url(#shirt-${id})`}
        stroke="#9a9482"
        strokeWidth="1.6"
      />
      <path d="M59 139 Q80 147 101 139" fill="none" stroke="#b8b19c" strokeWidth="2" />

      <path
        d="M60 103 Q80 97 100 103 L104 141 Q80 151 56 141 Z"
        fill={`url(#shirt-${id})`}
        stroke="#9a9482"
        strokeWidth="1.6"
      />
      <path d="M66 103 L70 92" stroke="#fbf8ef" strokeWidth="8" strokeLinecap="round" />
      <path d="M94 103 L90 92" stroke="#fbf8ef" strokeWidth="8" strokeLinecap="round" />
      <path d="M69 106 Q80 112 91 106" fill="none" stroke="#d9d2bd" strokeWidth="1.5" />

      <path
        d="M59 112 C48 128 45 146 48 160"
        fill="none"
        stroke={skin}
        strokeWidth="13"
        strokeLinecap="round"
      />
      <path
        d="M101 112 C112 128 115 146 112 160"
        fill="none"
        stroke={skin}
        strokeWidth="13"
        strokeLinecap="round"
      />
      <circle cx="48" cy="161" r="7" fill={skin} stroke={skinShade} strokeWidth="1" />
      <circle cx="112" cy="161" r="7" fill={skin} stroke={skinShade} strokeWidth="1" />

      <rect x="72" y="87" width="16" height="17" rx="7" fill={skin} stroke={skinShade} strokeWidth="1.2" />

      <ellipse cx="37" cy="67" rx="7" ry="10" fill={skin} stroke={skinShade} strokeWidth="1.2" />
      <ellipse cx="123" cy="67" rx="7" ry="10" fill={skin} stroke={skinShade} strokeWidth="1.2" />
      <ellipse cx="80" cy="61" rx="43" ry="44" fill={`url(#skin-${id})`} stroke={skinShade} strokeWidth="1.6" />

      <ellipse cx="64" cy="67" rx="4.6" ry="6.8" fill={eye} />
      <ellipse cx="96" cy="67" rx="4.6" ry="6.8" fill={eye} />
      <circle cx="65.6" cy="64.6" r="1.7" fill="#fff" opacity="0.9" />
      <circle cx="97.6" cy="64.6" r="1.7" fill="#fff" opacity="0.9" />
      {variant === 1 && (
        <>
          <path d="M58 63 L52 60" stroke={eye} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M102 63 L108 60" stroke={eye} strokeWidth="2.2" strokeLinecap="round" />
        </>
      )}

      <path d="M55 55 Q64 51 71 55" fill="none" stroke="#5b3b2a" strokeWidth="2" strokeLinecap="round" />
      <path d="M89 55 Q96 51 105 55" fill="none" stroke="#5b3b2a" strokeWidth="2" strokeLinecap="round" />
      <path d="M75 82 Q80 87 85 82" fill="none" stroke="#a64c3d" strokeWidth="2" strokeLinecap="round" />
      <ellipse cx="52" cy="78" rx="8" ry="4.5" fill="#e98b7c" opacity="0.32" />
      <ellipse cx="108" cy="78" rx="8" ry="4.5" fill="#e98b7c" opacity="0.32" />

      {hairShape()}
    </svg>
  )
}
