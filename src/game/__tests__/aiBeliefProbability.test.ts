import { describe, expect, it } from 'vitest'
import { buildBelief } from '../aiBelief'
import { createAiGameLayouts } from '../aiLayout'
import { applyMove, createGame } from '../engine'
import { getAllLegalMoves } from '../moves'
import { PIECE_ORDER } from '../pieces'
import { mulberry32 } from '../setup'
import type { MoveRecord, Seat } from '../types'

describe('暗子信念边际概率一致性', () => {
  it('边际概率各棋种列和与剩余期望 counts 一致', () => {
    const issues: string[] = []
    for (let seed = 1; seed <= 2 && issues.length < 5; seed++) {
      const layouts = createAiGameLayouts(mulberry32(seed))
      let game = createGame(layouts)
      const records: MoveRecord[] = []
      const rng = mulberry32(seed ^ 0x555)
      for (let step = 0; step < 66 && game.winner === null && issues.length < 5; step++) {
        const moves = getAllLegalMoves(game, game.turn)
        if (!moves.length) break
        for (const viewer of [0, 1, 2, 3] as Seat[]) {
          if (game.eliminated[viewer]) continue
          const belief = buildBelief(game, viewer, 'dark', [], records, { layoutPrior: 'ai' })
          for (const [owner, sb] of belief.seats) {
            for (const type of PIECE_ORDER) {
              const target = sb.counts[type] ?? 0
              let sum = 0
              for (const nodeId of sb.nodes) {
                sum += sb.probabilities.get(nodeId)?.[type] ?? 0
              }
              if (Math.abs(sum - target) > 0.051) {
                issues.push(
                  `seed=${seed} step=${step} viewer=${viewer} owner=${owner} type=${type} target=${target.toFixed(3)} sum=${sum.toFixed(3)}`,
                )
              }
            }
          }
          if (issues.length >= 5) break
        }
        if (issues.length >= 5) break
        const res = applyMove(game, moves[Math.floor(rng() * moves.length)])
        records.push(res.record)
        game = res.state
      }
    }
    expect(issues).toEqual([])
  }, 60000)
})
