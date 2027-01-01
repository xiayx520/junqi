import { describe, expect, it } from 'vitest'
import {
  campNodeIds,
  centerNodeIds,
  homeNodeId,
  hqNodeIds,
  nodesById,
  railEdges,
  railIncidence,
  railNodeIds,
  railTransition,
  roadAdjacency,
  seatNodeIds,
} from '../board'
import {
  advanceTurnFrom,
  applyMove,
  createGame,
  eliminateSeat,
  resolveCombat,
} from '../engine'
import { computeScores } from '../levels'
import { maskGameFor } from '../mask'
import { findMovePath, getAllLegalMoves, getLegalMoves, hasAnyLegalMove } from '../moves'
import { createRandomLayouts, fromRelativeLayout, validateLayout } from '../setup'
import type { GameState, Layout, Piece, PieceType, Seat } from '../types'
import { canSeePiece } from '../view.ts'

let idCounter = 0
const piece = (type: PieceType, owner: Seat): Piece => ({ id: `t${idCounter++}`, type, owner })

const emptyState = (): GameState => {
  const empty = { 0: {}, 1: {}, 2: {}, 3: {} } as Record<Seat, Layout>
  return createGame(empty)
}

const put = (state: GameState, nodeId: string, type: PieceType, owner: Seat) => {
  state.board[nodeId] = piece(type, owner)
}

const edgeBetween = (a: string, b: string) => {
  const edge = railEdges.find(
    (item) => (item.a === a && item.b === b) || (item.a === b && item.b === a),
  )
  if (!edge) throw new Error(`no rail edge ${a}-${b}`)
  return edge
}

const edgeAt = (nodeId: string, other: string) => {
  const inc = railIncidence[nodeId].find((item) => item.to === other)
  if (!inc) throw new Error(`no incidence ${nodeId}-${other}`)
  return inc.edgeId
}

