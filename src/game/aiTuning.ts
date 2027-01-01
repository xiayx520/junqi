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
  // 行营位置价值权重（按棋子价值加权）
  campValueWeight: number
  // 守旗棋子 / 军旗防守动态价值权重
  flagDefenseWeight: number
  // 进攻推进与夺旗目标评估权重
  attackObjectiveWeight: number
  // 小权重位置项（工兵可达地雷、拥挤、阻挡、协同与保护）权重
  positionWeight: number
  // 根节点 / 内部节点先验中的静态评估增量权重
  rootEvalPriorWeight: number
  // 根节点先验中的威胁图修正权重
  rootThreatWeight: number
  // 残局知识触发的可移动棋子上限（不计军旗与地雷）
  endgameKnowledgeMaxMovablePieces: number
  // 极小残局精确搜索的棋子上限（按棋盘总棋子数独立判断）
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
  campValueWeight: 1,
  flagDefenseWeight: 1,
  attackObjectiveWeight: 1,
  positionWeight: 1,
  rootEvalPriorWeight: 0.3,
  rootThreatWeight: 1,
  endgameKnowledgeMaxMovablePieces: 20,
  endgameSearchMaxPieces: 14,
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

const resolveWeight = (value: unknown, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return value
}

const resolveCount = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

// 统一校验调参覆盖：非有限值或语义不合理的值回退默认，计数类取整并限制上限，
// 合法自定义值（包括 0 权重、endgameSearchMaxPieces=0 等有意义的 0）原样保留。
export const resolveTuning = (overrides?: Partial<AiTuning>): AiTuning => {
  const base = DEFAULT_AI_TUNING
  const raw = overrides ?? {}
  return {
    openingWeight: resolveWeight(raw.openingWeight, base.openingWeight),
    endgameKnowledgeWeight: resolveWeight(raw.endgameKnowledgeWeight, base.endgameKnowledgeWeight),
    tacticalWeight: resolveWeight(raw.tacticalWeight, base.tacticalWeight),
    styleWeight: resolveWeight(raw.styleWeight, base.styleWeight),
    campValueWeight: resolveWeight(raw.campValueWeight, base.campValueWeight),
    flagDefenseWeight: resolveWeight(raw.flagDefenseWeight, base.flagDefenseWeight),
    attackObjectiveWeight: resolveWeight(raw.attackObjectiveWeight, base.attackObjectiveWeight),
    positionWeight: resolveWeight(raw.positionWeight, base.positionWeight),
    rootEvalPriorWeight: resolveWeight(raw.rootEvalPriorWeight, base.rootEvalPriorWeight),
    rootThreatWeight: resolveWeight(raw.rootThreatWeight, base.rootThreatWeight),
    endgameKnowledgeMaxMovablePieces: resolveCount(
      raw.endgameKnowledgeMaxMovablePieces,
      base.endgameKnowledgeMaxMovablePieces,
      0,
      100,
    ),
    endgameSearchMaxPieces: resolveCount(
      raw.endgameSearchMaxPieces,
      base.endgameSearchMaxPieces,
      0,
      100,
    ),
    endgameHeuristicSamples: resolveCount(
      raw.endgameHeuristicSamples,
      base.endgameHeuristicSamples,
      1,
      200,
    ),
    endgameShallowSamples: resolveCount(
      raw.endgameShallowSamples,
      base.endgameShallowSamples,
      1,
      200,
    ),
    endgameShallowTopMoves: resolveCount(
      raw.endgameShallowTopMoves,
      base.endgameShallowTopMoves,
      1,
      200,
    ),
    endgameShallowReplies: resolveCount(
      raw.endgameShallowReplies,
      base.endgameShallowReplies,
      1,
      200,
    ),
    quiescenceDepth: resolveCount(raw.quiescenceDepth, base.quiescenceDepth, 1, 16),
    quiescenceEndgameDepth: resolveCount(
      raw.quiescenceEndgameDepth,
      base.quiescenceEndgameDepth,
      1,
      16,
    ),
    mctsC: resolveWeight(raw.mctsC, base.mctsC),
    mctsDepth: resolveCount(raw.mctsDepth, base.mctsDepth, 1, 16),
    mctsEndgameDepth: resolveCount(raw.mctsEndgameDepth, base.mctsEndgameDepth, 1, 16),
    mctsWorlds: resolveCount(raw.mctsWorlds, base.mctsWorlds, 1, 64),
    mctsEndgameWorlds: resolveCount(raw.mctsEndgameWorlds, base.mctsEndgameWorlds, 1, 64),
    mctsMaxIterations: resolveCount(raw.mctsMaxIterations, base.mctsMaxIterations, 1, 200_000),
  }
}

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
