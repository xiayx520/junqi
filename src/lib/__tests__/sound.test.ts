import { describe, expect, it } from 'vitest'
import {
  SOUND_CATEGORY,
  resolveSoundCategoryVolume,
  resolveSoundGain,
  type SoundPlaybackSettings,
} from '../sound'

const settings = (patch: Partial<SoundPlaybackSettings> = {}): SoundPlaybackSettings => ({
  sound: true,
  volumes: { music: 1, move: 1, battle: 1, countdown: 1 },
  ...patch,
})

describe('音效分类与分类音量', () => {
  it('所有音效都归入走子、战斗或倒计时分类', () => {
    expect(SOUND_CATEGORY).toMatchObject({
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
    })
  })

  it('总音效关闭时增益为 0', () => {
    const muted = settings({ sound: false })
    expect(resolveSoundCategoryVolume('capture', muted)).toBe(0)
    expect(resolveSoundGain('capture', muted)).toBe(0)
  })

  it('分类音量只影响对应音效分类', () => {
    const mix = settings({
      volumes: { music: 0.3, move: 0.5, battle: 0.25, countdown: 0 },
    })
    expect(resolveSoundCategoryVolume('move', mix)).toBe(0.5)
    expect(resolveSoundCategoryVolume('boom', mix)).toBe(0.25)
    expect(resolveSoundCategoryVolume('timer', mix)).toBe(0)
    expect(resolveSoundGain('move', settings())).toBeGreaterThan(
      resolveSoundGain('move', mix),
    )
    expect(resolveSoundGain('boom', mix)).toBeGreaterThan(0)
  })

  it('非法分类音量回退为 1，越界音量收敛到 0-1', () => {
    const invalid = {
      sound: true,
      volumes: { music: 1, move: Number.NaN, battle: 2, countdown: -1 },
    }
    expect(resolveSoundCategoryVolume('move', invalid)).toBe(1)
    expect(resolveSoundCategoryVolume('boom', invalid)).toBe(1)
    expect(resolveSoundCategoryVolume('timer', invalid)).toBe(0)
  })
})