describe('棋盘几何', () => {
  it('共有 129 个落点，每家 30 个，中央九宫 9 个', () => {
    expect(Object.keys(nodesById)).toHaveLength(129)
    expect(seatNodeIds[0]).toHaveLength(30)
    expect(seatNodeIds[1]).toHaveLength(30)
    expect(seatNodeIds[2]).toHaveLength(30)
    expect(seatNodeIds[3]).toHaveLength(30)
    expect(centerNodeIds).toHaveLength(9)
  })

  it('每家 5 个行营、2 个大本营', () => {
    expect(campNodeIds).toHaveLength(20)
    expect(hqNodeIds).toHaveLength(8)
  })

  it('行营与周围八个点相通', () => {
    for (const id of campNodeIds) {
      expect(roadAdjacency[id]).toHaveLength(8)
    }
  })

  it('铁路网络包含 92 条边且含四条弧形连接', () => {
    expect(railEdges).toHaveLength(92)
    expect(railEdges.filter((edge) => edge.arc)).toHaveLength(4)
    expect(railNodeIds.size).toBeGreaterThan(0)
  })

  it('倒数第二排是铁路，最后一排是公路', () => {
    expect(railIncidence['h2-0-0']).toHaveLength(0)
    expect(railIncidence['h2-0-4']).toHaveLength(0)
    expect(railIncidence['h2-1-0'].some((item) => item.to === 'h2-1-1')).toBe(true)
    expect(railIncidence['h2-1-0'].some((item) => item.to === 'h2-2-0')).toBe(true)
    expect(railIncidence['h2-1-2'].some((item) => item.to === 'h2-1-1')).toBe(true)
    expect(railIncidence['h2-1-0'].some((item) => item.to === 'h2-0-0')).toBe(false)
    expect(roadAdjacency['h2-0-0']).toContain('h2-0-1')
    expect(roadAdjacency['h2-0-0']).toContain('h2-1-0')
  })

  it('倒数第二排与边线是直角路口', () => {
    const row = edgeAt('h2-1-0', 'h2-1-1')
    const side = edgeAt('h2-1-0', 'h2-2-0')
    const transition = railTransition('h2-1-0', row, side)
    expect(transition.allowed).toBe(false)
  })

  it('中央九宫只允许直行，不允许直角转弯', () => {
    const up = edgeAt('k0-0', 'h2-5-4')
    const down = edgeAt('k0-0', 'k1-0')
    const right = edgeAt('k0-0', 'k0-1')
    expect(railTransition('k0-0', up, down)).toEqual({ allowed: true, straight: true })
    expect(railTransition('k0-0', up, right).allowed).toBe(false)
    expect(railTransition('k0-0', down, right).allowed).toBe(false)
  })

  it('前沿与外角是直角路口，弧形线只与边线相接', () => {
    const left = edgeAt('h2-5-2', 'h2-5-1')
    const right = edgeAt('h2-5-2', 'h2-5-3')
    const center = edgeAt('h2-5-2', 'k0-1')
    expect(railTransition('h2-5-2', left, right)).toEqual({ allowed: true, straight: true })
    expect(railTransition('h2-5-2', left, center).allowed).toBe(false)

    const front = edgeAt('h2-5-0', 'h2-5-1')
    const side = edgeAt('h2-5-0', 'h2-4-0')
    const connector = edgeAt('h2-5-0', 'k0-2')
    const arc = edgeAt('h2-5-0', 'h1-5-4')
    expect(railTransition('h2-5-0', front, side).allowed).toBe(false)
    expect(railTransition('h2-5-0', front, arc).allowed).toBe(false)
    expect(railTransition('h2-5-0', connector, arc).allowed).toBe(false)
    expect(railTransition('h2-5-0', side, connector)).toEqual({ allowed: true, straight: true })
    expect(railTransition('h2-5-0', side, arc)).toEqual({ allowed: true, straight: false })
  })

  it('四条弧线正确连接相邻两家的外角', () => {
    expect(edgeBetween('h2-5-0', 'h1-5-4').arc).toBe(true)
    expect(edgeBetween('h2-5-4', 'h3-5-0').arc).toBe(true)
    expect(edgeBetween('h0-5-4', 'h1-5-0').arc).toBe(true)
    expect(edgeBetween('h0-5-0', 'h3-5-4').arc).toBe(true)
  })
})

describe('布阵', () => {
  it('100 组随机布阵均满足规则', () => {
    for (let i = 0; i < 25; i += 1) {
      const layouts = createRandomLayouts()
      for (const seat of [0, 1, 2, 3] as const) {
        expect(validateLayout(seat, layouts[seat])).toEqual([])
      }
    }
  })

  it('能识别军旗、地雷、炸弹的位置错误', () => {
    const layouts = createRandomLayouts()
    const base = layouts[0]
    const find = (type: string) => Object.keys(base).find((id) => base[id] === type) as string

    const flagLayout = { ...base }
    const flagNode = find('flag')
    const normalNode = Object.keys(base).find(
      (id) => nodesById[id].kind === 'normal',
    ) as string
    const normalPiece = flagLayout[normalNode]
    flagLayout[normalNode] = 'flag'
    flagLayout[flagNode] = normalPiece
    expect(validateLayout(0, flagLayout).map((error) => error.code)).toContain('flag-hq')

    const mineLayout = { ...base }
    const mineNode = find('mine')
    const middleNode = Object.keys(base).find((id) => {
      const node = nodesById[id]
      return node.r === 3 && node.c === 0
    }) as string
    const middlePiece = mineLayout[middleNode]
    mineLayout[middleNode] = 'mine'
    mineLayout[mineNode] = middlePiece
    expect(validateLayout(0, mineLayout).map((error) => error.code)).toContain('mine-row')

    const bombLayout = { ...base }
    const bombNode = find('bomb')
    const frontNode = Object.keys(base).find((id) => nodesById[id].r === 5) as string
    const frontPiece = bombLayout[frontNode]
    bombLayout[frontNode] = 'bomb'
    bombLayout[bombNode] = frontPiece
    expect(validateLayout(0, bombLayout).map((error) => error.code)).toContain('bomb-row')
  })

  it('含未知落点 id 的布局归入 coverage 错误返回而不抛异常', () => {
    const layouts = createRandomLayouts()
    const layout: Layout = { ...layouts[0], 'not-a-node': 'flag' }
    let errors: ReturnType<typeof validateLayout> = []
    expect(() => {
      errors = validateLayout(0, layout)
    }).not.toThrow()
    const coverage = errors.find((error) => error.code === 'coverage')
    expect(coverage?.nodeIds).toContain('not-a-node')
  })

  it('相对坐标键严格校验，非法键不会产生非法节点 id', () => {
    const layout = fromRelativeLayout(0, {
      '1.5-2': 'flag',
      '0-0': 'commander',
      '1-2-extra': 'mine',
      '1-5': 'bomb',
    })
    expect(layout).toEqual({ [homeNodeId(0, 0, 0)]: 'commander' })
    expect(Object.keys(layout).some((id) => !nodesById[id])).toBe(false)
  })
})

