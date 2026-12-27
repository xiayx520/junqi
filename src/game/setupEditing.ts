import type { Layout } from './types'

export const SETUP_HISTORY_LIMIT = 40

// 当前布阵方独立的历史栈：past 为可撤销快照，future 为可重做快照
export interface SetupHistory {
  past: Layout[]
  future: Layout[]
}

export const emptySetupHistory = (): SetupHistory => ({ past: [], future: [] })

export const cloneLayout = (layout: Layout): Layout => ({ ...layout })

export const layoutsEqual = (a: Layout, b: Layout): boolean => {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

// 新操作统一入栈并清空重做栈；与当前阵型相同则不产生历史
export const pushSetupHistory = (
  history: SetupHistory,
  current: Layout,
  next: Layout,
  limit = SETUP_HISTORY_LIMIT,
): SetupHistory => {
  if (layoutsEqual(current, next)) return history
  return {
    past: [...history.past, cloneLayout(current)].slice(-limit),
    future: [],
  }
}

export const undoSetupHistory = (
  history: SetupHistory,
  current: Layout,
  limit = SETUP_HISTORY_LIMIT,
): { history: SetupHistory; layout: Layout } | null => {
  if (history.past.length === 0) return null
  const previous = history.past[history.past.length - 1]
  return {
    layout: cloneLayout(previous),
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, cloneLayout(current)].slice(-limit),
    },
  }
}

export const redoSetupHistory = (
  history: SetupHistory,
  current: Layout,
  limit = SETUP_HISTORY_LIMIT,
): { history: SetupHistory; layout: Layout } | null => {
  if (history.future.length === 0) return null
  const next = history.future[history.future.length - 1]
  return {
    layout: cloneLayout(next),
    history: {
      past: [...history.past, cloneLayout(current)].slice(-limit),
      future: history.future.slice(0, -1),
    },
  }
}