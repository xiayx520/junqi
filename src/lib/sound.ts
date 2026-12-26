import type { VolumeSettings } from '../game/types'

let ctx: AudioContext | null = null

const ensureContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    ctx = new Ctor()
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

const tone = (
  context: AudioContext,
  frequency: number,
  duration: number,
  type: OscillatorType,
  gainValue: number,
  startAt = 0,
  endFrequency?: number,
) => {
  const osc = context.createOscillator()
  const gain = context.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(frequency, context.currentTime + startAt)
  if (endFrequency) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(endFrequency, 30),
      context.currentTime + startAt + duration,
    )
  }
  gain.gain.setValueAtTime(0.0001, context.currentTime + startAt)
  gain.gain.exponentialRampToValueAtTime(gainValue, context.currentTime + startAt + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + startAt + duration)
  osc.connect(gain)
  gain.connect(context.destination)
  osc.start(context.currentTime + startAt)
  osc.stop(context.currentTime + startAt + duration + 0.02)
}

const noise = (
  context: AudioContext,
  duration: number,
  gainValue: number,
  filterFrequency = 900,
  startAt = 0,
) => {
  const length = Math.max(1, Math.floor(context.sampleRate * duration))
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2
  }
  const source = context.createBufferSource()
  const gain = context.createGain()
  const filter = context.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(filterFrequency, context.currentTime + startAt)
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(filterFrequency * 0.2, 60),
    context.currentTime + startAt + duration,
  )
  gain.gain.value = gainValue
  source.buffer = buffer
  source.connect(filter)
  filter.connect(gain)
  gain.connect(context.destination)
  source.start(context.currentTime + startAt)
}

export type SoundKind =
  | 'select'
  | 'move'
  | 'capture'
  | 'fail'
  | 'boom'
  | 'showflag'
  | 'dead'
  | 'begin'
  | 'dispatch'
  | 'timer'
  | 'win'
  | 'lose'

// 素材来自本机 QQ 游戏「四国军棋」安装目录 res 文件夹，仅用于个人学习
const SOURCES: Partial<Record<SoundKind, string>> = {
  select: '/sounds/select.wav',
  move: '/sounds/move.wav',
  capture: '/sounds/eat.wav',
  fail: '/sounds/killed.wav',
  boom: '/sounds/bomb.wav',
  showflag: '/sounds/showflag.wav',
  dead: '/sounds/dead.wav',
  begin: '/sounds/begin.wav',
  dispatch: '/sounds/start.wav',
  timer: '/sounds/timer.wav',
}

const VOLUME: Record<SoundKind, number> = {
  select: 0.5,
  move: 0.42,
  capture: 0.72,
  fail: 0.64,
  boom: 0.76,
  showflag: 0.7,
  dead: 0.8,
  begin: 0.65,
  dispatch: 0.58,
  timer: 0.42,
  win: 0.5,
  lose: 0.45,
}

const buffers = new Map<SoundKind, AudioBuffer>()
const loading = new Map<SoundKind, Promise<void>>()
const failed = new Set<SoundKind>()

const loadBuffer = (kind: SoundKind, context: AudioContext) => {
  const url = SOURCES[kind]
  if (!url || buffers.has(kind) || loading.has(kind) || failed.has(kind)) return
  const request = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`音效加载失败：${url}`)
      return response.arrayBuffer()
    })
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => {
      buffers.set(kind, buffer)
    })
    .catch(() => {
      failed.add(kind)
    })
    .finally(() => {
      loading.delete(kind)
    })
  loading.set(kind, request)
}

export type SoundCategory = 'move' | 'battle' | 'countdown' | 'music'

export interface SoundPlaybackSettings {
  sound: boolean
  volumes: VolumeSettings
}

// 音效与分类的映射集中维护，音量滑杆、静音总开关和后续音乐都以这里为准
export const SOUND_CATEGORY: Record<SoundKind, SoundCategory> = {
  select: 'move',
  move: 'move',
  dispatch: 'move',
  begin: 'move',
  capture: 'battle',
  fail: 'battle',
  boom: 'battle',
  showflag: 'battle',
  dead: 'battle',
  win: 'battle',
  lose: 'battle',
  timer: 'countdown',
}

const UNITY_VOLUMES: VolumeSettings = { music: 1, move: 1, battle: 1, countdown: 1 }

const clampVolume = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}

