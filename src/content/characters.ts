import type { Seat } from '../game/types'

// 四名角色的固定性格设定：台词、收藏页与后续 AI 风格提示共用同一份来源。
export type CharacterPersonality = 'steady' | 'balanced' | 'aggressive' | 'strategist'

export interface CharacterDefinition {
  seat: Seat
  key: 'qingshanke' | 'shaou' | 'beichen' | 'tingyu'
  name: string
  title: string
  personality: CharacterPersonality
  personalityLabel: string
  traits: string[]
  bio: string
  // 仅供界面与后续扩展展示，当前不参与 AI 决策
  styleHint: string
}

export const CHARACTERS: Record<Seat, CharacterDefinition> = {
  0: {
    seat: 0,
    key: 'qingshanke',
    name: '青衫客',
    title: '沉稳参谋',
    personality: 'steady',
    personalityLabel: '稳健含蓄',
    traits: ['谋定后动', '不露锋芒', '重视协同'],
    bio: '布阵讲究层次，落子不疾不徐；局势再紧，也先把退路想清楚。',
    styleHint: '偏好稳健推进，保存主力，等待对手露出破绽。',
  },
  1: {
    seat: 1,
    key: 'shaou',
    name: '沙鸥',
    title: '灵动先锋',
    personality: 'balanced',
    personalityLabel: '灵活轻快',
    traits: ['机动应变', '敢打敢收', '节奏明快'],
    bio: '思路转得快，善于在几条线路之间切换，让对手摸不准主攻方向。',
    styleHint: '偏好机动换位与小股试探，抓住机会快速扩大战果。',
  },
  2: {
    seat: 2,
    key: 'beichen',
    name: '北辰',
    title: '铁血老将',
    personality: 'aggressive',
    personalityLabel: '沉稳强硬',
    traits: ['正面施压', '寸步不让', '气势逼人'],
    bio: '认定方向便稳步压上，越是硬仗越能沉住气，习惯用实力逼对手接招。',
    styleHint: '偏好在关键线路正面施压，敢于交换，逼迫对手应战。',
  },
  3: {
    seat: 3,
    key: 'tingyu',
    name: '听雨',
    title: '冷静谋士',
    personality: 'strategist',
    personalityLabel: '冷静理性',
    traits: ['耐心观察', '精于计算', '后发制人'],
    bio: '话不多，心里却一直在记每一步得失；不急于出手，出手就要有所得。',
    styleHint: '偏好耐心试探与路线控制，信息足够后再集中发力。',
  },
}

export const getCharacter = (seat: Seat): CharacterDefinition => CHARACTERS[seat]