describe('走子', () => {
  it('倒数第二排可沿铁路直行，但不能在排尾转向边线；最后一排只能公路单步', () => {
    const railState = emptyState()
    put(railState, 'h2-1-1', 'companyCommander', 0)
    const railMoves = getLegalMoves(railState, 'h2-1-1').map((move) => move.to)
    expect(railMoves).toContain('h2-1-0')
    expect(railMoves).toContain('h2-1-4')
    expect(railMoves).not.toContain('h2-2-0')
    expect(railMoves).not.toContain('h2-2-4')

    const roadState = emptyState()
    put(roadState, 'h2-0-0', 'companyCommander', 0)
    const roadMoves = getLegalMoves(roadState, 'h2-0-0').map((move) => move.to)
    expect(roadMoves).toContain('h2-0-1')
    expect(roadMoves).toContain('h2-1-0')
    expect(roadMoves).not.toContain('h2-0-2')
  })

  it('普通棋子沿铁路只能直行或经过弧形线，不能直角转弯', () => {
    const state = emptyState()
    put(state, 'h2-5-0', 'companyCommander', 0)
    const moves = getLegalMoves(state, 'h2-5-0').map((move) => move.to)

    expect(moves).toContain('h2-5-4')
    expect(moves).toContain('h2-1-0')
    expect(moves).not.toContain('h2-0-0')
    expect(moves).not.toContain('h2-1-1')
    expect(moves).toContain('k0-2')
    expect(moves).toContain('k2-2')
    expect(moves).not.toContain('k0-1')
  })

  it('普通棋子可以经过弧形线转到邻家边线，但不能从弧线转向前沿或九宫', () => {
    const state = emptyState()
    put(state, 'h0-1-0', 'companyCommander', 0)
    const moves = getLegalMoves(state, 'h0-1-0').map((move) => move.to)
    expect(moves).toContain('h3-5-4')
    expect(moves).toContain('h3-1-4')
    expect(moves).not.toContain('h3-5-0')
    expect(moves).not.toContain('h3-1-0')
  })

  it('外角棋子不能沿直角转入邻家前沿', () => {
    const state = emptyState()
    put(state, 'h0-5-4', 'companyCommander', 0)
    const moves = getLegalMoves(state, 'h0-5-4').map((move) => move.to)
    expect(moves).toContain('h1-5-0')
    expect(moves).not.toContain('h1-5-1')
    expect(moves).not.toContain('h1-5-4')
  })

  it('工兵可以在九宫拐弯', () => {
    const state = emptyState()
    put(state, 'h2-5-0', 'engineer', 0)
    const moves = getLegalMoves(state, 'h2-5-0').map((move) => move.to)
    expect(moves).toContain('k0-0')
    expect(moves).toContain('h1-5-4')
    expect(moves).toContain('h3-5-0')
  })

  it('行营中的棋子只能走八向单步', () => {
    const state = emptyState()
    put(state, 'h0-2-1', 'companyCommander', 0)
    const moves = getLegalMoves(state, 'h0-2-1')
    expect(moves).toHaveLength(8)
    const targets = new Set(moves.map((move) => move.to))
    expect(targets.has('h0-1-0')).toBe(true)
    expect(targets.has('h0-1-2')).toBe(true)
    expect(targets.has('h0-3-2')).toBe(true)
  })

  it('大本营中的棋子不能移动，地雷和军旗也不能移动', () => {
    const state = emptyState()
    put(state, 'h0-0-1', 'companyCommander', 0)
    put(state, 'h0-2-1', 'mine', 0)
    put(state, 'h0-0-3', 'flag', 0)
    expect(getLegalMoves(state, 'h0-0-1')).toHaveLength(0)
    expect(getLegalMoves(state, 'h0-2-1')).toHaveLength(0)
    expect(getLegalMoves(state, 'h0-0-3')).toHaveLength(0)
  })

  it('可从相邻公路进入大本营，进入后冻结不可移出，且不能从铁路直接跳入大本营', () => {
    const state = emptyState()
    put(state, 'h0-1-1', 'companyCommander', 0)
    const dests = getLegalMoves(state, 'h0-1-1').map((move) => move.to)
    expect(dests).toContain('h0-0-1')

    // 前沿铁路与最后一排公路不连通，不能一步从铁路直接落入大本营
    put(state, 'h0-5-1', 'companyCommander', 0)
    expect(getLegalMoves(state, 'h0-5-1').map((move) => move.to)).not.toContain('h0-0-1')

    // 棋子进入大本营后不可再移动
    state.board['h0-1-1'] = null
    state.board['h0-5-1'] = null
    put(state, 'h0-0-1', 'companyCommander', 0)
    expect(getLegalMoves(state, 'h0-0-1')).toHaveLength(0)
  })

  it('铁路被棋子阻挡时不能越过', () => {
    const state = emptyState()
    put(state, 'h2-3-0', 'companyCommander', 0)
    put(state, 'h2-2-0', 'platoonCommander', 0)
    put(state, 'h2-4-0', 'platoonCommander', 0)
    const moves = getLegalMoves(state, 'h2-3-0').map((move) => move.to)
    expect(moves).not.toContain('h2-2-0')
    expect(moves).not.toContain('h2-4-0')
    expect(moves).not.toContain('h2-1-0')
    expect(moves).not.toContain('h2-5-0')
  })

  it('不能吃行营中的敌子，也不能叠自己的子', () => {
    const state = emptyState()
    put(state, 'h0-3-1', 'companyCommander', 0)
    put(state, 'h0-2-1', 'platoonCommander', 1)
    put(state, 'h0-3-0', 'platoonCommander', 0)
    const targets = getLegalMoves(state, 'h0-3-1').map((move) => move.to)
    expect(targets).not.toContain('h0-2-1')
    expect(targets).not.toContain('h0-3-0')
  })

  it('棋盘注入棋盘外坐标时 getAllLegalMoves 忽略非法节点不抛异常', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'platoonCommander', 0)
    state.board['off-board'] = piece('commander', 0)
    expect(() => getAllLegalMoves(state, 0)).not.toThrow()
    const moves = getAllLegalMoves(state, 0)
    expect(moves.length).toBeGreaterThan(0)
    expect(moves.every((move) => move.from !== 'off-board')).toBe(true)
  })
})

