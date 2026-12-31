import { useJunqi } from '../store/gameStore'

export function Toast() {
  const message = useJunqi((state) => state.toast)
  const modalOpen = useJunqi((state) => state.modal !== 'none')
  if (!message) return null
  return (
    <div
      className={`toast${modalOpen ? ' toast-modal-hidden' : ''}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {message}
    </div>
  )
}
