// 单机 AI 可调权重与搜索参数：默认值保持现有对局强度，离线自对弈可传入候选配置做对比
export interface AiTuning {
  // 开局知识库权重
  openingWeight: number
  // 残局知识库权重
  endgameKnowledgeWeight: number
  // 工兵排雷 / 炸弹换子等战术偏好权重
  tacticalWeight: number
  // 对手风格建模修正权重
  styleWeight: number
  // 极小残局精确搜索的棋子上限
  endgameSearchMaxPieces: number
  // 残局启发式 / 浅层搜索采样与候选数量
  endgameHeuristicSamples: number
  endgameShallowSamples: number
  endgameShallowTopMoves: number
  endgameShallowReplies: number
  // 吃子静态搜索深度（普通 / 残局）
  quiescenceDepth: number
  quiescenceEndgameDepth: number
  // PUCT / MCTS 搜索参数
  mctsC: number
  mctsDepth: number
  mctsEndgameDepth: number
  mctsWorlds: number
  mctsEndgameWorlds: number
  mctsMaxIterations: number
}

export const DEFAULT_AI_TUNING: AiTuning = {
  openingWeight: 1,
  endgameKnowledgeWeight: 1,
  tacticalWeight: 1,
  styleWeight: 1,
  endgameSearchMaxPieces: 10,
  endgameHeuristicSamples: 12,
  endgameShallowSamples: 8,
  endgameShallowTopMoves: 10,
  endgameShallowReplies: 5,
  quiescenceDepth: 4,
  quiescenceEndgameDepth: 6,
  mctsC: 80,
  mctsDepth: 6,
  mctsEndgameDepth: 8,
  mctsWorlds: 8,
  mctsEndgameWorlds: 12,
  mctsMaxIterations: 4000,
}

export const resolveTuning = (overrides?: Partial<AiTuning>): AiTuning => ({
  ...DEFAULT_AI_TUNING,
  ...overrides,
})

// 知识规则分组：用于规则归类、分组上限与后续分项调参
export type KnowledgeCategory =
  | 'attack'
  | 'defense'
  | 'mobility'
  | 'coordination'
  | 'tempo'
  | 'conversion'

export type KnowledgePhase = 'opening' | 'endgame'

export interface KnowledgeRuleMeta {
  id: string
  description: string
  category: KnowledgeCategory
  phase: KnowledgePhase
  // 规则自身默认权重，便于后续在不改动规则逻辑的情况下调节单条规则强弱
  weight: number
}
