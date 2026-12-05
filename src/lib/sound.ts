let ctx: AudioContext | null = null

const ensureContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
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

const noise = (context: AudioContext, duration: number, gainValue: number) => {
  const buffer = context.createBuffer(1, Math.floor(context.sampleRate * duration), context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2
  }
  const source = context.createBufferSource()
  const gain = context.createGain()
  const filter = context.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 900
  gain.gain.value = gainValue
  source.buffer = buffer
  source.connect(filter)
  filter.connect(gain)
  gain.connect(context.destination)
  source.start()
}

export type SoundKind = 'select' | 'move' | 'capture' | 'boom' | 'flag' | 'win' | 'lose'

export const playSound = (kind: SoundKind, enabled: boolean) => {
  if (!enabled) return
  const context = ensureContext()
  if (!context) return
  switch (kind) {
    case 'select':
      tone(context, 660, 0.06, 'triangle', 0.05)
      break
    case 'move':
      tone(context, 420, 0.08, 'triangle', 0.07, 0, 280)
      break
    case 'capture':
      tone(context, 220, 0.12, 'square', 0.06, 0, 90)
      noise(context, 0.12, 0.08)
      break
    case 'boom':
      noise(context, 0.34, 0.2)
      tone(context, 90, 0.32, 'sawtooth', 0.1, 0, 40)
      break
    case 'flag':
      ;[523, 659, 784, 1046].forEach((freq, index) =>
        tone(context, freq, 0.18, 'triangle', 0.08, index * 0.08),
      )
      break
    case 'win':
      ;[392, 523, 659, 784, 1046].forEach((freq, index) =>
        tone(context, freq, 0.24, 'triangle', 0.09, index * 0.1),
      )
      break
    case 'lose':
      ;[392, 330, 262].forEach((freq, index) =>
        tone(context, freq, 0.25, 'sine', 0.07, index * 0.12),
      )
      break
  }
}
