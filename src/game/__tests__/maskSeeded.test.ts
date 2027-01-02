import { describe, expect, it } from 'vitest'
import { applyMove, createGame } from '../engine'
import { HIDDEN_PIECE_TYPE, maskGameFor } from '../mask'
import { getAllLegalMoves } from '../moves'
import { createRandomLayouts, mulberry32 } from '../setup'
import type { Seat } from '../types'

const seats: Seat[] = [0, 1, 2, 3]

describe('暗棋随机对局遮蔽性质', () => {
  it('固定种子下隐藏敌方棋种与未公开战报细节', () => {
    let checkedViewerStates = 0

    for (let seed = 1001; seed < 1025; seed += 1) {
      let state = createGame(createRandomLayouts(mulberry32(seed)))
      for (let ply = 0; ply < 48 && state.winner === null; ply += 1) {
        const moves = getAllLegalMoves(state, state.turn)
        if (moves.length === 0) break
        const rng = mulberry32((seed + ply) >>> 0)
        const move = moves[Math.floor(rng() * moves.length)]
        state = applyMove(state, move).state
      }

      for (const viewer of seats) {
        const masked = maskGameFor(state, viewer, 'dark')
        for (const [id, piece] of Object.entries(masked.board)) {
          if (!piece || piece.owner === viewer || (piece.type === 'flag' && state.revealedFlags[piece.owner])) {
            continue
          }
          expect({ seed, viewer, id, type: piece.type }).toEqual({
            seed,
            viewer,
            id,
            type: HIDDEN_PIECE_TYPE,
          })
        }

        if (masked.record && masked.record.seat !== viewer) {
          expect({ seed, viewer, pieceType: masked.record.pieceType }).toEqual({
            seed,
            viewer,
            pieceType: HIDDEN_PIECE_TYPE,
          })
          const flagIsPublic =
            masked.record.capturedType === 'flag' &&
            masked.record.capturedOwner !== null &&
            state.revealedFlags[masked.record.capturedOwner]
          if (!flagIsPublic) {
            expect({ seed, viewer, capturedType: masked.record.capturedType }).toEqual({
              seed,
              viewer,
              capturedType: null,
            })
          }
        }
        checkedViewerStates += 1
      }
    }

    expect(checkedViewerStates).toBe(96)
  })
})
