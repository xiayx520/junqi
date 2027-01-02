import { describe, expect, it, vi } from 'vitest'
import { applyMove, createGame } from '../../src/game/engine'
import { HIDDEN_PIECE_TYPE, maskGameFor, maskLayoutFor } from '../../src/game/mask'
import { getAllLegalMoves } from '../../src/game/moves'
import { createRandomLayouts } from '../../src/game/setup'
import type { Seat, VisibilityMode } from '../../src/game/types'
import {
  DISCONNECT_TURN_MS,
  DRAW_COOLDOWN_MS,
  applyTakeoverMove,
  buildSnapshot,
  cancelLayout,
  createRoom,
  joinRoom,
  joinSpectator,
  isTakeoverResultCurrent,
  leaveRoom,
  markConnected,
  markReconnected,
  markSpectatorConnected,
  normalizeRestoredRoom,
  removeSpectator,
  rebuildTimeline,
  renameSeat,
  requestRoomDraw,
  requestSwap,
  respondSwap,
  restartRoom,
  resumeRoomAfterRestore,
  rollbackTokenRotation,
  rotateRoomTokens,
  rotateSeatToken,
  roomMove,
  roomPass,
  roomSurrender,
  seatOfToken,
  sendChat,
  setReplayStatus,
  setTakeover,
  submitLayout,
  summarizeRoom,
  timeoutRoom,
  verifyRoomReplay,
  voteRoomDraw,
} from '../room'

const TOKENS = ['t0', 't1', 't2', 't3']
const NAMES = ['甲', '乙', '丙', '丁']

const createReadyRoom = (visibility: VisibilityMode = 'dark') => {
  const room = createRoom('TEST', TOKENS[0], NAMES[0], visibility)
  for (let seat = 1; seat < 4; seat += 1) {
    expect(joinRoom(room, TOKENS[seat], NAMES[seat]).ok).toBe(true)
  }
  // 进入房间即可布阵，完成调度即视为准备
  const layouts = createRandomLayouts()
  for (let seat = 0; seat < 4; seat += 1) {
    expect(submitLayout(room, TOKENS[seat], layouts[seat as Seat])).toBeNull()
  }
  expect(room.status).toBe('play')
  expect(room.game).not.toBeNull()
  return room
}

// 用真实行动构造回放可验证的中残局，避免直接修改 moveCount / turn 造成状态漂移。
const playLegalMoves = (room: ReturnType<typeof createReadyRoom>, target: number) => {
  while ((room.game?.moveCount ?? target) < target && room.status === 'play') {
    const game = room.game!
    const seat = game.turn
    const moves = getAllLegalMoves(game, seat)
    const safe = moves.filter(
      (move) => applyMove(game, { from: move.from, to: move.to, path: [] }).state.winner === null,
    )
    const nonCaptures = safe.filter((move) => game.board[move.to] === null)
    const move = (nonCaptures.length > 0 ? nonCaptures : safe)[0]
    expect(move, `无法在不提前终局的情况下走到第 ${target} 步`).toBeTruthy()
    const token = room.seats[seat]?.token
    expect(token).toBeTruthy()
    expect(roomMove(room, token!, move.from, move.to)).toBeNull()
  }
  expect(room.game?.moveCount).toBe(target)
}

describe('联机信息裁剪', () => {
  it('四暗模式只保留自己的真实棋种', () => {
    const game = createGame(createRandomLayouts())
    const masked = maskGameFor(game, 0, 'dark')
    for (const [nodeId, piece] of Object.entries(masked.board)) {
      if (!piece) continue
      if (piece.owner === 0) {
        expect(piece.type).toBe(game.board[nodeId]?.type)
      } else {
        expect(piece.type).toBe(HIDDEN_PIECE_TYPE)
      }
    }
  })

  it('双明模式保留自己与对家，全明不裁剪', () => {
    const game = createGame(createRandomLayouts())
    const partner = maskGameFor(game, 0, 'partner')
    for (const [nodeId, piece] of Object.entries(partner.board)) {
      if (!piece) continue
      if (piece.owner === 1 || piece.owner === 3) {
        expect(piece.type).toBe(HIDDEN_PIECE_TYPE)
      } else {
        expect(piece.type).toBe(game.board[nodeId]?.type)
      }
    }
    const open = maskGameFor(game, 0, 'open')
    for (const [nodeId, piece] of Object.entries(open.board)) {
      expect(piece?.type).toBe(game.board[nodeId]?.type)
    }
  })

  it('对位双人局双明模式双方互相可见', () => {
    // 双人局 0/2 阵营互斥，但双明房间下对位双方应互相亮棋；空位 1/3 没有棋子
    const layouts = createRandomLayouts()
    layouts[1] = {}
    layouts[3] = {}
    const game = createGame(layouts, { 0: 0, 1: 0, 2: 1, 3: 0 })
    game.eliminated[1] = true
    game.eliminated[3] = true
    const masked = maskGameFor(game, 0, 'partner')
    for (const [nodeId, piece] of Object.entries(masked.board)) {
      if (!piece) continue
      expect(piece.type).toBe(game.board[nodeId]?.type)
    }
  })

  it('军旗在司令阵亡后公开真实类型', () => {
    const game = createGame(createRandomLayouts())
    const flagNode = Object.entries(game.board).find(
      ([, piece]) => piece?.owner === 1 && piece.type === 'flag',
    )?.[0]
    expect(flagNode).toBeTruthy()
    game.revealedFlags[1] = true
    const masked = maskGameFor(game, 0, 'dark')
    expect(masked.board[flagNode as string]?.type).toBe('flag')
  })

  it('战报中的暗子棋种同样被裁剪', () => {
    const game = createGame(createRandomLayouts())
    game.record = {
      index: 1,
      seat: 1,
      from: 'a',
      to: 'b',
      pieceType: 'commander',
      pieceId: 'p',
      capturedType: 'engineer',
      capturedOwner: 2,
      outcome: 'attackerWins',
      commanderDown: true,
    }
    const masked = maskGameFor(game, 0, 'dark')
    expect(masked.record?.pieceType).toBe(HIDDEN_PIECE_TYPE)
    expect(masked.record?.capturedType).toBeNull()
    // 司令阵亡是公开战报，裁剪后仍需保留，客户端据此播放专属音效
    expect(masked.record?.commanderDown).toBe(true)
  })

  it('暗棋中自己出局后队友棋子明牌，敌方仍然隐藏', () => {
    const game = createGame(createRandomLayouts())
    const teammateNode = Object.entries(game.board).find(([, piece]) => piece?.owner === 2)?.[0]
    expect(teammateNode).toBeTruthy()
    const before = maskGameFor(game, 0, 'dark')
    expect(before.board[teammateNode as string]?.type).toBe(HIDDEN_PIECE_TYPE)

    game.eliminated[0] = true
    const masked = maskGameFor(game, 0, 'dark')
    for (const [nodeId, piece] of Object.entries(masked.board)) {
      if (!piece) continue
      if (piece.owner === 0 || piece.owner === 2) {
        expect(piece.type).toBe(game.board[nodeId]?.type)
      } else {
        expect(piece.type).toBe(HIDDEN_PIECE_TYPE)
      }
    }
  })

  it('布阵阶段隐藏其他家的阵型', () => {
    const layouts = createRandomLayouts()
    const masked = maskLayoutFor(layouts[1], 1, 0, 'dark')
    for (const type of Object.values(masked)) {
      expect(type).toBe(HIDDEN_PIECE_TYPE)
    }
    expect(Object.keys(masked).sort()).toEqual(Object.keys(layouts[1]).sort())
  })

  it('双明模式按自定义阵营裁剪布阵与棋盘：显示队友、隐藏对位敌人', () => {
    const layouts = createRandomLayouts()
    const teams = { 0: 0, 1: 1, 2: 1, 3: 0 } as const
    const game = createGame(layouts, teams)
    const context = {
      eliminated: game.eliminated,
      teams: game.teams,
      participants: game.participants,
    }
    const teammateLayout = maskLayoutFor(layouts[3], 3, 0, 'partner', context)
    expect(teammateLayout).toEqual(layouts[3])
    const enemyLayout = maskLayoutFor(layouts[2], 2, 0, 'partner', context)
    for (const type of Object.values(enemyLayout)) {
      expect(type).toBe(HIDDEN_PIECE_TYPE)
    }
    const masked = maskGameFor(game, 0, 'partner')
    for (const [nodeId, piece] of Object.entries(game.board)) {
      if (!piece) continue
      if (piece.owner === 0 || piece.owner === 3) {
        expect(masked.board[nodeId]?.type).toBe(piece.type)
      } else {
        expect(masked.board[nodeId]?.type).toBe(HIDDEN_PIECE_TYPE)
      }
    }
  })
})

