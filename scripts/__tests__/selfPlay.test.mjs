import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { positiveIntegerArg, validateOnlyCandidates } from '../selfPlay.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const script = resolve(root, 'scripts/selfPlay.mjs')

const runCli = (args) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30000,
  })

const candidates = [{ id: 'baseline', tuning: {} }, { id: 'opening-strong', tuning: {} }]

describe('selfPlay.mjs 参数校验', () => {
  it('positiveIntegerArg 只接受正整数字符串', () => {
    expect(positiveIntegerArg(new Map([['games', '1']]), 'games', 10)).toBe(1)
    expect(positiveIntegerArg(new Map(), 'games', 10)).toBe(10)
    for (const raw of ['0', '-1', '1.5', 'abc', '', '1e2', 'NaN']) {
      expect(() => positiveIntegerArg(new Map([['games', raw]]), 'games', 10)).toThrow(
        /--games 必须为正整数/,
      )
    }
  })

  it('validateOnlyCandidates 拒绝未知 ID 与空值', () => {
    expect(validateOnlyCandidates(undefined, candidates)).toBeNull()
    expect([...validateOnlyCandidates('baseline, opening-strong', candidates)]).toEqual([
      'baseline',
      'opening-strong',
    ])
    expect(() => validateOnlyCandidates('does-not-exist', candidates)).toThrow(/未知 --only 候选 ID/)
    expect(() => validateOnlyCandidates('baseline,unknown', candidates)).toThrow(/未知 --only 候选 ID/)
    expect(() => validateOnlyCandidates('', candidates)).toThrow(/--only/)
    expect(() => validateOnlyCandidates('true', candidates)).toThrow(/--only/)
    expect(() => validateOnlyCandidates('baseline,,opening-strong', candidates)).toThrow(/空候选 ID/)
  })

  it('未知 --only 候选 ID 报错并非零退出，不静默只跑 baseline', () => {
    const result = runCli([
      '--only=does-not-exist',
      '--games=1',
      '--maxMoves=3',
      '--difficulty=random',
    ])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('未知 --only 候选 ID')
    expect(result.stderr).toContain('does-not-exist')
  })

  it.each(['0', '-1', '1.5', 'abc', ''])('--games=%s 报错并非零退出', (raw) => {
    const result = runCli([
      `--games=${raw}`,
      '--only=baseline',
      '--maxMoves=3',
      '--difficulty=random',
    ])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--games 必须为正整数')
  })

  it('--jobs=0 报错并非零退出', () => {
    const result = runCli([
      '--jobs=0',
      '--only=baseline',
      '--games=1',
      '--maxMoves=3',
      '--difficulty=random',
    ])
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--jobs 必须为正整数')
  })

  it('合法参数仍正常运行，日志与真实局数一致', () => {
    const result = runCli([
      '--only=baseline',
      '--games=1',
      '--maxMoves=3',
      '--difficulty=random',
    ])
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('每候选 1 局，共 1 局')
    expect(result.stderr).toContain('baseline 1/1 局完成')
    const json = JSON.parse(result.stdout)
    expect(json.gamesPerCandidate).toBe(1)
    expect(json.results.map((item) => item.id)).toEqual(['baseline'])
  })
})
