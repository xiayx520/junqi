import {
  nodesById,
  railEdgeById,
  railIncidence,
  railTransition,
  roadAdjacency,
} from './board.ts'
import type { GameState, Move, Piece, Seat } from './types'

// 阵营以对局 teams 为准：双人对战中对位两家会从默认队友改为敌人
const sameSide = (state: GameState, a: Seat, b: Seat): boolean => {
  if (a === b) return true
  const teams = state.teams
  const teamA = teams?.[a] ?? (a % 2 === 0 ? 0 : 1)
  const teamB = teams?.[b] ?? (b % 2 === 0 ? 0 : 1)
  return teamA === teamB
}

export const canLandOn = (state: GameState, piece: Piece, targetId: string): boolean => {
  const target = state.board[targetId]
  if (!target) return true
  if (sameSide(state, target.owner, piece.owner)) return false
  if (nodesById[targetId].kind === 'camp') return false
  return true
}

const isBlockedForRail = (
  state: GameState,
  piece: Piece,
  targetId: string,
): 'empty' | 'capture' | 'blocked' => {
  const target = state.board[targetId]
  if (!target) return 'empty'
  if (sameSide(state, target.owner, piece.owner)) return 'blocked'
  if (nodesById[targetId].kind === 'camp') return 'blocked'
  return 'capture'
}

const engineerRailMoves = (state: GameState, from: string, piece: Piece, result: Set<string>) => {
  const visited = new Set<string>([from])
  const queue = [from]
  while (queue.length) {
    const current = queue.shift() as string
    for (const inc of railIncidence[current] ?? []) {
      const next = inc.to
      if (visited.has(next)) continue
      const status = isBlockedForRail(state, piece, next)
      if (status === 'blocked') continue
      visited.add(next)
      result.add(next)
      // 进入大本营后不能再移动，因此铁路也不能穿过空的大本营
      if (status === 'empty' && nodesById[next].kind !== 'hq') queue.push(next)
    }
  }
}

const normalRailMoves = (state: GameState, from: string, piece: Piece, result: Set<string>) => {
  // 普通棋子可以沿铁路直行，也可以连续经过弧形线；
  // 九宫交叉点与前沿中段仍是直角路口，railTransition 会阻止在那些点转向。
  const seenStates = new Set<string>()

  const walk = (current: string, prevEdgeId: string, visited: Set<string>) => {
    const edge = railEdgeById[prevEdgeId]
    const next = edge.a === current ? edge.b : edge.a
    if (visited.has(next)) return
    const status = isBlockedForRail(state, piece, next)
    if (status === 'capture') {
      result.add(next)
      return
    }
    if (status === 'blocked') return

    result.add(next)
    // 进入大本营的棋子不能再移动，铁路路径不能继续穿过
    if (nodesById[next].kind === 'hq') return
    const stateKey = `${next}|${prevEdgeId}`
    if (seenStates.has(stateKey)) return
    seenStates.add(stateKey)

    const nextVisited = new Set(visited)
    nextVisited.add(next)

    for (const inc of railIncidence[next] ?? []) {
      if (inc.edgeId === prevEdgeId) continue
      const transition = railTransition(next, prevEdgeId, inc.edgeId)
      if (!transition.allowed) continue
      walk(next, inc.edgeId, nextVisited)
    }
  }

  for (const inc of railIncidence[from] ?? []) {
    walk(from, inc.edgeId, new Set([from]))
  }
}

// 推演一次移动经过的节点序列，用于界面绘制行棋轨迹
export const findMovePath = (state: GameState, from: string, to: string): string[] => {
  const piece = state.board[from]
  if (!piece || from === to) return [from]
  if ((roadAdjacency[from] ?? []).includes(to)) return [from, to]
  if (!railIncidence[from]?.length) return [from, to]

  if (piece.type === 'engineer') {
    const parent = new Map<string, string>()
    const seen = new Set<string>([from])
    const queue = [from]
    while (queue.length) {
      const current = queue.shift() as string
      for (const inc of railIncidence[current] ?? []) {
        const next = inc.to
        if (seen.has(next)) continue
        const status = isBlockedForRail(state, piece, next)
        if (status === 'blocked') continue
        seen.add(next)
        parent.set(next, current)
        if (next === to) {
          const path = [to]
          let cursor = to
          while (cursor !== from) {
            const prev = parent.get(cursor)
            if (!prev) return [from, to]
            path.push(prev)
            cursor = prev
          }
          return path.reverse()
        }
        if (status === 'empty' && nodesById[next].kind !== 'hq') queue.push(next)
      }
    }
    return [from, to]
  }

  const walk = (
    current: string,
    prevEdgeId: string,
    visited: Set<string>,
    trail: string[],
  ): string[] | null => {
    const edge = railEdgeById[prevEdgeId]
    const next = edge.a === current ? edge.b : edge.a
    if (visited.has(next)) return null
    const status = isBlockedForRail(state, piece, next)
    if (status === 'blocked') return null
    const nextTrail = [...trail, next]
    if (next === to) return nextTrail
    if (status === 'capture' || nodesById[next].kind === 'hq') return null
    const nextVisited = new Set(visited)
    nextVisited.add(next)
    for (const inc of railIncidence[next] ?? []) {
      if (inc.edgeId === prevEdgeId) continue
      if (!railTransition(next, prevEdgeId, inc.edgeId).allowed) continue
      const found = walk(next, inc.edgeId, nextVisited, nextTrail)
      if (found) return found
    }
    return null
  }

  for (const inc of railIncidence[from] ?? []) {
    const found = walk(from, inc.edgeId, new Set([from]), [from])
    if (found) return found
  }
  return [from, to]
}

// 公路相邻点查询：用于军旗守卫、威胁判断等评估
export const roadNeighbors = (nodeId: string): string[] => roadAdjacency[nodeId] ?? []

export const getLegalMoves = (state: GameState, from: string): Move[] => {  const piece = state.board[from]
  if (!piece) return []
  if (piece.type === 'flag' || piece.type === 'mine') return []
  if (nodesById[from].kind === 'hq') return []
  if (state.eliminated[piece.owner]) return []

  const result = new Set<string>()
  for (const to of roadAdjacency[from] ?? []) {
    if (canLandOn(state, piece, to)) result.add(to)
  }

  if (railIncidence[from]?.length) {
    if (piece.type === 'engineer') engineerRailMoves(state, from, piece, result)
    else normalRailMoves(state, from, piece, result)
  }

  const moves: Move[] = []
  result.forEach((to) => moves.push({ from, to }))
  return moves
}

export const getAllLegalMoves = (state: GameState, seat: Seat): Move[] => {
  const moves: Move[] = []
  for (const [nodeId, piece] of Object.entries(state.board)) {
    if (!piece || piece.owner !== seat) continue
    moves.push(...getLegalMoves(state, nodeId))
  }
  return moves
}

export const hasAnyLegalMove = (state: GameState, seat: Seat): boolean => {
  for (const [nodeId, piece] of Object.entries(state.board)) {
    if (!piece || piece.owner !== seat) continue
    if (getLegalMoves(state, nodeId).length > 0) return true
  }
  return false
}
