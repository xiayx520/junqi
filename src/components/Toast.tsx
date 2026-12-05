import { useJunqi } from '../store/gameStore'

export function Toast() {
  const message = useJunqi((state) => state.toast)
  if (!message) return null
  return <div className="toast">{message}</div>
}
