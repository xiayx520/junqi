import { memo, useId } from 'react'

interface AvatarProps {
  variant: number
  className?: string
  // 批次 4 角色情绪系统启用动态立绘；当前先保留开关透传
  animate?: boolean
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
      <path
        d="M21 220 L22 185 C23 168 31 155 45 147 L65 137 L80 145 L95 137 L115 147 C129 155 137 168 138 185 L139 220 Z"
        fill={`url(#uniform-${id})`}
        stroke={p.uniformDark}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M23 220 L24 185 C25 170 32 158 44 151 L51 147 L45 220 Z" fill={p.uniformDark} opacity="0.32" />
      <path d="M137 220 L136 185 C135 170 128 158 116 151 L109 147 L115 220 Z" fill={p.uniformDark} opacity="0.32" />
      <path d="M50 168 C56 182 58 200 57 220" fill="none" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.4" />
      <path d="M110 168 C104 182 102 200 103 220" fill="none" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.4" />
    </g>
  )
}

function Neck({ id, palette }: { id: string; palette: Palette }) {
  const p = palette
  return (
    <g>
      <path
        d="M68 97 L92 97 L94 121 C89 130 71 130 66 121 Z"
        fill={`url(#skin-${id})`}
        stroke={p.skinShade}
        strokeWidth="1.2"
      />
      <path d="M67 103 C73 112 87 112 93 103 L93 111 C87 119 73 119 67 111 Z" fill={p.skinShade} opacity="0.32" />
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
      <path d="M3 4 L27 6" stroke="#f8e7b0" strokeWidth="1" opacity="0.7" />
      {Array.from({ length: stars }, (_, index) => (
        <path
          key={index}
          d="M12 6.2 L13.1 8.5 L15.6 8.8 L13.8 10.5 L14.3 13 L12 11.8 L9.7 13 L10.2 10.5 L8.4 8.8 L10.9 8.5 Z"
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
        <path
          d="M67 140 L80 160 L93 140 L88 168 L72 168 Z"
          fill="#ece2c8"
          stroke="#b3a582"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path
          d="M64 142 L80 161 L72 184 L56 152 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M96 142 L80 161 L88 184 L104 152 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M65 128 L78 133 L80 142 L64 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
        <path d="M95 128 L82 133 L80 142 L96 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
        <path d="M80 160 L84 220" stroke={p.uniformDark} strokeWidth="1.2" opacity="0.6" />
        <circle cx="72" cy="174" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="72" cy="189" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="88" cy="174" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="88" cy="189" r="2.6" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <rect x="58" y="160" width="14" height="4.4" rx="1" fill="#7e3a34" />
        <rect x="59.6" y="160.8" width="3.2" height="2.8" fill="#e0b95f" />
        <rect x="63.8" y="160.8" width="3.2" height="2.8" fill="#5c7da5" />
        <rect x="68" y="160.8" width="2.6" height="2.8" fill="#e0b95f" />
      </g>
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path d="M67 140 L80 152 L93 140 L90 154 L80 160 L70 154 Z" fill="#f5f1df" stroke="#c3bda9" strokeWidth="1" />
        <path d="M78 150 L82 150 L86 176 L80 184 L74 176 Z" fill="#2b3f56" stroke="#1c2c3e" strokeWidth="0.8" />
        <path d="M79 152 L81 152 L82 171 L80 174 L78 171 Z" fill="#4f6c8c" opacity="0.65" />
        <path
          d="M64 143 L80 158 L73 182 L55 154 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M96 143 L80 158 L87 182 L105 154 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path d="M64 143 L80 158" stroke={p.trim} strokeWidth="1.2" opacity="0.8" />
        <path d="M96 143 L80 158" stroke={p.trim} strokeWidth="1.2" opacity="0.8" />
        <path d="M66 128 L79 134 L80 142 L64 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
        <path d="M94 128 L81 134 L80 142 L96 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
        <circle cx="71" cy="170" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="71" cy="185" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="89" cy="170" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
        <circle cx="89" cy="185" r="2.7" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.7" />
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
        <path d="M66 136 L80 148 L94 136 L92 152 L80 158 L68 152 Z" fill="#2f241a" stroke="#18110a" strokeWidth="1" />
        <path
          d="M63 143 L80 156 L74 180 L54 153 Z"
          fill={p.uniform}
          stroke={p.uniformDark}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M97 143 L80 156 L86 180 L106 153 Z"
          fill={p.uniformLight}
          stroke={p.uniformDark}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M64 128 L78 135 L80 143 L62 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
        <path d="M96 128 L82 135 L80 143 L98 138 Z" fill={p.uniformLight} stroke={p.uniformDark} strokeWidth="1.1" />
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
      <path
        d="M65 140 L80 154 L95 140 L92 156 L80 164 L68 156 Z"
        fill={p.uniformLight}
        stroke={p.uniformDark}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M63 144 L80 160 L76 220 L62 220 L56 158 Z"
        fill={p.uniform}
        stroke={p.uniformDark}
        strokeWidth="1.2"
      />
      <path
        d="M97 144 L80 160 L84 220 L98 220 L104 158 Z"
        fill={p.uniform}
        stroke={p.uniformDark}
        strokeWidth="1.2"
      />
      <path d="M80 160 L80 220" stroke="#241733" strokeWidth="2.2" />
      <path d="M80 164 L80 214" stroke="#9a83bb" strokeWidth="0.9" strokeDasharray="2 2" opacity="0.8" />
      <path d="M66 178 L94 178" stroke="#3a2a4c" strokeWidth="3" />
      <rect x="74" y="174" width="12" height="8" rx="1.5" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.8" />
      <rect x="77.5" y="176" width="5" height="4" rx="0.8" fill="#4b3b60" />
      <path
        d="M124 69 C122 92 116 120 106 146"
        fill="none"
        stroke="#2a2033"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.9"
      />
      <path d="M108 152 L119 150 L120 160 L109 162 Z" fill="#8a72a8" stroke="#4a3964" strokeWidth="0.8" />
      <path d="M112 154 L112 158 L116 156 L112 154 Z" fill="#f0d98e" />
    </g>
  )
}

function Face({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  const facePath =
    variant === 1
      ? 'M43 47 C43 22 61 14 80 14 C99 14 117 22 117 47 C117 72 112 91 99 101 C92 107 85 110 80 110 C75 110 68 107 61 101 C48 91 43 72 43 47 Z'
      : variant === 2
        ? 'M40 47 C40 19 58 12 80 12 C102 12 120 19 120 47 C120 73 115 94 102 104 C94 110 87 112 80 112 C73 112 66 110 58 104 C45 94 40 73 40 47 Z'
        : 'M41 47 C41 20 59 13 80 13 C101 13 119 20 119 47 C119 72 113 92 100 102 C92 108 86 111 80 111 C74 111 68 108 60 102 C47 92 41 72 41 47 Z'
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
      {/* 眉与眼 */}
      {variant === 0 && (
        <>
          <path d="M52 55 C58 49 66 49 71 53" fill="none" stroke={p.hairDark} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M89 53 C94 49 102 49 108 55" fill="none" stroke={p.hairDark} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {variant === 1 && (
        <>
          <path d="M53 54 C59 47 66 47 71 52" fill="none" stroke={p.hairDark} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M89 52 C94 47 101 47 107 54" fill="none" stroke={p.hairDark} strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {variant === 2 && (
        <>
          <path d="M50 55 C58 48 67 48 72 53" fill="none" stroke={p.hairDark} strokeWidth="3" strokeLinecap="round" />
          <path d="M88 53 C93 48 102 48 110 55" fill="none" stroke={p.hairDark} strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {variant === 3 && (
        <>
          <path d="M53 55 C59 49 66 49 71 53" fill="none" stroke={p.hairDark} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M89 51 C95 46 102 47 107 53" fill="none" stroke={p.hairDark} strokeWidth="2.1" strokeLinecap="round" />
        </>
      )}
      {[61, 99].map((cx) => (
        <g key={cx} transform={`translate(${cx} 66)`}>
          <path
            d="M-8.6 0 Q0 -7 8.6 0 Q0 6 -8.6 0 Z"
            fill="#fffdf7"
            stroke="#9b6b50"
            strokeWidth="0.8"
            strokeLinejoin="round"
          />
          <ellipse cx="0" cy="0.2" rx="3.5" ry="3.9" fill={p.eye} />
          <ellipse cx="0" cy="0.6" rx="1.6" ry="2.3" fill="#241811" />
          <circle cx="1.2" cy="-1.5" r="1.05" fill="#ffffff" opacity="0.95" />
          <circle cx="-1.2" cy="1.4" r="0.55" fill="#ffffff" opacity="0.55" />
          <path d="M-8.6 0 Q0 -7 8.6 0" fill="none" stroke={p.hairDark} strokeWidth="1.3" strokeLinecap="round" />
          {variant === 1 && (
            <path d="M-9.2 -1.4 L-7.6 -3.6" stroke={p.hairDark} strokeWidth="1" strokeLinecap="round" />
          )}
        </g>
      ))}
      {/* 嘴 */}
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
      <path
        d="M44 44 C33 66 32 100 40 126 C43 137 51 139 56 132 C48 110 49 84 55 66 Z"
        fill={p.hairDark}
      />
      <path
        d="M116 44 C129 64 133 98 128 122 C125 133 117 136 112 129 C120 108 120 84 113 64 Z"
        fill={p.hair}
      />
      <path
        d="M102 30 C126 24 143 40 145 62 C147 82 140 101 130 113 C135 92 132 70 120 56 C114 48 108 38 102 30 Z"
        fill={`url(#hair-${id})`}
        stroke={p.hairDark}
        strokeWidth="1"
      />
      <ellipse cx="126" cy="43" rx="5.2" ry="3.4" fill="#b9584e" transform="rotate(-28 126 43)" />
      <circle cx="126" cy="43" r="1.4" fill="#e8b46a" />
    </g>
  )
}

function HairFront({ id, palette, variant }: { id: string; palette: Palette; variant: number }) {
  const p = palette
  if (variant === 0) {
    return (
      <g>
        <path
          d="M39 55 C36 30 47 16 68 12 C90 8 110 16 118 34 C122 43 121 53 118 59 C116 40 107 31 94 28 C78 24 61 28 51 39 C45 45 43 52 44 59 C42 60 39 58 39 55 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
        />
        <path d="M48 38 C61 23 82 20 96 27 C81 27 69 34 61 45 C55 43 51 41 48 38 Z" fill={p.hairLight} opacity="0.55" />
        <path d="M109 27 C117 35 119 46 118 57 C115 44 111 34 105 29 Z" fill={p.hairDark} opacity="0.4" />
        <path d="M43 46 C40 58 42 69 46 76 C49 79 50 72 48 64 C47 57 48 50 49 45 Z" fill={p.hair} />
        <path d="M117 46 C120 58 118 68 114 74 C111 77 110 70 112 62 C113 55 112 49 111 45 Z" fill={p.hair} />
      </g>
    )
  }
  if (variant === 1) {
    return (
      <g>
        <path
          d="M42 54 C39 30 52 16 76 13 C101 11 118 24 119 45 C120 52 118 58 115 61 C112 39 100 30 82 29 C64 29 52 38 47 58 C45 61 43 58 42 54 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.1"
        />
        <path d="M45 47 C51 29 68 21 88 24 C71 30 60 39 55 53 C51 52 48 50 45 47 Z" fill={p.hairLight} opacity="0.48" />
        <path d="M106 25 C116 33 120 44 118 57 C115 44 110 34 103 29 Z" fill={p.hairLight} opacity="0.3" />
        <path d="M44 52 C42 72 44 96 50 113 C52 121 59 121 60 113 C55 94 55 72 58 57 Z" fill={p.hair} />
        <path d="M115 52 C120 76 119 101 112 119 C109 127 102 125 104 116 C111 98 112 76 110 59 Z" fill={p.hairDark} />
        <path d="M45 52 C43 64 44 78 47 90" fill="none" stroke={p.hairLight} strokeWidth="1.4" opacity="0.45" />
        <circle cx="40" cy="71" r="2.1" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.5" />
        <circle cx="119" cy="71" r="2.1" fill={`url(#metal-${id})`} stroke="#8a6a24" strokeWidth="0.5" />
      </g>
    )
  }
  if (variant === 2) {
    return (
      <g>
        <path
          d="M37 55 C34 26 48 12 73 9 C97 6 117 17 122 38 C125 48 123 57 118 61 C114 38 100 27 80 26 C58 25 46 36 44 59 C41 61 38 59 37 55 Z"
          fill={`url(#hair-${id})`}
          stroke={p.hairDark}
          strokeWidth="1.2"
        />
        <path d="M42 42 C53 22 74 14 96 19 C79 24 64 32 56 45 C50 43 46 42 42 42 Z" fill="#d6cec0" opacity="0.62" />
        <path d="M96 17 C110 21 118 30 121 45 C114 34 106 27 96 22 Z" fill="#d6cec0" opacity="0.42" />
        <path d="M41 49 C38 61 40 72 45 81 C48 84 49 76 47 68 C46 61 46 55 47 49 Z" fill={p.hair} />
        <path d="M119 49 C122 61 120 72 115 80 C112 83 111 75 113 67 C114 60 114 54 113 49 Z" fill={p.hair} />
        <path d="M45 56 C46 66 48 74 51 80" fill="none" stroke="#c9c0b2" strokeWidth="1.1" opacity="0.55" />
      </g>
    )
  }
  return (
    <g>
      <path
        d="M43 47 C42 29 52 19 71 14 C90 9 109 18 117 34 L114 48 C101 38 84 36 64 42 C55 45 48 50 44 56 Z"
        fill={`url(#hair-${id})`}
        stroke={p.hairDark}
        strokeWidth="1.1"
      />
      <path
        d="M44 44 L49 27 L56 39 L63 22 L71 37 L80 20 L87 37 L96 23 L101 39 L110 28 L113 45 C97 38 78 37 60 44 Z"
        fill={p.hair}
        stroke={p.hairDark}
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <path d="M47 46 C41 56 41 67 45 76 C48 79 49 71 48 63 C47 57 48 51 51 47 Z" fill={p.hairDark} />
      <path d="M114 45 C119 55 119 66 115 74 C112 77 111 69 112 61 C113 55 113 49 112 46 Z" fill={p.hairDark} />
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

function AvatarBase({ variant, className }: AvatarProps) {
  const id = useId().replace(/[:]/g, '')
  const index = ((variant % PALETTES.length) + PALETTES.length) % PALETTES.length
  const p = PALETTES[index]

  return (
    <svg className={className} viewBox="0 0 160 220" role="img" aria-label="玩家角色立绘">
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

      <ellipse cx="80" cy="207" rx="34" ry="7" fill="rgba(0,0,0,0.22)" />
      <HairBack id={id} palette={p} variant={index} />
      <TorsoBase id={id} palette={p} />

      {index === 0 && (
        <>
          <Epaulette x={30} y={145} flip={false} palette={p} id={id} stars={1} />
          <Epaulette x={130} y={145} flip palette={p} id={id} stars={1} />
        </>
      )}
      {index === 1 && (
        <>
          <Epaulette x={29} y={145} flip={false} palette={p} id={id} stars={2} />
          <Epaulette x={131} y={145} flip palette={p} id={id} stars={2} />
        </>
      )}
      {index === 2 && (
        <>
          <path d="M28 146 L58 145 C63 146 65 151 62 156 L29 158 C24 156 23 150 28 146 Z" fill="#7a6a55" stroke="#4a3d2c" strokeWidth="1" />
          <path d="M132 146 L102 145 C97 146 95 151 98 156 L131 158 C136 156 137 150 132 146 Z" fill="#7a6a55" stroke="#4a3d2c" strokeWidth="1" />
          <circle cx="37" cy="151" r="1.4" fill="#3e3324" />
          <circle cx="49" cy="151" r="1.4" fill="#3e3324" />
          <circle cx="123" cy="151" r="1.4" fill="#3e3324" />
          <circle cx="111" cy="151" r="1.4" fill="#3e3324" />
        </>
      )}
      {index === 3 && (
        <>
          <path d="M30 148 L58 147 C62 149 63 154 60 158 L31 159 C27 156 26 151 30 148 Z" fill="#3a2a4c" stroke="#241733" strokeWidth="0.9" />
          <path d="M130 148 L102 147 C98 149 97 154 100 158 L129 159 C133 156 134 151 130 148 Z" fill="#3a2a4c" stroke="#241733" strokeWidth="0.9" />
        </>
      )}

      <Neck id={id} palette={p} />
      <Collar id={id} palette={p} variant={index} />

      <ellipse cx={index === 1 ? 41 : 40} cy="64" rx="7" ry="10.4" fill={`url(#skin-${id})`} stroke={p.skinShade} strokeWidth="1.2" />
      <ellipse cx={index === 1 ? 119 : 120} cy="64" rx="7" ry="10.4" fill={`url(#skin-${id})`} stroke={p.skinShade} strokeWidth="1.2" />
      <path d="M37.5 59 C41 62 41 67 38 70" fill="none" stroke={p.skinShade} strokeWidth="1" opacity="0.75" />
      <path d="M122.5 59 C119 62 119 67 122 70" fill="none" stroke={p.skinShade} strokeWidth="1" opacity="0.75" />

      <Face id={id} palette={p} variant={index} />
      <HairFront id={id} palette={p} variant={index} />
      <Accessories id={id} palette={p} variant={index} />
    </svg>
  )
}

export const Avatar = memo(AvatarBase)