describe('战斗与胜负', () => {
  it('军衔大吃小，同级同归于尽', () => {
    expect(resolveCombat(piece('commander', 0), piece('armyCommander', 1)).outcome).toBe(
      'attackerWins',
    )
    expect(resolveCombat(piece('platoonCommander', 0), piece('brigadeCommander', 1)).outcome).toBe(
      'defenderWins',
    )
    expect(resolveCombat(piece('regimentCommander', 0), piece('regimentCommander', 1)).outcome).toBe(
      'bothDie',
    )
  })

  it('炸弹与任何棋子同归于尽，工兵能挖雷', () => {
    expect(resolveCombat(piece('bomb', 0), piece('commander', 1)).outcome).toBe('bothDie')
    expect(resolveCombat(piece('commander', 0), piece('bomb', 1)).outcome).toBe('bothDie')
    expect(resolveCombat(piece('bomb', 0), piece('flag', 1)).outcome).toBe('bothDie')
    expect(resolveCombat(piece('engineer', 0), piece('mine', 1)).outcome).toBe('attackerWins')
    expect(resolveCombat(piece('commander', 0), piece('mine', 1)).outcome).toBe('defenderWins')
  })

  it('司令阵亡后公开该方军旗', () => {
    const state = emptyState()
    put(state, 'h0-5-1', 'commander', 0)
    put(state, 'h0-5-2', 'bomb', 1)
    const result = applyMove(state, { from: 'h0-5-1', to: 'h0-5-2' })
    expect(result.state.revealedFlags[0]).toBe(true)
    expect(result.state.board['h0-5-1']).toBeNull()
    expect(result.state.board['h0-5-2']).toBeNull()
  })

  it('暗棋中自己出局后可以看到队友棋子', () => {
    const flags = { 0: false, 1: false, 2: false, 3: false }
    const alive = { 0: false, 1: false, 2: false, 3: false }
    const teammate = piece('commander', 2)
    const enemy = piece('commander', 1)
    expect(canSeePiece(teammate, 0, 'dark', flags)).toBe(false)
    expect(canSeePiece(teammate, 0, 'dark', flags, { eliminated: { ...alive, 0: true } })).toBe(true)
    expect(canSeePiece(enemy, 0, 'dark', flags, { eliminated: { ...alive, 0: true } })).toBe(false)
  })

  it('战报标记司令阵亡，供客户端播放专属音效', () => {
    const mutual = emptyState()
    put(mutual, 'h0-5-1', 'commander', 0)
    put(mutual, 'h0-5-2', 'bomb', 1)
    expect(applyMove(mutual, { from: 'h0-5-1', to: 'h0-5-2' }).record.commanderDown).toBe(true)

    const killed = emptyState()
    put(killed, 'h0-5-1', 'commander', 0)
    put(killed, 'h0-5-2', 'mine', 1)
    expect(applyMove(killed, { from: 'h0-5-1', to: 'h0-5-2' }).record.commanderDown).toBe(true)

    const normal = emptyState()
    put(normal, 'h0-5-1', 'companyCommander', 0)
    put(normal, 'h0-5-2', 'platoonCommander', 1)
    expect(applyMove(normal, { from: 'h0-5-1', to: 'h0-5-2' }).record.commanderDown).toBe(false)
  })

  it('夺旗后该家出局并撤走全部棋子，对家仍在则继续', () => {
    const state = emptyState()
    state.turn = 1
    put(state, 'h0-0-0', 'companyCommander', 1)
    put(state, 'h0-0-1', 'flag', 0)
    put(state, 'h0-2-2', 'platoonCommander', 0)
    put(state, 'h2-5-2', 'companyCommander', 2)
    const result = applyMove(state, { from: 'h0-0-0', to: 'h0-0-1' })
    expect(result.state.eliminated[0]).toBe(true)
    expect(result.state.winner).toBeNull()
    expect(Object.values(result.state.board).filter((p) => p?.owner === 0)).toHaveLength(0)
  })

  it('炸弹碰军旗双方消失，军旗方全军覆没', () => {
    const state = emptyState()
    state.turn = 0
    put(state, 'h0-5-1', 'bomb', 0)
    put(state, 'h0-0-1', 'flag', 1)
    put(state, 'h1-5-2', 'companyCommander', 1)
    const result = applyMove(state, { from: 'h0-5-1', to: 'h0-0-1' })
    expect(result.record.outcome).toBe('bothDie')
    expect(result.record.flagDown).toBe(true)
    expect(result.state.board['h0-5-1']).toBeNull()
    expect(result.state.board['h0-0-1']).toBeNull()
    expect(result.state.eliminated[1]).toBe(true)
    expect(Object.values(result.state.board).filter((item) => item?.owner === 1)).toHaveLength(0)
  })

  it('一家无子可走时自动出局', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-0-0', 'mine', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)
    const result = applyMove(state, { from: 'h0-5-2', to: 'h0-5-1' })
    expect(result.state.eliminated[1]).toBe(true)
    expect(result.state.turn).toBe(2)
  })

  it('连续 70 步无吃子判和', () => {
    const state = emptyState()
    state.noCaptureMoves = 69
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-5-2', 'companyCommander', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)
    const result = applyMove(state, { from: 'h0-5-2', to: 'h0-5-1' })
    expect(result.state.winner).toBe('draw')
    expect(result.state.turn).toBe(0)
  })

  it('70 步无吃子与下一家无棋可走同时成立时先判无子可走淘汰', () => {
    const state = emptyState()
    state.noCaptureMoves = 69
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-0-1', 'flag', 1)
    put(state, 'h1-1-1', 'mine', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)
    const result = applyMove(state, { from: 'h0-5-2', to: 'h0-5-1' })
    expect(result.state.eliminated[1]).toBe(true)
    expect(result.state.winner).toBe('draw')
    expect(result.state.turn).toBe(2)
  })

  it('一队两家都出局时，另一方以 0 队获胜也能正确判定', () => {
    const state = emptyState()
    state.turn = 0
    state.eliminated[3] = true
    put(state, 'h1-0-0', 'companyCommander', 0)
    put(state, 'h1-0-1', 'flag', 1)
    const result = applyMove(state, { from: 'h1-0-0', to: 'h1-0-1' })
    expect(result.state.eliminated[1]).toBe(true)
    expect(result.state.winner).toBe(0)
  })

  it('计分规则：四国胜方各 +2，负方各 -2，不足 40 步胜方不得分', () => {
    expect(computeScores(0, 40).scores).toEqual({ 0: 2, 1: -2, 2: 2, 3: -2 })
    expect(computeScores(1, 60).scores).toEqual({ 0: -2, 1: 2, 2: -2, 3: 2 })
    expect(computeScores(0, 39).scores).toEqual({ 0: 0, 1: -2, 2: 0, 3: -2 })
    expect(computeScores('draw', 80).scores).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 })
  })

  it('双人对战 30 步以内结束胜方不得分，30 步起按 +1 / -1 计分', () => {
    const teams = { 0: 0, 1: 0, 2: 1, 3: 0 } as const
    expect(computeScores(0, 29, teams, [0, 2]).scores).toEqual({ 0: 0, 1: 0, 2: -1, 3: 0 })
    expect(computeScores(0, 30, teams, [0, 2]).scores).toEqual({ 0: 1, 1: 0, 2: -1, 3: 0 })
  })

  it('高分玩家对手中有低分玩家时，胜方不增加积分', () => {
    const result = computeScores(0, 60, undefined, [0, 1, 2, 3], (seat) => seat === 0)
    expect(result.scores).toEqual({ 0: 0, 1: -2, 2: 2, 3: -2 })
    expect(result.note).toContain('不增加积分')
  })

  it('轮转顺序为下右上左', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-5-2', 'companyCommander', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)
    const result = applyMove(state, { from: 'h0-5-2', to: 'h0-5-1' })
    expect(result.state.turn).toBe(1)
    expect(hasAnyLegalMove(result.state, 1)).toBe(true)
  })
})

