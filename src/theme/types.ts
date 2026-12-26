import type { PieceSkinId, ThemeId } from '../game/types'

export interface PieceSkinDefinition {
  id: PieceSkinId
  name: string
  description: string
}

export interface ThemeDefinition {
  id: ThemeId
  name: string
  description: string
  palette: string[]
  available: boolean
  skins: PieceSkinDefinition[]
}

export interface ThemeSwatch {
  label: string
  color: string
}