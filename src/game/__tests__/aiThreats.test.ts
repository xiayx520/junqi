import { describe, expect, it } from 'vitest'
import { analyzeThreats } from '../aiThreats'
import { homeNodeId } from '../board'
import { createGame } from '../engine'
import type { GameState, Layout, PieceType, Seat } from '../types'

const emptyLayouts = (): Record<Seat, Layout> => ({ 0: {}, 1: {}, 2: {}, 3: {} })

const stateWith = (entries: Array<[string, PieceType, Seat]>): GameState => {
  const layouts = emptyLayouts()
  for (const [nodeId, type, seat] of entries) layouts[seat][nodeId] = type
  return createGame(layouts)
}

describe('完整威胁图', () => {
  it('识别军旗被直接攻击的致命威胁', () => {
    const flagNode = homeNodeId(0, 0, 1)
    const game = stateWith([
      [flagNode, 'flag', 0],
      [homeNodeId(0, 1, 1), 'commander', 1],
    ])
    const report = analyzeThreats(game, 0, game.board)
    expect(report.flagLoss).toBeGreaterThan(0)
    expect(report.worst?.flag).toBe(true)
    expect(report.worst?.target).toBe(flagNode)
    expect(report.loss).toBeGreaterThan(50_000)
  })

  it('有反吃保护时，威胁损失明显低于无人保护', () => {
    const targetNode = homeNodeId(0, 2, 2)
    const attackerNode = homeNodeId(0, 1, 2)
    const undefended = stateWith([
      [targetNode, 'companyCommander', 0],
      [attackerNode, 'battalionCommander', 1],
    ])
    const defended = stateWith([
      [targetNode, 'companyCommander', 0],
      // 行营中的师长可以反吃落在 targetNode 的敌军营长
      [homeNodeId(0, 3, 2), 'divisionCommander', 0],
      [attackerNode, 'battalionCommander', 1],
    ])

    const openLoss = analyzeThreats(undefended, 0, undefended.board).loss
    const guardedLoss = analyzeThreats(defended, 0, defended.board).loss
    expect(openLoss).toBeGreaterThan(0)
    expect(guardedLoss).toBeLessThan(openLoss)
  })

  it('识别两路分兵威胁，惩罚高于单一威胁', () => {
    const single = stateWith([
      [homeNodeId(0, 2, 4), 'divisionCommander', 0],
      [homeNodeId(0, 1, 4), 'armyCommander', 1],
    ])
    const fork = stateWith([
      [homeNodeId(0, 2, 2), 'commander', 0],
      [homeNodeId(0, 2, 4), 'divisionCommander', 0],
      [homeNodeId(0, 1, 2), 'commander', 1],
      [homeNodeId(0, 1, 4), 'armyCommander', 1],
    ])
    const singleLoss = analyzeThreats(single, 0, single.board).loss
    const forkLoss = analyzeThreats(fork, 0, fork.board).loss
    expect(forkLoss).toBeGreaterThan(singleLoss)
    // 两条威胁来自不同进攻棋子，不能只保留最严重的一条
    expect(analyzeThreats(fork, 0, fork.board).threats.length).toBeGreaterThan(1)
  })
})
