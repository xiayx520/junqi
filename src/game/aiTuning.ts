// 单机 AI 可调权重：默认值保持现有对局强度，离线自对弈可传入候选权重做对比
export interface AiTuning {
  // 开局知识库权重
  openingWeight: number
  // 残局知识库权重
  endgameKnowledgeWeight: number
  // 工兵排雷 / 炸弹换子等战术偏好权重
  tacticalWeight: number
  // 对手风格建模修正权重
  styleWeight: number
}

export const DEFAULT_AI_TUNING: AiTuning = {
  openingWeight: 1,
  endgameKnowledgeWeight: 1,
  tacticalWeight: 1,
  styleWeight: 1,
}

export const resolveTuning = (overrides?: Partial<AiTuning>): AiTuning => ({
  ...DEFAULT_AI_TUNING,
  ...overrides,
})