describe('投降与判负', () => {
  it('投降只撤走该家棋子，队友继续作战', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-5-2', 'companyCommander', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)

    const next = eliminateSeat(state, 1)
    expect(next.eliminated[1]).toBe(true)
    expect(next.board['h1-5-2']).toBeNull()
    expect(next.eliminated[3]).toBe(false)
    expect(next.winner).toBeNull()
    expect(next.turn).toBe(2)
  })

  it('同队两家都出局后，另一队获胜', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h1-5-2', 'companyCommander', 1)
    put(state, 'h2-5-2', 'companyCommander', 2)
    put(state, 'h3-5-2', 'companyCommander', 3)

    const first = eliminateSeat(state, 1)
    const second = eliminateSeat(first, 3)
    expect(second.eliminated[1]).toBe(true)
    expect(second.eliminated[3]).toBe(true)
    expect(second.winner).toBe(0)
  })

  it('跳过回合会跳过已出局与无棋可走的玩家', () => {
    const state = emptyState()
    put(state, 'h0-5-2', 'companyCommander', 0)
    put(state, 'h3-5-2', 'companyCommander', 3)
    state.eliminated[1] = true

    const next = advanceTurnFrom(state, 0)
    expect(next.eliminated[2]).toBe(true)
    expect(next.turn).toBe(3)
    expect(next.winner).toBeNull()
  })
})

