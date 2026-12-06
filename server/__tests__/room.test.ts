import { describe, expect, it } from 'vitest'
import { createGame } from '../../src/game/engine'
import { HIDDEN_PIECE_TYPE, maskGameFor, maskLayoutFor } from '../../src/game/mask'
import { getAllLegalMoves } from '../../src/game/moves'
import { createRandomLayouts } from '../../src/game/setup'
import type { Seat } from '../../src/game/types'
import {
  buildSnapshot,
  cancelLayout,
  createRoom,
  joinRoom,
  markConnected,
  renameSeat,
  requestRoomDraw,
  requestSwap,
  respondSwap,
  restartRoom,
  roomMove,
  roomPass,
  roomSurrender,
  setReplayStatus,
  submitLayout,
  timeoutRoom,
  voteRoomDraw,
} from '../room'

const TOKENS = ['t0', 't1', 't2', 't3']
const NAMES = ['甲', '乙', '丙', '丁']

const createReadyRoom = () => {
  const room = createRoom('TEST', TOKENS[0], NAMES[0], 'dark')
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
    }
    const masked = maskGameFor(game, 0, 'dark')
    expect(masked.record?.pieceType).toBe(HIDDEN_PIECE_TYPE)
    expect(masked.record?.capturedType).toBeNull()
  })

  it('布阵阶段隐藏其他家的阵型', () => {
    const layouts = createRandomLayouts()
    const masked = maskLayoutFor(layouts[1], 1, 0, 'dark')
    for (const type of Object.values(masked)) {
      expect(type).toBe(HIDDEN_PIECE_TYPE)
    }
    expect(Object.keys(masked).sort()).toEqual(Object.keys(layouts[1]).sort())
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
    expect(roomSurrender(room, TOKENS[0])).toBeNull()
    expect(room.game?.eliminated[0]).toBe(true)
    expect(room.status).toBe('play')
    room.game!.turn = 2
    expect(roomSurrender(room, TOKENS[2])).toBeNull()
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(1)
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
    expect(room.game?.eliminated[1]).toBe(true)
    expect(room.game?.eliminated[3]).toBe(true)
    expect(room.game?.turn).toBe(0)
    expect(buildSnapshot(room, 0).duel).toBe(true)

    // 甲投降后乙获胜；空位不计分
    expect(roomSurrender(room, TOKENS[0])).toBeNull()
    expect(room.status).toBe('end')
    expect(room.game?.winner).toBe(1)
    expect(room.scores).toEqual({ 0: -2, 1: 0, 2: 0, 3: 0 })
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

  it('掉线玩家不阻塞新局准备', () => {
    const room = createReadyRoom()
    room.status = 'end'
    room.game!.winner = 0
    markConnected(room, TOKENS[3], false)
    expect(restartRoom(room, TOKENS[0])).toBeNull()
    expect(restartRoom(room, TOKENS[1])).toBeNull()
    expect(restartRoom(room, TOKENS[2])).toBeNull()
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
})
