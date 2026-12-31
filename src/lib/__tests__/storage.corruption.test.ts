import { beforeEach, describe, expect, it } from 'vitest'
import {
  loadProfiles,
  loadSettings,
  normalizeProfiles,
  normalizeSettings,
  resetProfiles,
  saveProfiles,
  saveSettings,
} from '../storage'

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
  })
})

describe('normalizeProfiles 损坏数据兜底', () => {
  it('非数组 / null 节点回退默认档案', () => {
    const profiles = normalizeProfiles('not-an-array')
    expect(profiles).toHaveLength(4)
    expect(profiles.map((p) => p.name)).toEqual(['青衫客', '沙鸥', '北辰', '听雨'])
  })

  it('逐项校验：name 强制字符串截断，数值字段取非负整数，avatar 越界回退', () => {
    const profiles = normalizeProfiles([
      { seat: 0, name: { x: 1 }, score: '999', games: -3, wins: NaN, avatar: 9 },
      { seat: 1, name: null, score: 10, games: 2, wins: 1, avatar: 2 },
      null,
      { seat: 3, name: '  青衫客 ', score: 5, games: 4, wins: 2, avatar: 1 },
    ])
    expect(profiles[0].name).toBe('青衫客')
    expect(profiles[0].score).toBe(0)
    expect(profiles[0].games).toBe(0)
    expect(profiles[0].wins).toBe(0)
    expect(profiles[0].avatar).toBe(0)
    expect(profiles[1].name).toBe('沙鸥')
    expect(profiles[1].avatar).toBe(2)
    expect(profiles[3].name).toBe('青衫客')
  })

  it('loadProfiles 从损坏 JSON 回退默认，不抛异常', () => {
    localStorage.setItem('junqi.profiles.v1', '{{{ broken')
    expect(loadProfiles()).toHaveLength(4)
  })
})

describe('resetProfiles 保留昵称与头像', () => {
  it('只清零 score/games/wins，不清空自定义 name/avatar', () => {
    saveProfiles([
      { seat: 0, name: '自定义甲', score: 120, games: 10, wins: 4, avatar: 3 },
      { seat: 1, name: '沙阵风', score: 10, games: 2, wins: 1, avatar: 0 },
      { seat: 2, name: '北听', score: 30, games: 5, wins: 2, avatar: 1 },
      { seat: 3, name: '青衫客', score: 5, games: 4, wins: 2, avatar: 2 },
    ])
    const fresh = resetProfiles()
    expect(fresh[0].name).toBe('自定义甲')
    expect(fresh[0].avatar).toBe(3)
    expect(fresh[0].score).toBe(0)
    expect(fresh[0].games).toBe(0)
    expect(fresh[0].wins).toBe(0)
    expect(loadProfiles()[0].name).toBe('自定义甲')
  })
})

describe('写入返回成功标志', () => {
  it('正常写入返回 true', () => {
    expect(saveProfiles(loadProfiles())).toBe(true)
    expect(saveSettings(normalizeSettings({}))).toBe(true)
  })

  it('存储配额抛错时返回 false', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('QuotaExceeded', 'QuotaExceededError')
        },
        removeItem: () => {},
      },
      configurable: true,
    })
    expect(saveProfiles(loadProfiles())).toBe(false)
    expect(saveSettings(normalizeSettings({}))).toBe(false)
  })
})

describe('aiTimeBudgetMs 区间 clamp', () => {
  it('超出 [50, 60000] 的预算被收敛', () => {
    expect(normalizeSettings({ aiTimeBudgetMs: 1e9 }).aiTimeBudgetMs).toBe(60_000)
    expect(normalizeSettings({ aiTimeBudgetMs: 1 }).aiTimeBudgetMs).toBe(50)
    expect(loadSettings().aiTimeBudgetMs).toBeGreaterThanOrEqual(50)
  })
})