describe('行棋轨迹', () => {
  it('公路移动的轨迹只包含起点和终点', () => {
    const state = emptyState()
    put(state, 'h0-2-0', 'companyCommander', 0)
    expect(findMovePath(state, 'h0-2-0', 'h0-2-1')).toEqual(['h0-2-0', 'h0-2-1'])
  })

  it('普通棋子直行铁路时轨迹覆盖沿途每个落点', () => {
    const state = emptyState()
    put(state, 'h2-5-0', 'companyCommander', 0)
    const path = findMovePath(state, 'h2-5-0', 'h2-5-4')
    expect(path).toEqual(['h2-5-0', 'h2-5-1', 'h2-5-2', 'h2-5-3', 'h2-5-4'])
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(edgeBetween(path[i], path[i + 1])).toBeTruthy()
    }
  })

  it('工兵沿铁路转弯时轨迹连续且可还原', () => {
    const state = emptyState()
    put(state, 'h2-5-0', 'engineer', 0)
    const path = findMovePath(state, 'h2-5-0', 'h2-1-4')
    expect(path[0]).toBe('h2-5-0')
    expect(path[path.length - 1]).toBe('h2-1-4')
    expect(path.length).toBeGreaterThan(2)
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(edgeBetween(path[i], path[i + 1])).toBeTruthy()
    }
  })

  it('双人对战阵营覆盖默认队友关系，可以进攻对位玩家', () => {
    const normal = emptyState()
    put(normal, 'h0-5-0', 'commander', 0)
    put(normal, 'k2-0', 'engineer', 2)
    // 常规四人局中 0/2 是队友，不能攻击
    expect(getLegalMoves(normal, 'h0-5-0').some((move) => move.to === 'k2-0')).toBe(false)

    const duel = emptyState()
    duel.teams = { 0: 0, 1: 0, 2: 1, 3: 0 }
    put(duel, 'h0-5-0', 'commander', 0)
    put(duel, 'k2-0', 'engineer', 2)
    // 双人局中 0/2 是敌人，同一走法可以进攻
    expect(getLegalMoves(duel, 'h0-5-0').some((move) => move.to === 'k2-0')).toBe(true)

    // 反向同样成立：2 号位也能进攻 0 号位（2 号位前沿 c=0 对应中央 k0-2）
    const duelReverse = emptyState()
    duelReverse.teams = { 0: 0, 1: 0, 2: 1, 3: 0 }
    put(duelReverse, 'h2-5-0', 'commander', 2)
    put(duelReverse, 'k0-2', 'engineer', 0)
    expect(getLegalMoves(duelReverse, 'h2-5-0').some((move) => move.to === 'k0-2')).toBe(true)

    // 经过服务端按座位裁剪后的快照仍然保留阵营信息，客户端也能看到攻击目标
    const masked = maskGameFor(duelReverse, 2, 'dark')
    expect(getLegalMoves(masked, 'h2-5-0').some((move) => move.to === 'k0-2')).toBe(true)
  })
})
