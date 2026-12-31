import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

// 顶层错误边界：渲染期崩溃时不再整树卸载白屏，给出可理解的降级界面与恢复入口
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('应用渲染失败：', error, info.componentStack)
  }

  private clearLocalStorageAndReload = () => {
    try {
      const keys: string[] = []
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (key && key.startsWith('junqi.')) keys.push(key)
      }
      keys.forEach((key) => localStorage.removeItem(key))
    } catch {
      // 忽略存储清理失败
    }
    window.location.reload()
  }

  private reload = () => {
    window.location.reload()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="error-boundary" role="alert">
        <h2>应用出现异常</h2>
        <p className="error-boundary-detail">页面数据或本地存档可能已损坏，可尝试清除本地存档后重新进入。</p>
        <p className="error-boundary-message">{error.message}</p>
        <div className="error-boundary-actions">
          <button type="button" className="btn btn-gold" onClick={this.clearLocalStorageAndReload}>
            清除本地存档并重载
          </button>
          <button type="button" className="btn btn-ghost" onClick={this.reload}>
            重新加载
          </button>
        </div>
      </div>
    )
  }
}