describe('联机房间状态机', () => {
  it('四人进入房间直接布阵，全部提交后由座位 0 先走', () => {
    const room = createReadyRoom()
    expect(room.status).toBe('play')
    expect(room.game?.turn).toBe(0)
    expect(room.deadline).toBeGreaterThan(Date.now())
    const snapshot = buildSnapshot(room, 0)
    expect(snapshot.you).toBe(0)
    expect(snapshot.status).toBe('play')
    expect(snapshot.game).not.toBeNull()
  })

  it('服务端只接受当前回合玩家的合法走法', () => {
    const room = createReadyRoom()
    const moves = getAllLegalMoves(room.game!, 0)
    expect(moves.length).toBeGreaterThan(0)
    const move = moves[0]
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()
    expect(room.game?.moveCount).toBe(1)
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBe('还没轮到你行动')
    const otherMoves = getAllLegalMoves(room.game!, room.game!.turn)
    if (otherMoves.length) {
      expect(
        roomMove(room, TOKENS[room.game!.turn], '__bad__', otherMoves[0].to),
      ).toBe('只能移动自己的棋子')
    }
  })

  it('服务重启后重建时间线并重置运行时状态', () => {
    const room = createReadyRoom()
    const move = getAllLegalMoves(room.game!, 0)[0]
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()
    room.deadline = Date.now() + 1000
    room.drawRequester = 0
    room.seats[0]!.connected = true

    const restored = JSON.parse(JSON.stringify(room)) as typeof room
    restored.timeline = []
    expect(normalizeRestoredRoom(restored)).toBe(true)
    expect(restored.seats[0]?.connected).toBe(false)
    expect(restored.deadline).toBeNull()
    expect(restored.drawRequester).toBeNull()
    // 重建时间线保留开局初始帧，与实时时间线逐帧对齐
    expect(restored.timeline).toHaveLength(2)
    expect(restored.timeline[0]?.moveCount).toBe(0)
    expect(restored.timeline[1]?.moveCount).toBe(restored.game?.moveCount)
    expect(restored.logs.some((line) => line.includes('服务已重启'))).toBe(true)
  })

  it('结构残缺的恢复房间被拒绝且不抛错（SRV-05）', () => {
    // 空座位占位的 play 房间不具备可恢复局面
    const emptySeats = { id: 'BAD1', status: 'play', seats: [null, null, null, null] }
    expect(
      normalizeRestoredRoom(emptySeats as unknown as Parameters<typeof normalizeRestoredRoom>[0]),
    ).toBe(false)
    // 阵型 / 初始布阵残缺时恢复失败，而不是在重放或快照阶段崩溃
    const broken = createReadyRoom()
    broken.matchLayouts = null
    broken.layouts = null as unknown as typeof broken.layouts
    expect(normalizeRestoredRoom(JSON.parse(JSON.stringify(broken)))).toBe(false)
  })

  it('缺失 confirmed、strikes 与逐座位布局的恢复房间补齐默认值并可生成快照（R4B-01）', () => {
    const room = createRoom('LEGACY', TOKENS[0], NAMES[0], 'open')
    const legacy = JSON.parse(JSON.stringify(room)) as Record<string, unknown>
    delete legacy.confirmed
    delete legacy.strikes
    legacy.layouts = {}
    expect(normalizeRestoredRoom(legacy as unknown as typeof room)).toBe(true)
    const restored = legacy as unknown as typeof room
    expect(restored.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })
    expect(restored.strikes).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 })
    expect(Object.keys(restored.layouts).sort()).toEqual(['0', '1', '2', '3'])
    expect(joinRoom(restored, TOKENS[1], NAMES[1]).ok).toBe(true)
    const snapshot = buildSnapshot(restored, 1)
    expect(snapshot.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })
    expect(snapshot.strikes).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 })
    expect(snapshot.seats[0]?.confirmed).toBe(false)
    expect(snapshot.seats[1]?.confirmed).toBe(false)
  })

  it('服务重启后首个玩家进入才恢复回合计时', () => {
    const room = createReadyRoom()
    room.deadline = null
    resumeRoomAfterRestore(room)
    expect(room.deadline).toBeGreaterThan(Date.now())
    expect((room.deadline ?? 0) - Date.now()).toBeGreaterThan(DISCONNECT_TURN_MS - 1000)
  })

  it('跳过累计 5 次判负，队友继续', () => {
    const room = createReadyRoom()
    for (let count = 1; count <= 4; count += 1) {
      expect(roomPass(room, TOKENS[0], 'skip')).toBeNull()
      expect(room.strikes[0]).toBe(count)
      // 下一回合再让座位 0 行动，需要把回合转回 0 便于测试
      room.game!.turn = 0
    }
    expect(roomPass(room, TOKENS[0], 'skip')).toBeNull()
    expect(room.game?.eliminated[0]).toBe(true)
    expect(room.status).toBe('play')
  })

  it('超时由服务端判定并计入次数', () => {
    const room = createReadyRoom()
    room.deadline = Date.now() - 1
    expect(timeoutRoom(room)).toBe(true)
    expect(room.strikes[0]).toBe(1)
  })

  it('其余三家全部同意后判和', () => {
    const room = createReadyRoom()
    expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
    expect(voteRoomDraw(room, TOKENS[1], true)).toBeNull()
    expect(voteRoomDraw(room, TOKENS[2], true)).toBeNull()
    expect(voteRoomDraw(room, TOKENS[3], true)).toBeNull()
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe('draw')
    expect(room.scores).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 })
    // 求和产生的和棋不应触发安全回放校验失败
    expect(room.settlementError).toBeNull()
    expect(verifyRoomReplay(room)).toBeNull()
    // 服务重启重建时间线时同样允许投票和棋
    expect(rebuildTimeline(room)).toBeNull()
    expect(room.timeline[room.timeline.length - 1]?.winner).toBe('draw')
  })

  it('准备新局时保留上一局布阵，并重新等待各家确认', () => {
    const room = createReadyRoom()
    const before = JSON.stringify(room.layouts)
    room.status = 'end'
    for (const token of TOKENS) {
      expect(restartRoom(room, token)).toBeNull()
    }
    expect(room.status).toBe('setup')
    expect(room.game).toBeNull()
    expect(JSON.stringify(room.layouts)).toBe(before)
    expect(room.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })
  })

  it('任意一家拒绝求和则请求失效', () => {
    const room = createReadyRoom()
    requestRoomDraw(room, TOKENS[0])
    voteRoomDraw(room, TOKENS[1], true)
    voteRoomDraw(room, TOKENS[2], false)
    voteRoomDraw(room, TOKENS[3], true)
    expect(room.status).toBe('play')
    expect(room.drawRequester).toBeNull()
  })

  it('投降者出局，队友继续；同队全灭则对方获胜', () => {
    const room = createReadyRoom()
    room.game!.moveCount = 20
    expect(roomSurrender(room, TOKENS[0])).toBeNull()
    expect(room.game?.eliminated[0]).toBe(true)
    expect(room.status).toBe('play')
    room.game!.turn = 2
    expect(roomSurrender(room, TOKENS[2])).toBeNull()
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(1)
  })

  it('20 步之内不允许投降', () => {
    const room = createReadyRoom()
    room.game!.turn = 0
    expect(roomSurrender(room, TOKENS[0])).toBe('20 步之内不允许投降')
    expect(room.game?.eliminated[0]).toBe(false)
    room.game!.moveCount = 20
    expect(roomSurrender(room, TOKENS[0])).toBeNull()
    expect(room.game?.eliminated[0]).toBe(true)
  })

  it('取消调度后恢复可编辑，四家全部提交才开局', () => {
    const room = createRoom('CANC', TOKENS[0], NAMES[0], 'dark')
    for (let seat = 1; seat < 4; seat += 1) {
      joinRoom(room, TOKENS[seat], NAMES[seat])
    }
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(room.confirmed[0]).toBe(true)
    expect(cancelLayout(room, TOKENS[0])).toBeNull()
    expect(room.confirmed[0]).toBe(false)
    // 取消调度后从房间棋盘中撤下已提交的阵型
    expect(room.layouts[0]).toEqual({})
    expect(room.status).toBe('setup')
    for (let seat = 1; seat < 4; seat += 1) {
      expect(submitLayout(room, TOKENS[seat], layouts[seat as Seat])).toBeNull()
    }
    // 座位 0 已取消调度，四家未全部提交，仍然停留在布阵阶段
    expect(room.status).toBe('setup')
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(room.status).toBe('play')
  })

  it('进入房间即可布阵，开局后拒绝新玩家加入', () => {
    const room = createRoom('JOIN', TOKENS[0], NAMES[0], 'dark')
    expect(room.status).toBe('setup')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    const layouts = createRandomLayouts()
    for (let seat = 0; seat < 4; seat += 1) {
      if (seat >= 2) expect(joinRoom(room, TOKENS[seat], NAMES[seat]).ok).toBe(true)
      expect(submitLayout(room, TOKENS[seat], layouts[seat as Seat])).toBeNull()
    }
    expect(room.status).toBe('play')
    const late = joinRoom(room, 't9', '迟到')
    expect(late.ok).toBe(false)
  })

  it('改名后快照与其他玩家看到的名字同步', () => {
    const room = createRoom('NAME', TOKENS[0], NAMES[0], 'dark')
    expect(renameSeat(room, TOKENS[0], '新名字')).toBeNull()
    expect(buildSnapshot(room, 0).seats[0]?.name).toBe('新名字')
    expect(room.seats[0]?.name).toBe('新名字')
  })

  it('联机昵称在房间内必须唯一且不区分大小写', () => {
    const room = createRoom('DUP', TOKENS[0], '同名', 'dark')
    expect(joinRoom(room, TOKENS[1], '同名').ok).toBe(false)
    expect(joinRoom(room, TOKENS[1], '另一个').ok).toBe(true)
    expect(renameSeat(room, TOKENS[1], '同名')).toBe('昵称已被其他玩家使用，请换一个昵称')
    expect(renameSeat(room, TOKENS[0], '另一个')).toBe('昵称已被其他玩家使用，请换一个昵称')
    expect(renameSeat(room, TOKENS[1], '新名字')).toBeNull()
    // 改成自己当前的昵称仍然允许
    expect(renameSeat(room, TOKENS[1], '新名字')).toBeNull()

    const caseRoom = createRoom('CASE', 'a', 'Alpha', 'dark')
    expect(joinRoom(caseRoom, 'b', 'alpha').ok).toBe(false)
  })

  it('换到空位会迁移阵型与完成调度状态', () => {
    const room = createRoom('SWAP', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(requestSwap(room, TOKENS[0], 2)).toBeNull()
    expect(room.seats[0]).toBeNull()
    expect(room.seats[2]?.name).toBe(NAMES[0])
    expect(room.confirmed[2]).toBe(true)
    expect(Object.keys(room.layouts[2]).every((nodeId) => nodeId.startsWith('h2-'))).toBe(true)
    expect(room.layouts[0]).toEqual({})
    expect(room.status).toBe('setup')
  })

  it('玩家互换座位需要对方同意', () => {
    const room = createRoom('EXCH', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()

    expect(requestSwap(room, TOKENS[0], 1)).toBeNull()
    expect(room.swapRequest).toEqual({ from: 0, to: 1 })
    expect(respondSwap(room, TOKENS[0], true)).toBe('这个换位请求不是发给你的')
    expect(respondSwap(room, TOKENS[1], false)).toBeNull()
    expect(room.seats[0]?.name).toBe(NAMES[0])

    expect(requestSwap(room, TOKENS[0], 1)).toBeNull()
    expect(respondSwap(room, TOKENS[1], true)).toBeNull()
    expect(room.seats[0]?.name).toBe(NAMES[1])
    expect(room.seats[1]?.name).toBe(NAMES[0])
    expect(room.confirmed[1]).toBe(true)
    expect(Object.keys(room.layouts[1]).every((nodeId) => nodeId.startsWith('h1-'))).toBe(true)
  })

  it('仅两名玩家且坐对位时开启双人对战', () => {
    const room = createRoom('DUEL', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    // 乙从 1 号位换到 2 号位，与甲形成对位
    expect(requestSwap(room, TOKENS[1], 2)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(room.status).toBe('setup')
    expect(submitLayout(room, TOKENS[1], layouts[2])).toBeNull()

    expect(room.status).toBe('play')
    expect(room.duel).toBe(true)
    expect(room.game?.teams).toEqual({ 0: 0, 1: 0, 2: 1, 3: 0 })
    expect(room.game?.participants).toEqual({ 0: true, 1: false, 2: true, 3: false })
    expect(room.game?.eliminated[1]).toBe(true)
    expect(room.game?.eliminated[3]).toBe(true)
    expect(room.game?.turn).toBe(0)
    expect(buildSnapshot(room, 0).duel).toBe(true)

    // 甲投降后乙获胜；空位不计分
    playLegalMoves(room, 20)
    expect(roomSurrender(room, TOKENS[0])).toBeNull()
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(1)
    expect(room.scores).toEqual({ 0: -1, 1: 0, 2: 0, 3: 0 })
  })

  it('相邻两人即使都完成调度也不会进入双人局', () => {
    const room = createRoom('ADJ', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[1])).toBeNull()
    expect(room.status).toBe('setup')
    expect(room.duel).toBe(false)
  })

  it('双人局坐在 1/3 号位时由 1 号位先走，不会轮到空座位超时', () => {
    const room = createRoom('DUEL13', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    // 房主从 0 号位移到 3 号位，形成 1/3 对位双人局
    expect(requestSwap(room, TOKENS[0], 3)).toBeNull()
    expect(room.seats[0]).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[3])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[1])).toBeNull()
    expect(room.status).toBe('play')
    expect(room.duel).toBe(true)
    // 不能从空着的 0 号位开始，否则会出现「下方玩家超时未行动」
    expect(room.game?.turn).toBe(1)
    expect(room.game?.participants).toEqual({ 0: false, 1: true, 2: false, 3: true })
    expect(room.game?.eliminated[0]).toBe(true)
    expect(room.game?.eliminated[2]).toBe(true)
    expect((room.deadline as number) - Date.now()).toBeGreaterThan(25_000)
    expect(timeoutRoom(room)).toBe(false)
  })

  it('对位双人局 1/3 号位终局后回放校验与重启重建一致（SRV-01）', () => {
    const room = createRoom('DUEL13R', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    expect(requestSwap(room, TOKENS[0], 3)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[3])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[1])).toBeNull()
    expect(room.status).toBe('play')
    playLegalMoves(room, 20)
    // 由 1 号位投降结束对局
    room.game!.turn = 1
    expect(roomSurrender(room, TOKENS[1])).toBeNull()
    expect(room.status).toBe('end')
    // 服务端操作序列重放必须与当前局面一致，不出现「行动方与回合不一致」
    expect(verifyRoomReplay(room)).toBeNull()

    // 模拟服务重启：清空时间线后恢复，重建成功且首帧为开局初始局面
    const restored = JSON.parse(JSON.stringify(room)) as typeof room
    restored.timeline = []
    expect(normalizeRestoredRoom(restored)).toBe(true)
    expect(restored.logs.some((line) => line.includes('复盘时间线重建失败'))).toBe(false)
    expect(restored.timeline[0]?.moveCount).toBe(0)
    expect(restored.replayEvents.every((event) => event.step < restored.timeline.length)).toBe(true)
  })

  it('所有在线玩家都准备后才开始新一局，房间不变；对局进行中不能准备', () => {
    const room = createReadyRoom()
    expect(restartRoom(room, TOKENS[1])).toBe('对局进行中，结束后才能准备新局')
    room.status = 'end'
    room.game!.winner = 0
    const roomId = room.id
    expect(restartRoom(room, TOKENS[1])).toBeNull()
    expect(room.status).toBe('end')
    expect(room.restartVotes[1]).toBe(true)
    // 只有部分玩家准备时仍停留在结算界面
    expect(restartRoom(room, TOKENS[0])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
    expect(room.status).toBe('end')
    // 最后一名在线玩家准备后才真正开始新局
    expect(restartRoom(room, TOKENS[3])).toBeNull()
    expect(room.id).toBe(roomId)
    expect(room.status).toBe('setup')
    expect(room.game).toBeNull()
    expect(room.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })
    expect(room.restartVotes).toEqual({ 0: false, 1: false, 2: false, 3: false })
  })

  it('有玩家在复盘时，其他人准备不会开始；复盘玩家也准备后才开始', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    expect(setReplayStatus(room, TOKENS[1], true)).toBeNull()
    expect(buildSnapshot(room, 0).seats[1]?.replaying).toBe(true)
    expect(restartRoom(room, TOKENS[0])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
    expect(restartRoom(room, TOKENS[3])).toBeNull()
    // 复盘中的玩家尚未准备，房间保持结算界面
    expect(room.status).toBe('end')
    expect(buildSnapshot(room, 0).restartVotes[1]).toBe(false)
    expect(restartRoom(room, TOKENS[1])).toBeNull()
    expect(room.status).toBe('setup')
    expect(room.replaying[1]).toBe(false)
  })

  it('新局准备时释放掉线座位，人数不合法则停留在结算阶段等待补位', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    markConnected(room, TOKENS[3], false)
    expect(restartRoom(room, TOKENS[0])).toBeNull()
    expect(restartRoom(room, TOKENS[1])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
    // 掉线 3 号位被释放，仅剩 3 人无法开局，不进入布阵阶段
    expect(room.seats[3]).toBeNull()
    expect(room.status).toBe('end')
    // 第四人补位并准备后，四人齐备才进入新局布阵
    expect(joinRoom(room, 'late', '后来者').ok).toBe(true)
    expect(restartRoom(room, 'late')).toBeNull()
    expect(room.status).toBe('setup')
  })

  it('求和确认使用独立 15 秒计时，结束或超时后恢复回合剩余时间', () => {
    const room = createReadyRoom()
    room.deadline = Date.now() + 20_000
    expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
    expect(room.deadline).toBeNull()
    expect(room.drawDeadline).not.toBeNull()
    expect(buildSnapshot(room, 0).drawDeadline).toBe(room.drawDeadline)
    room.drawDeadline = Date.now() - 1
    expect(timeoutRoom(room)).toBe(true)
    expect(room.drawRequester).toBeNull()
    expect(room.drawDeadline).toBeNull()
    expect(room.deadline).not.toBeNull()
    // 求和投票不应消耗原本约 20 秒的回合思考时间
    expect((room.deadline as number) - Date.now()).toBeGreaterThan(15_000)
  })

  it('求和超时关闭后进入 60 秒冷却，期间再请求被拒且回合计时继续', () => {
    const now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const room = createReadyRoom()
      room.deadline = now + 20_000
      expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
      room.drawDeadline = now - 1
      expect(timeoutRoom(room)).toBe(true)
      expect(room.drawRequester).toBeNull()
      expect(room.drawCooldownUntil).toBe(now + DRAW_COOLDOWN_MS)
      expect(room.deadline).not.toBeNull()

      // 冷却期内立即再次求和被拒绝，且不暂停回合计时
      const retry = requestRoomDraw(room, TOKENS[0])
      expect(retry).toContain('求和冷却')
      expect(retry).toContain('秒')
      expect(room.drawRequester).toBeNull()
      expect(room.deadline).not.toBeNull()

      // 回合计时仍在推进：推进到原截止时间后行动方超时记一次 strikes
      spy.mockReturnValue(now + 20_001)
      expect(timeoutRoom(room)).toBe(true)
      expect(room.strikes[0]).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('求和被拒绝关闭后同样进入 60 秒冷却', () => {
    const now = 2_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const room = createReadyRoom()
      room.deadline = now + 20_000
      expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
      expect(voteRoomDraw(room, TOKENS[1], false)).toBeNull()
      expect(room.drawRequester).toBeNull()
      expect(room.drawCooldownUntil).toBe(now + DRAW_COOLDOWN_MS)
      expect(room.deadline).not.toBeNull()

      const retry = requestRoomDraw(room, TOKENS[2])
      expect(retry).toContain('求和冷却')
      expect(room.drawRequester).toBeNull()
      expect(room.deadline).not.toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('求和冷却 60 秒过后可再次请求求和', () => {
    const now = 3_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const room = createReadyRoom()
      room.deadline = now + 20_000
      expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
      expect(voteRoomDraw(room, TOKENS[1], false)).toBeNull()
      expect(room.drawCooldownUntil).toBe(now + DRAW_COOLDOWN_MS)

      spy.mockReturnValue(now + DRAW_COOLDOWN_MS + 1)
      expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
      expect(room.drawRequester).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('旧存档缺少求和冷却字段时恢复为 0', () => {
    const room = createReadyRoom()
    const legacy = JSON.parse(JSON.stringify(room)) as Record<string, unknown>
    delete legacy.drawCooldownUntil
    expect(normalizeRestoredRoom(legacy as unknown as typeof room)).toBe(true)
    expect((legacy as unknown as typeof room).drawCooldownUntil).toBe(0)
  })

  it('求和请求进行中拒绝走子，求和关闭后恢复走子（R2C-02）', () => {
    const room = createReadyRoom()
    const move = getAllLegalMoves(room.game!, 0)[0]
    expect(move).toBeTruthy()
    expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
    expect(room.drawRequester).not.toBeNull()

    const rejected = roomMove(room, TOKENS[0], move.from, move.to)
    expect(typeof rejected).toBe('string')
    expect(rejected).toContain('求和')
    expect(room.game?.moveCount).toBe(0)
    expect(room.timeline).toHaveLength(1)

    expect(voteRoomDraw(room, TOKENS[1], false)).toBeNull()
    expect(room.drawRequester).toBeNull()
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()
    expect(room.game?.moveCount).toBe(1)
  })

  it('求和挂起期间拒绝跳过与投降，保留求和请求且不走子（R3B-01）', () => {
    const passRoom = createReadyRoom()
    expect(requestRoomDraw(passRoom, TOKENS[1])).toBeNull()
    expect(passRoom.drawRequester).toBe(1)
    const rejectedPass = roomPass(passRoom, TOKENS[0], 'skip')
    expect(typeof rejectedPass).toBe('string')
    expect(rejectedPass).toContain('求和')
    expect(passRoom.drawRequester).toBe(1)
    expect(passRoom.strikes[0]).toBe(0)
    expect(passRoom.timeline).toHaveLength(1)

    const surrenderRoom = createReadyRoom()
    playLegalMoves(surrenderRoom, 20)
    const turnSeat = surrenderRoom.game!.turn
    const requesterSeat = ((turnSeat + 1) % 4) as Seat
    expect(requestRoomDraw(surrenderRoom, surrenderRoom.seats[requesterSeat]!.token)).toBeNull()
    const rejectedSurrender = roomSurrender(
      surrenderRoom,
      surrenderRoom.seats[turnSeat]!.token,
    )
    expect(typeof rejectedSurrender).toBe('string')
    expect(rejectedSurrender).toContain('求和')
    expect(surrenderRoom.drawRequester).toBe(requesterSeat)
    expect(surrenderRoom.game?.winner).toBeNull()
    expect(surrenderRoom.actionLog).toHaveLength(20)
  })

  it('求和挂起拒绝跳过投降后，被拒或超时关闭仍进入冷却（R3B-01）', () => {
    const now = 4_000_000
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const rejectRoom = createReadyRoom()
      expect(requestRoomDraw(rejectRoom, TOKENS[1])).toBeNull()
      expect(roomPass(rejectRoom, TOKENS[0], 'skip')).toContain('求和')
      expect(rejectRoom.drawRequester).toBe(1)
      expect(voteRoomDraw(rejectRoom, TOKENS[2], false)).toBeNull()
      expect(rejectRoom.drawRequester).toBeNull()
      expect(rejectRoom.drawCooldownUntil).toBe(now + DRAW_COOLDOWN_MS)
      expect(requestRoomDraw(rejectRoom, TOKENS[0])).toContain('求和冷却')

      const timeoutRoomData = createReadyRoom()
      timeoutRoomData.deadline = now + 20_000
      expect(requestRoomDraw(timeoutRoomData, TOKENS[1])).toBeNull()
      timeoutRoomData.drawDeadline = now - 1
      expect(timeoutRoom(timeoutRoomData)).toBe(true)
      expect(timeoutRoomData.drawRequester).toBeNull()
      expect(timeoutRoomData.drawCooldownUntil).toBe(now + DRAW_COOLDOWN_MS)
      expect(timeoutRoomData.strikes[0]).toBe(0)
      expect(timeoutRoomData.deadline).not.toBeNull()
      expect(requestRoomDraw(timeoutRoomData, TOKENS[0])).toContain('求和冷却')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('联机旁观与聊天', () => {
  it('对局中仍可旁观，旁观者不占座位且只能看到公开信息', () => {
    const room = createReadyRoom()
    room.game!.revealedFlags[1] = true
    // 四家坐满且已经开局，普通加入会被拒绝
    expect(joinRoom(room, 'spec', '观棋').ok).toBe(false)
    expect(joinSpectator(room, 'spec', '观棋').ok).toBe(true)
    expect(room.seats.filter((slot) => slot !== null).length).toBe(4)
    expect(room.spectators.length).toBe(1)

    const snapshot = buildSnapshot(room, null)
    expect(snapshot.you).toBeNull()
    expect(snapshot.spectators[0]?.name).toBe('观棋')
    expect(snapshot.game).not.toBeNull()
    for (const [nodeId, piece] of Object.entries(room.game!.board)) {
      if (!piece) continue
      const expected = piece.type === 'flag' && piece.owner === 1 ? 'flag' : HIDDEN_PIECE_TYPE
      expect(snapshot.game!.board[nodeId]?.type).toBe(expected)
    }
    for (const seat of [0, 1, 2, 3] as const) {
      expect(Object.values(snapshot.layouts[seat])).toContain(HIDDEN_PIECE_TYPE)
      expect(Object.values(snapshot.layouts[seat]).every((type) => type === HIDDEN_PIECE_TYPE)).toBe(true)
    }
  })

  it('双明旁观者同样不获得座位明牌，全明旁观保持完整棋盘', () => {
    const partner = createReadyRoom('partner')
    const partnerSnapshot = buildSnapshot(partner, null)
    for (const piece of Object.values(partnerSnapshot.game!.board)) {
      if (piece) expect(piece.type).toBe(HIDDEN_PIECE_TYPE)
    }

    const open = createReadyRoom('open')
    const openSnapshot = buildSnapshot(open, null)
    for (const [nodeId, piece] of Object.entries(open.game!.board)) {
      if (piece) expect(openSnapshot.game!.board[nodeId]?.type).toBe(piece.type)
    }
  })

  it('结算后旁观者恢复完整棋盘、阵型与回放', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 1
    room.timeline = [room.game!]
    const snapshot = buildSnapshot(room, null)
    for (const [nodeId, piece] of Object.entries(room.game!.board)) {
      if (piece) expect(snapshot.game!.board[nodeId]?.type).toBe(piece.type)
    }
    expect(snapshot.layouts).toEqual(room.layouts)
    expect(snapshot.timeline).toEqual(room.timeline)
  })

  it('满员时同一连接换新令牌可复用原座位并保留房主与积分（SRV-02 补充）', () => {
    const room = createRoom('TEST', TOKENS[0], NAMES[0], 'dark')
    for (let seat = 1; seat < 4; seat += 1) {
      expect(joinRoom(room, TOKENS[seat], NAMES[seat]).ok).toBe(true)
    }
    const result = joinRoom(room, 'new-host-token', NAMES[0], 0)
    expect(result).toEqual({ ok: true, seat: 0 })
    expect(seatOfToken(room, 'new-host-token')).toBe(0)
    expect(seatOfToken(room, TOKENS[0])).toBeNull()
    expect(room.hostToken).toBe('new-host-token')
    expect(room.seats.filter((slot) => slot !== null)).toHaveLength(4)
  })

  it('非满员房间同一连接换新令牌优先复用原座位，不跳到空位破坏对位（F-2）', () => {
    const room = createRoom('TEST', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    const result = joinRoom(room, 'reenter-host', NAMES[0], 0)
    expect(result).toEqual({ ok: true, seat: 0 })
    expect(seatOfToken(room, 'reenter-host')).toBe(0)
    expect(seatOfToken(room, TOKENS[0])).toBeNull()
    expect(room.seats[1]?.token).toBe(TOKENS[1])
    expect(room.seats[2]).toBeNull()
    expect(room.seats[3]).toBeNull()
  })

  it('满员在线旁观时同一连接换新旁观令牌复用原槽位，不再报旁观人数已满（F-1）', () => {
    const room = createReadyRoom()
    for (let index = 0; index < 8; index += 1) {
      expect(joinSpectator(room, `sp${index}`, `观${index}`).ok).toBe(true)
    }
    const result = joinSpectator(room, 'sp0-new', '观0', 'sp0')
    expect(result).toEqual({ ok: true })
    expect(room.spectators).toHaveLength(8)
    expect(room.spectators.some((slot) => slot.token === 'sp0')).toBe(false)
    expect(room.spectators.some((slot) => slot.token === 'sp0-new' && slot.connected)).toBe(true)
  })

  it('旁观名额只统计在线旁观者，满员时回收最久离线槽位（SRV-07）', () => {
    const room = createReadyRoom()
    for (let index = 0; index < 8; index += 1) {
      expect(joinSpectator(room, `sp${index}`, `观${index}`).ok).toBe(true)
    }
    // 8 名旁观者全部掉线后，名额不应被永久占用；按离线时间回收最久离线的槽位而非数组顺序
    for (let index = 0; index < 8; index += 1) {
      markSpectatorConnected(room, `sp${index}`, false)
      room.spectators[index].disconnectedAt = 1000 + index
    }
    room.spectators[7].disconnectedAt = 500
    expect(joinSpectator(room, 'sp-new', '新旁观').ok).toBe(true)
    expect(room.spectators).toHaveLength(8)
    expect(room.spectators.some((slot) => slot.token === 'sp7')).toBe(false)
    expect(room.spectators.some((slot) => slot.token === 'sp0')).toBe(true)
    expect(room.spectators.some((slot) => slot.token === 'sp-new')).toBe(true)
  })

  it('旁观令牌支持掉线重连，离开后从旁观列表移除', () => {
    const room = createReadyRoom()
    expect(joinSpectator(room, 'spec', '观棋').ok).toBe(true)
    expect(joinSpectator(room, 'spec', '观棋').ok).toBe(true)
    expect(room.spectators.length).toBe(1)

    markSpectatorConnected(room, 'spec', false)
    expect(buildSnapshot(room, 0).spectators[0]?.connected).toBe(false)
    expect(room.spectators[0]?.disconnectedAt).toBeTypeOf('number')
    markSpectatorConnected(room, 'spec', true)
    expect(buildSnapshot(room, 0).spectators[0]?.connected).toBe(true)
    expect(room.spectators[0]?.disconnectedAt).toBeUndefined()

    removeSpectator(room, 'spec')
    expect(room.spectators.length).toBe(0)
  })

  it('玩家与旁观者都能聊天，内容随快照下发并限制长度', () => {
    const room = createReadyRoom()
    expect(joinSpectator(room, 'spec', '观棋').ok).toBe(true)
    expect(sendChat(room, TOKENS[1], '  大家好  ')).toBeNull()
    expect(sendChat(room, 'spec', '我来旁观')).toBeNull()
    expect(sendChat(room, 'outsider', '不在房间')).toBe('你不在房间中')
    expect(sendChat(room, TOKENS[1], '   ')).toBe('聊天内容不能为空')

    const chat = buildSnapshot(room, 0).chat
    expect(chat).toHaveLength(2)
    expect(chat[0]).toMatchObject({ seat: 1, name: NAMES[1], text: '大家好' })
    expect(chat[1]).toMatchObject({ seat: null, name: '观棋', text: '我来旁观' })

    expect(sendChat(room, TOKENS[1], 'x'.repeat(300))).toBeNull()
    expect(room.chat[room.chat.length - 1]?.text.length).toBe(200)
  })
})

describe('主动退出房间', () => {
  it('对局中退出视为逃跑，结算与布阵阶段退出释放座位并减少人数', () => {
    const room = createReadyRoom()
    // 对局进行中主动退出：本局立即结束，座位释放
    leaveRoom(room, TOKENS[1])
    expect(room.status).toBe('end')
    expect(room.seats[1]).toBeNull()
    expect(summarizeRoom(room).players).toBe(3)

    room.replaying[0] = true
    leaveRoom(room, TOKENS[0])
    expect(room.seats[0]).toBeNull()
    expect(room.replaying[0]).toBe(false)
    expect(summarizeRoom(room).players).toBe(2)

    const setupRoom = createRoom('SETUP', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(setupRoom, TOKENS[1], NAMES[1]).ok).toBe(true)
    leaveRoom(setupRoom, TOKENS[1])
    expect(setupRoom.seats[1]).toBeNull()
    expect(summarizeRoom(setupRoom).players).toBe(1)
  })

  it('双人局对方逃跑判我方胜，并结束对局', () => {
    const room = createRoom('DUEL', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    expect(requestSwap(room, TOKENS[1], 2)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[2])).toBeNull()
    expect(room.status).toBe('play')
    expect(room.duel).toBe(true)
    const move = getAllLegalMoves(room.game!, 0)[0]!
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()

    leaveRoom(room, TOKENS[1])
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(0)
    expect(room.scores?.[2]).toBe(-1)
    expect(room.seats[2]).toBeNull()
    // 结算快照保留本局全部参战方与逃跑方扣分，供结算表展示完整名单
    expect(room.matchParticipants).toEqual([
      { seat: 0, name: NAMES[0] },
      { seat: 2, name: NAMES[1] },
    ])
    const snapshot = buildSnapshot(room, 0)
    expect(snapshot.matchParticipants).toEqual(room.matchParticipants)
    expect(snapshot.scores?.[2]).toBe(-1)
    // 重启恢复：逃跑后座位已释放，仍应依据开局名单 / 初始布阵正确重建复盘时间线
    const restored = JSON.parse(JSON.stringify(room)) as typeof room
    restored.timeline = []
    expect(normalizeRestoredRoom(restored)).toBe(true)
    expect(restored.timeline.length).toBeGreaterThan(1)
    expect(restored.timeline[restored.timeline.length - 1]?.winner).toBe(0)
    expect(restored.logs.some((line) => line.includes('复盘时间线重建失败'))).toBe(false)
    // 兼容缺少 matchParticipants 的旧快照：回退按初始布阵还原参战座位
    const legacy = JSON.parse(JSON.stringify(room)) as typeof room
    legacy.timeline = []
    legacy.matchParticipants = undefined as unknown as typeof legacy.matchParticipants
    expect(normalizeRestoredRoom(legacy)).toBe(true)
    expect(legacy.timeline.length).toBeGreaterThan(1)
    expect(legacy.logs.some((line) => line.includes('复盘时间线重建失败'))).toBe(false)
  })

  it('四人局中逃跑者队友已出局时判对方胜', () => {
    const room = createReadyRoom()
    // 通过真实投降让座位 1 出局，再由其队友座位 3 逃跑。
    playLegalMoves(room, 20)
    expect(roomPass(room, TOKENS[0], 'skip')).toBeNull()
    expect(roomSurrender(room, TOKENS[1])).toBeNull()
    leaveRoom(room, TOKENS[3])
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(0)
    expect(room.scores?.[1]).toBe(-2)
    expect(room.scores?.[3]).toBe(-2)
    expect(room.seats[3]).toBeNull()
  })

  it('已出局玩家对局中离开只释放座位，对局继续（BUG-R2）', () => {
    const room = createReadyRoom()
    playLegalMoves(room, 20)
    // 让座位 1 正常出局（投降）
    room.game!.turn = 1
    expect(roomSurrender(room, TOKENS[1])).toBeNull()
    expect(room.game?.eliminated[1]).toBe(true)
    const statusBefore = room.status
    const winnerBefore = room.game?.winner
    // 已出局玩家离开：不触发逃跑结算，对局继续
    leaveRoom(room, TOKENS[1])
    expect(room.status).toBe(statusBefore)
    expect(room.game?.winner).toBe(winnerBefore)
    expect(room.seats[1]).toBeNull()
    expect(room.scoreNote).toBeNull()
    expect(room.logs.some((line) => line.includes('逃跑'))).toBe(false)
  })

  it('四人局双方队友都未出局时逃跑，双方不计分', () => {
    const room = createReadyRoom()
    leaveRoom(room, TOKENS[3])
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe('draw')
    expect(room.scoreNote).toBe('有人逃跑，双方不计分')
    expect(Object.values(room.scores ?? {}).every((score) => score === 0)).toBe(true)
    expect(room.seats[3]).toBeNull()
    // 逃跑结算的日志 / 复盘事件与 scoreNote 一致，不先写和棋再后置覆盖（SRV-13）
    expect(room.logs).toContain('有人逃跑，双方不计分')
    expect(room.replayEvents.some((event) => event.text === '有人逃跑，双方不计分')).toBe(true)
  })

  it('和棋结算日志包含「本局和棋」但不重复「和棋」措辞（SRV-13）', () => {
    const room = createReadyRoom()
    expect(requestRoomDraw(room, TOKENS[0])).toBeNull()
    expect(voteRoomDraw(room, TOKENS[1], true)).toBeNull()
    expect(voteRoomDraw(room, TOKENS[2], true)).toBeNull()
    expect(voteRoomDraw(room, TOKENS[3], true)).toBeNull()
    expect(room.game?.winner).toBe('draw')
    expect(room.scoreNote).toBe('和棋，双方不计分')
    expect(room.logs).toContain('本局和棋，双方不计分')
    expect(room.logs.some((line) => line.includes('本局和棋。和棋'))).toBe(false)
  })

  it('高分玩家对手中有低分玩家时，胜方不增加积分', () => {
    const room = createRoom('RATE', TOKENS[0], NAMES[0], 'open')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    expect(requestSwap(room, TOKENS[1], 2)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[2])).toBeNull()
    expect(room.duel).toBe(true)

    playLegalMoves(room, 50)
    expect(roomPass(room, TOKENS[0], 'skip')).toBeNull()
    room.seats[0]!.score = 60
    room.seats[2]!.score = 10
    // 低分对手投降，高分胜方本应 +2，但触发高分保护
    expect(roomSurrender(room, TOKENS[1])).toBeNull()
    expect(room.game?.winner).toBe(0)
    expect(room.scores?.[0]).toBe(0)
    expect(room.scores?.[2]).toBe(-1)
    expect(room.seats[0]!.score).toBe(60)
  })

  it('结算阶段仅剩三人时不进入布阵阶段，等待第四人加入', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    expect(restartRoom(room, TOKENS[0])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
    expect(restartRoom(room, TOKENS[3])).toBeNull()
    expect(room.status).toBe('end')
    // 唯一未准备的玩家退出，剩余在线玩家为 3 人，无法开局，停留在结算阶段
    leaveRoom(room, TOKENS[1])
    expect(room.seats[1]).toBeNull()
    expect(room.status).toBe('end')
    // 第四人补位并准备后，四人才齐备进入新局
    expect(joinRoom(room, 'late', '后来者').ok).toBe(true)
    expect(restartRoom(room, 'late')).toBeNull()
    expect(room.status).toBe('setup')
    expect(room.restartVotes).toEqual({ 0: false, 1: false, 2: false, 3: false })
  })

  it('对局结束后的空位可以加入，对局进行中不能中途加入', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    leaveRoom(room, TOKENS[3])
    expect(joinRoom(room, 'late', '后来者').ok).toBe(true)
    expect(room.seats[3]?.name).toBe('后来者')

    room.seats[2] = null
    room.status = 'play'
    expect(joinRoom(room, 'late2', '路人').ok).toBe(false)
  })
})

describe('布阵阶段的阵型可见性', () => {
  it('完成调度不向其他玩家展示真实棋种，取消后撤下，开局后才按全明展示', () => {
    const room = createRoom('OPEN', TOKENS[0], NAMES[0], 'open')
    for (let seat = 1; seat < 4; seat += 1) {
      expect(joinRoom(room, TOKENS[seat], NAMES[seat]).ok).toBe(true)
    }
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()

    // 自己看到真实阵型，便于继续调整
    expect(buildSnapshot(room, 0).layouts[0]).toEqual(layouts[0])
    // 其他玩家与旁观者只看到翻面占位
    const otherView = buildSnapshot(room, 1).layouts[0]
    expect(Object.keys(otherView).sort()).toEqual(Object.keys(layouts[0]).sort())
    expect(Object.values(otherView).every((type) => type === HIDDEN_PIECE_TYPE)).toBe(true)
    const spectatorView = buildSnapshot(room, null).layouts[0]
    expect(Object.values(spectatorView).every((type) => type === HIDDEN_PIECE_TYPE)).toBe(true)

    // 取消调度后棋盘上撤下该家棋子
    expect(cancelLayout(room, TOKENS[0])).toBeNull()
    expect(buildSnapshot(room, 1).layouts[0]).toEqual({})

    // 重新提交并开局后，全明模式展示真实棋种
    for (let seat = 0; seat < 4; seat += 1) {
      expect(submitLayout(room, TOKENS[seat], layouts[seat as Seat])).toBeNull()
    }
    expect(room.status).toBe('play')
    expect(buildSnapshot(room, 1).layouts[0]).toEqual(layouts[0])
  })

  it('旁观者与后加入玩家也能拿到完整的跳过超时求和复盘事件', () => {
    const room = createReadyRoom()
    room.game!.turn = 0
    expect(roomPass(room, TOKENS[0], 'skip')).toBeNull()
    // 请求求和：任意一家拒绝即关闭请求并恢复回合计时
    expect(requestRoomDraw(room, TOKENS[1])).toBeNull()
    expect(voteRoomDraw(room, TOKENS[0], false)).toBeNull()
    expect(room.drawRequester).toBeNull()
    // 超时跳过并推进到新步骤
    room.deadline = Date.now() - 1
    expect(timeoutRoom(room)).toBe(true)
    // 结束对局，便于后加入玩家拿到完整时间线与复盘事件
    room.game!.moveCount = 20
    room.game!.turn = 1
    expect(roomSurrender(room, TOKENS[1])).toBeNull()
    room.game!.turn = 3
    expect(roomSurrender(room, TOKENS[3])).toBeNull()
    expect(room.status).toBe('end')

    const spectator = buildSnapshot(room, null)
    const skipEvent = spectator.replayEvents.find((event) => event.text.includes('选择跳过'))
    expect(skipEvent?.step).toBe(1)
    expect(spectator.replayEvents.some((event) => event.text.includes('请求求和'))).toBe(true)
    expect(spectator.replayEvents.some((event) => event.text.includes('求和请求被拒绝'))).toBe(true)
    const timeoutEvent = spectator.replayEvents.find((event) => event.text.includes('超时未行动'))
    expect(timeoutEvent?.step).toBe(2)
    expect(spectator.replayEvents.some((event) => event.text.includes('投降'))).toBe(true)

    // 结算后空位可以加入新玩家，同样能获取完整复盘事件与对应步号
    leaveRoom(room, TOKENS[0])
    const late = joinRoom(room, 'late', '后来者')
    expect(late.ok).toBe(true)
    const lateSnapshot = late.ok ? buildSnapshot(room, late.seat) : null
    expect(lateSnapshot?.timeline?.length).toBeGreaterThan(1)
    expect(lateSnapshot?.replayEvents).toEqual(room.replayEvents)
    expect(lateSnapshot?.replayEvents.every((event) => event.step < (lateSnapshot.timeline?.length ?? 0))).toBe(true)
  })

  it('准备新局后未完成调度玩家的保留阵型不会展示给其他人与旁观者', () => {
    const room = createReadyRoom()
    room.status = 'end'
    for (const token of TOKENS) {
      expect(restartRoom(room, token)).toBeNull()
    }
    expect(room.status).toBe('setup')
    expect(room.confirmed).toEqual({ 0: false, 1: false, 2: false, 3: false })

    // 本人仍可看到保留的上一局阵型，其他人的保留阵型在重新确认前隐藏
    expect(Object.keys(buildSnapshot(room, 0).layouts[0]).length).toBeGreaterThan(0)
    expect(buildSnapshot(room, 1).layouts[0]).toEqual({})
    expect(buildSnapshot(room, null).layouts[0]).toEqual({})

    // 完成调度后其他玩家才看到该家的翻面占位
    expect(submitLayout(room, TOKENS[0], room.layouts[0])).toBeNull()
    const otherView = buildSnapshot(room, 1).layouts[0]
    expect(Object.keys(otherView).length).toBeGreaterThan(0)
    expect(Object.values(otherView).every((type) => type === HIDDEN_PIECE_TYPE)).toBe(true)
    expect(buildSnapshot(room, null).layouts[0]).toEqual(otherView)
  })
})

describe('断线托管与安全校验', () => {
  it('当前行动玩家掉线后回合延长到 60 秒，重连后恢复 30 秒', () => {
    const room = createReadyRoom()
    room.game!.turn = 0
    room.deadline = Date.now() + 5_000
    markConnected(room, TOKENS[0], false)
    expect((room.deadline as number) - Date.now()).toBeGreaterThan(DISCONNECT_TURN_MS - 2_000)
    markReconnected(room, 0)
    expect((room.deadline as number) - Date.now()).toBeLessThanOrEqual(30_000)
    expect((room.deadline as number) - Date.now()).toBeGreaterThan(25_000)
  })

  it('队友可为掉线玩家开启 AI 代管，敌方不能；代管可自动行棋', () => {
    const room = createReadyRoom()
    room.game!.turn = 0
    markConnected(room, TOKENS[0], false)
    expect(setTakeover(room, TOKENS[1], 0, true)).toBe('只有队友可以决定是否开启 AI 代管')
    expect(setTakeover(room, TOKENS[2], 0, true)).toBeNull()
    expect(room.takeover[0]).toBe(true)
    const before = room.game!.moveCount
    const move = getAllLegalMoves(room.game!, 0)[0]!
    expect(applyTakeoverMove(room, move)).toBe(true)
    expect(room.game!.moveCount).toBeGreaterThan(before)
    markReconnected(room, 0)
    expect(room.takeover[0]).toBe(false)
  })

  it('局面、操作序号或代管状态变化后拒绝过期 Worker 结果', () => {
    const room = createReadyRoom()
    const game = room.game!
    const gameVersion = room.actionLog.length
    markConnected(room, TOKENS[0], false)
    expect(setTakeover(room, TOKENS[2], 0, true)).toBeNull()
    expect(isTakeoverResultCurrent(room, game, 0, gameVersion)).toBe(true)

    room.game = { ...game, moveCount: game.moveCount + 1 }
    expect(isTakeoverResultCurrent(room, game, 0, gameVersion)).toBe(false)
    room.game = game
    room.actionLog.push({ kind: 'pass', seat: 1 })
    expect(isTakeoverResultCurrent(room, game, 0, gameVersion)).toBe(false)
    room.actionLog.pop()
    markReconnected(room, 0)
    expect(isTakeoverResultCurrent(room, game, 0, gameVersion)).toBe(false)
  })

  it('双人局由敌方决定是否开启 AI 代管', () => {
    const room = createRoom('TAKE', TOKENS[0], NAMES[0], 'dark')
    expect(joinRoom(room, TOKENS[1], NAMES[1]).ok).toBe(true)
    expect(requestSwap(room, TOKENS[1], 2)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, TOKENS[0], layouts[0])).toBeNull()
    expect(submitLayout(room, TOKENS[1], layouts[2])).toBeNull()
    expect(room.duel).toBe(true)
    markConnected(room, TOKENS[0], false)
    expect(setTakeover(room, TOKENS[1], 0, true)).toBeNull()
    expect(room.takeover[0]).toBe(true)
  })

  it('在线连接重复重入不续期回合、不重复记重连事件（SRV-03）', () => {
    const room = createReadyRoom()
    room.game!.turn = 0
    room.deadline = Date.now() + 5_000
    // 原本仍在线，再次命中同一座位：不续期、不写「已重连」事件
    markReconnected(room, 0, true)
    expect((room.deadline as number) - Date.now()).toBeLessThan(10_000)
    expect(room.logs.some((line) => line.includes('已重连，交还操作权'))).toBe(false)
    // 真正掉线后重连才续期并记录事件
    markConnected(room, TOKENS[0], false)
    markReconnected(room, 0, false)
    expect((room.deadline as number) - Date.now()).toBeGreaterThan(25_000)
    expect(room.logs.some((line) => line.includes('已重连，交还操作权'))).toBe(true)
  })

  it('令牌轮换落盘失败时可回滚到旧令牌与积分归属（SRV-12）', () => {
    const room = createRoom('ROTB', 'old', '甲', 'dark')
    const rotation = rotateRoomTokens(room)
    const next = room.seats[0]!.token
    expect(next).not.toBe('old')
    expect(seatOfToken(room, next)).toBe(0)
    rollbackTokenRotation(room, rotation)
    expect(room.seats[0]!.token).toBe('old')
    expect(seatOfToken(room, next)).toBeNull()
  })

  it('对局开始与重连会轮换令牌，旧令牌立即失效', () => {
    const room = createReadyRoom()
    const oldZero = room.seats[0]!.token
    const rotation = rotateRoomTokens(room)
    expect(rotation.get(oldZero)).not.toBe(oldZero)
    expect(seatOfToken(room, oldZero)).toBeNull()
    expect(room.seats[0]!.token).toBe(rotation.get(oldZero))
    expect(room.hostToken).toBe(room.seats[0]!.token)

    const oldReconnect = room.seats[2]!.token
    const next = rotateSeatToken(room, 2)
    expect(next).not.toBe(oldReconnect)
    expect(seatOfToken(room, oldReconnect)).toBeNull()
    expect(seatOfToken(room, next)).toBe(2)
  })

  it('结算回放校验能发现棋盘状态被篡改', () => {
    const room = createReadyRoom()
    const move = getAllLegalMoves(room.game!, 0)[0]
    expect(move).toBeTruthy()
    expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()
    expect(verifyRoomReplay(room)).toBeNull()

    const ownNode = Object.keys(room.game!.board).find(
      (nodeId) => room.game!.board[nodeId]?.owner === 0,
    )
    expect(ownNode).toBeTruthy()
    const piece = room.game!.board[ownNode as string]!
    // 随机阵型中该位置可能本来就是炸弹，必须换成不同棋种才能验证篡改检测
    const tamperedType = piece.type === 'bomb' ? 'companyCommander' : 'bomb'
    room.game!.board[ownNode as string] = { ...piece, type: tamperedType }
    expect(verifyRoomReplay(room)).not.toBeNull()
  })

  it('回放校验拒绝错误行动方和非法着法', () => {
    const wrongTurn = createReadyRoom()
    const otherMove = getAllLegalMoves(wrongTurn.game!, 1)[0]
    wrongTurn.actionLog.push({
      kind: 'move',
      seat: 1,
      from: otherMove.from,
      to: otherMove.to,
    })
    expect(verifyRoomReplay(wrongTurn)).toContain('行动方')

    const illegal = createReadyRoom()
    const move = getAllLegalMoves(illegal.game!, 0)[0]
    illegal.actionLog.push({ kind: 'move', seat: 0, from: move.from, to: 'not-a-node' })
    expect(verifyRoomReplay(illegal)).toContain('非法着法')
  })

  it('走子导致敌方无棋可走自动出局时写入战报与复盘事件', () => {
    const room = createReadyRoom('open')
    const game = room.game!
    // 从当前合法着法中挑选一条可用大子吃掉敌方唯一机动棋子的走法
    const candidates = getAllLegalMoves(game, 0)
    let chosen: { from: string; to: string } | null = null
    for (const candidate of candidates) {
      const testGame = JSON.parse(JSON.stringify(game)) as typeof game
      for (const nodeId of Object.keys(testGame.board)) {
        const piece = testGame.board[nodeId]
        if (piece?.owner === 1) testGame.board[nodeId] = null
      }
      testGame.board[candidate.to] = { id: 'last-movable', type: 'platoonCommander', owner: 1 }
      testGame.board[candidate.from] = { id: 'attacker', type: 'armyCommander', owner: 0 }
      if (!getAllLegalMoves(testGame, 0).some((move) => move.from === candidate.from && move.to === candidate.to)) {
        continue
      }
      chosen = { from: candidate.from, to: candidate.to }
      break
    }
    expect(chosen).toBeTruthy()
    for (const nodeId of Object.keys(room.game!.board)) {
      const piece = room.game!.board[nodeId]
      if (piece?.owner === 1) room.game!.board[nodeId] = null
    }
    room.game!.board[chosen!.to] = { id: 'last-movable', type: 'platoonCommander', owner: 1 }
    room.game!.board[chosen!.from] = { id: 'attacker', type: 'armyCommander', owner: 0 }
    room.game!.turn = 0
    const beforeLogs = room.logs.length
    const beforeEvents = room.replayEvents.length
    expect(roomMove(room, TOKENS[0], chosen!.from, chosen!.to)).toBeNull()
    expect(room.game?.eliminated[1]).toBe(true)
    expect(room.logs.slice(beforeLogs)).toContain(`${NAMES[1]} 出局`)
    expect(room.replayEvents.slice(beforeEvents)).toContainEqual(
      expect.objectContaining({ step: 1, text: `${NAMES[1]} 出局`, seat: 1, kind: 'eliminate' }),
    )
  })

  it('回放校验覆盖步数、无吃子计数、回合、亮旗、出局与胜负', () => {
    const cases: Array<(room: ReturnType<typeof createReadyRoom>) => void> = [
      (room) => { room.game!.moveCount += 1 },
      (room) => { room.game!.noCaptureMoves += 1 },
      (room) => { room.game!.turn = ((room.game!.turn + 1) % 4) as Seat },
      (room) => { room.game!.revealedFlags[0] = !room.game!.revealedFlags[0] },
      (room) => { room.game!.eliminated[3] = !room.game!.eliminated[3] },
      (room) => { room.game!.winner = 'draw' },
    ]
    for (const tamper of cases) {
      const room = createReadyRoom()
      const move = getAllLegalMoves(room.game!, 0)[0]
      expect(roomMove(room, TOKENS[0], move.from, move.to)).toBeNull()
      expect(verifyRoomReplay(room)).toBeNull()
      tamper(room)
      expect(verifyRoomReplay(room)).not.toBeNull()
    }
  })
})

describe('R5B 服务端恢复校验与文本截断', () => {
  it('play / end 房间的损坏 game 在恢复阶段被拒绝，setup 房间残留 game 被清空', () => {
    const playRoom = createReadyRoom('dark')
    const malformed = JSON.parse(JSON.stringify(playRoom)) as typeof playRoom
    malformed.game = {} as typeof malformed.game
    expect(normalizeRestoredRoom(malformed)).toBe(false)

    const setupRoom = createRoom('SETUPG', TOKENS[0], NAMES[0], 'dark')
    const stray = JSON.parse(JSON.stringify(setupRoom)) as typeof setupRoom
    stray.game = {} as typeof stray.game
    expect(normalizeRestoredRoom(stray)).toBe(true)
    expect(stray.game).toBeNull()
    expect(() => buildSnapshot(stray, 0, TOKENS[0])).not.toThrow()
  })

  it('操作序列损坏导致时间线重建失败时拒绝整条恢复记录', () => {
    const room = createReadyRoom()
    room.actionLog.push({ kind: 'move', seat: 0, from: '__bad__', to: '__bad__' })
    const restored = JSON.parse(JSON.stringify(room)) as typeof room
    expect(normalizeRestoredRoom(restored)).toBe(false)
  })

  it('昵称与聊天按字素截断且不产生孤立代理项', () => {
    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/
    const room = createRoom('EMOJI', TOKENS[0], NAMES[0], 'dark')
    const source = 'a😀😀😀😀'
    expect(renameSeat(room, TOKENS[0], source)).toBeNull()
    expect(room.seats[0]?.name).toBe(source)
    expect(room.seats[0]?.name).not.toMatch(loneSurrogate)

    const eight = '😀'.repeat(8)
    expect(renameSeat(room, TOKENS[0], eight)).toBeNull()
    expect(room.seats[0]?.name).toBe(eight)

    const nine = '😀'.repeat(9)
    expect(renameSeat(room, TOKENS[0], nine)).toBeNull()
    expect(room.seats[0]?.name).toBe(eight)
    expect(room.seats[0]?.name).not.toMatch(loneSurrogate)

    const family = '👨‍👩‍👧‍👦'
    const longChat = family.repeat(201)
    expect(sendChat(room, TOKENS[0], longChat)).toBeNull()
    const lastChat = room.chat[room.chat.length - 1]?.text ?? ''
    expect(lastChat).toBe(family.repeat(200))
    expect(lastChat).not.toMatch(loneSurrogate)
  })
})

describe('R5B-06 结算准备阶段掉线重连后可触发下一局', () => {
  it('双方在线且均已准备后重连 / 重复准备请求不再卡在 end', () => {
    const room = createRoom('R5BRM', 't0', '甲', 'dark')
    expect(joinRoom(room, 't1', '乙').ok).toBe(true)
    expect(requestSwap(room, 't1', 2)).toBeNull()
    const layouts = createRandomLayouts()
    expect(submitLayout(room, 't0', layouts[0])).toBeNull()
    expect(submitLayout(room, 't1', layouts[2])).toBeNull()
    expect(room.status).toBe('play')
    expect(room.duel).toBe(true)

    room.status = 'end'
    room.game!.winner = 0
    room.deadline = null

    expect(restartRoom(room, 't0')).toBeNull()
    markConnected(room, 't0', false)
    expect(room.status).toBe('end')

    expect(restartRoom(room, 't1')).toBeNull()
    expect(room.status).toBe('end')

    markReconnected(room, 0, false)
    expect(room.seats[0]?.connected).toBe(true)
    expect(room.seats[2]?.connected).toBe(true)
    expect(room.status).toBe('setup')

    // 已进入布阵后重复准备请求为幂等无副作用
    expect(restartRoom(room, 't0')).toBe('当前已经在布阵阶段')
    expect(restartRoom(room, 't1')).toBe('当前已经在布阵阶段')
    expect(room.status).toBe('setup')
  })

  it('释放掉线房主座位后房主权限移交给在线玩家', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    markConnected(room, TOKENS[0], false)
    expect(restartRoom(room, TOKENS[1])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
    expect(restartRoom(room, TOKENS[3])).toBeNull()
    expect(room.seats[0]).toBeNull()
    expect(room.status).toBe('end')
    expect(seatOfToken(room, room.hostToken)).not.toBeNull()
    expect(room.seats[seatOfToken(room, room.hostToken)!]?.connected).toBe(true)
  })
})