export const resolveSoundCategoryVolume = (
  kind: SoundKind,
  settings: SoundPlaybackSettings,
): number => {
  if (!settings.sound) return 0
  return clampVolume(settings.volumes?.[SOUND_CATEGORY[kind]])
}

export const resolveSoundGain = (
  kind: SoundKind,
  settings: SoundPlaybackSettings,
): number => VOLUME[kind] * resolveSoundCategoryVolume(kind, settings)

export const preloadSounds = () => {
  if (typeof window === 'undefined') return
  const context = ensureContext()
  if (!context) return
  for (const kind of Object.keys(SOURCES) as SoundKind[]) {
    loadBuffer(kind, context)
  }
}

if (typeof window !== 'undefined') {
  // 页面加载完成后预解码音效，首次点击即可直接播放
  if (document.readyState === 'complete') {
    window.setTimeout(preloadSounds, 200)
  } else {
    window.addEventListener('load', () => window.setTimeout(preloadSounds, 200), { once: true })
  }
}

// 浏览器要求音频上下文在用户手势后才能发声，这里在首次交互时自动解锁
if (typeof window !== 'undefined') {
  const unlock = () => {
    const context = ensureContext()
    if (context?.state === 'suspended') void context.resume()
  }
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })
}

const synthesize = (kind: SoundKind, context: AudioContext, volume = 1) => {
  const g = (value: number) => value * volume
  switch (kind) {
    case 'select':
      tone(context, 880, 0.05, 'triangle', g(0.06), 0, 660)
      noise(context, 0.03, g(0.025), 2600)
      break
    case 'move':
      tone(context, 420, 0.08, 'triangle', g(0.07), 0, 280)
      break
    case 'capture':
      tone(context, 300, 0.1, 'square', g(0.06), 0, 120)
      noise(context, 0.12, g(0.08), 1400)
      break
    case 'fail':
      tone(context, 190, 0.14, 'sawtooth', g(0.06), 0, 70)
      noise(context, 0.1, g(0.05), 500)
      break
    case 'boom':
      noise(context, 0.34, g(0.2), 900)
      tone(context, 90, 0.32, 'sawtooth', g(0.1), 0, 40)
      break
    case 'showflag':
      ;[784, 659, 523, 392].forEach((freq, index) =>
        tone(context, freq, 0.2, 'triangle', g(0.08), index * 0.09),
      )
      noise(context, 0.16, g(0.04), 700)
      break
    case 'dead':
      tone(context, 130, 0.5, 'sine', g(0.11), 0, 82)
      tone(context, 196, 0.44, 'triangle', g(0.05), 0.06, 130)
      noise(context, 0.28, g(0.06), 420, 0.02)
      break
    case 'begin':
      ;[392, 523, 659, 784].forEach((freq, index) =>
        tone(context, freq, 0.22, 'triangle', g(0.08), index * 0.1),
      )
      break
    case 'dispatch':
      tone(context, 620, 0.1, 'triangle', g(0.07), 0, 780)
      tone(context, 940, 0.16, 'sine', g(0.05), 0.09)
      break
    case 'timer':
      tone(context, 1046, 0.05, 'square', g(0.035), 0, 1046)
      break
    case 'win':
      ;[392, 523, 659, 784, 1046].forEach((freq, index) =>
        tone(context, freq, 0.24, 'triangle', g(0.09), index * 0.1),
      )
      break
    case 'lose':
      ;[392, 330, 262].forEach((freq, index) =>
        tone(context, freq, 0.25, 'sine', g(0.07), index * 0.12),
      )
      break
  }
}

// 兼容旧调用传入 boolean；新调用统一传入 settings（含 sound 与分类 volumes）
export const playSound = (
  kind: SoundKind,
  settingsOrEnabled: SoundPlaybackSettings | boolean,
) => {
  const settings: SoundPlaybackSettings =
    typeof settingsOrEnabled === 'boolean'
      ? { sound: settingsOrEnabled, volumes: UNITY_VOLUMES }
      : settingsOrEnabled
  const categoryVolume = resolveSoundCategoryVolume(kind, settings)
  if (categoryVolume <= 0) return
  const context = ensureContext()
  if (!context) return
  const buffer = buffers.get(kind)
  if (buffer) {
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    gain.gain.value = resolveSoundGain(kind, settings)
    source.connect(gain)
    gain.connect(context.destination)
    source.start()
    return
  }
  if (SOURCES[kind]) loadBuffer(kind, context)
  synthesize(kind, context, categoryVolume)
}
