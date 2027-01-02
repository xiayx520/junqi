import { type KeyboardEvent, useRef, useState } from 'react'
import { CHARACTERS } from '../content/characters'
import type { Seat } from '../game/types'
import { progressHintFor } from '../lib/progress'
import { useJunqi } from '../store/gameStore'
import { confirmCooldownActive } from '../ui/confirmCooldown'
import {
  BADGE_ITEMS,
  FRAME_ITEMS,
  SEATS,
  findUnlockItem,
  type UnlockId,
  type UnlockItem,
} from '../content/unlocks'
import { Avatar } from './Avatar'
import { UnlockGlyph } from './UnlockGlyph'

function CollectionItem({
  item,
  active,
  unlocked,
  current,
  target,
  ratio,
  onEquip,
}: {
  item: UnlockItem
  active: boolean
  unlocked: boolean
  current: number
  target: number
  ratio: number
  onEquip: () => void
}) {
  return (
    <button
      type="button"
      className={[
        'collection-item',
        `collection-${item.slot}`,
        unlocked ? 'unlocked' : 'locked',
        active ? 'equipped' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      disabled={!unlocked}
      onClick={onEquip}
      title={
        unlocked
          ? active
            ? '点击卸下'
            : '点击装备给当前角色'
          : item.description
      }
      aria-pressed={active}
    >
      <span className={`collection-item-icon ${item.id}`}>
        {item.slot === 'frame' ? (
          <span className="frame-swatch" />
        ) : (
          <UnlockGlyph id={item.id} />
        )}
      </span>
      <span className="collection-item-body">
        <b>{item.name}</b>
        <span className="collection-item-desc">{item.description}</span>
        {unlocked ? (
          <span className="collection-item-status">
            {active ? '使用中 · 点击卸下' : '已解锁 · 点击装备'}
          </span>
        ) : (
          <span className="collection-progress">
            <span className="collection-progress-track" aria-hidden="true">
              <span style={{ width: `${Math.round(ratio * 100)}%` }} />
            </span>
            <span className="collection-progress-text">
              {current}/{target}
            </span>
          </span>
        )}
      </span>
    </button>
  )
}

export function CharacterSettings() {
  const progress = useJunqi((state) => state.progress)
  const profiles = useJunqi((state) => state.profiles)
  const perspective = useJunqi((state) => state.perspective)
  const avatarAnimate = useJunqi((state) => state.settings.avatarAnimate)
  const animationLevel = useJunqi((state) => state.settings.animationLevel)
  const lowPerformanceMode = useJunqi((state) => state.settings.lowPerformanceMode)
  const equipUnlock = useJunqi((state) => state.equipUnlock)
  const resetCollection = useJunqi((state) => state.resetCollection)
  const [seat, setSeat] = useState<Seat>(perspective)
  const [confirmReset, setConfirmReset] = useState(false)
  const confirmResetEnteredAt = useRef(0)

  const character = CHARACTERS[seat]
  const profile = profiles.find((item) => item.seat === seat) ?? profiles[0]
  const equipped = progress.equipped[seat]
  const frameActive = equipped.frame
  const badgeActive = equipped.badge
  const avatarMotion = avatarAnimate && animationLevel !== 'reduced' && !lowPerformanceMode

  const handleEquip = (slot: 'frame' | 'badge', id: UnlockId) => {
    const current = slot === 'frame' ? frameActive : badgeActive
    equipUnlock(seat, slot, current === id ? null : id)
  }

  const renderItems = (items: UnlockItem[], slot: 'frame' | 'badge') => {
    const noneActive = slot === 'frame' ? frameActive === null : badgeActive === null
    return (
    <div className="collection-grid">
      <button
        type="button"
        className={[
          'collection-item',
          'collection-none',
          noneActive ? 'equipped' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => equipUnlock(seat, slot, null)}
        aria-pressed={noneActive}
      >
        <span className="collection-item-icon collection-none-icon">∅</span>
        <span className="collection-item-body">
          <b>{slot === 'frame' ? '不使用边框' : '不佩戴徽章'}</b>
          <span className="collection-item-desc">保持角色卡原始样式</span>
          <span className="collection-item-status">{noneActive ? '使用中' : '点击卸下'}</span>
        </span>
      </button>
      {items.map((item) => {
        const hint = progressHintFor(progress, item)
        const unlocked = progress.unlocked.includes(item.id)
        const active = slot === 'frame' ? frameActive === item.id : badgeActive === item.id
        return (
          <CollectionItem
            key={item.id}
            item={item}
            active={active}
            unlocked={unlocked}
            current={hint.current}
            target={hint.target}
            ratio={hint.ratio}
            onEquip={() => handleEquip(slot, item.id)}
          />
        )
      })}
    </div>
    )
  }

  const activeFrameName = findUnlockItem(frameActive)?.name ?? '无边框'
  const activeBadgeName = findUnlockItem(badgeActive)?.name ?? '无徽章'
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const buttons = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    )
    const currentIndex = buttons.indexOf(event.currentTarget)
    if (currentIndex < 0) return
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % buttons.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + buttons.length) % buttons.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = buttons.length - 1
    if (nextIndex === null) return
    const nextButton = buttons[nextIndex]
    event.preventDefault()
    setSeat(Number(nextButton.dataset.seat) as Seat)
    setConfirmReset(false)
    nextButton.focus({ preventScroll: true })
  }

  return (
    <div className="character-settings">
      <section className="settings-section">
        <h3>角色与收藏</h3>
        <p className="import-note">
          四名角色各有性格与公开事件台词；收藏只包含挑战徽章与角色卡胜利边框。
        </p>
        <div className="collection-summary">
          <span>完成 {progress.counters.games} 局</span>
          <span>胜场 {progress.counters.wins}</span>
          <span>有效吃子 {progress.counters.captures}</span>
          <span>夺旗 {progress.counters.flags}</span>
        </div>
        <div className="character-tabs" role="tablist" aria-label="选择角色">
          {SEATS.map((item) => {
            const info = CHARACTERS[item]
            return (
              <button
                key={item}
                type="button"
                role="tab"
                id={`character-tab-${item}`}
                aria-selected={seat === item}
                aria-controls="character-panel"
                tabIndex={seat === item ? 0 : -1}
                data-seat={item}
                className={`character-tab seat-${item}${seat === item ? ' active' : ''}`}
                onKeyDown={handleTabKeyDown}
                onClick={() => {
                  setSeat(item)
                  setConfirmReset(false)
                }}
              >
                <span className="character-tab-avatar">
                  <Avatar
                    variant={profiles.find((entry) => entry.seat === item)?.avatar ?? item}
                    emotion="idle"
                    animate={false}
                  />
                </span>
                <span className="character-tab-text">
                  <b>{info.name}</b>
                  <span>{info.personalityLabel}</span>
                </span>
              </button>
            )
          })}
        </div>

        <div
          className="character-editor"
          role="tabpanel"
          id="character-panel"
          aria-labelledby={`character-tab-${seat}`}
        >
          <div
            className={[
              'character-preview-card',
              `seat-${seat}`,
              frameActive ?? '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <div className="character-preview-aura" aria-hidden="true" />
            {frameActive && <div className="card-frame" aria-hidden="true" />}
            <div className="character-preview-avatar">
              <Avatar
                variant={profile?.avatar ?? seat}
                emotion="idle"
                animate={avatarMotion}
              />
            </div>
            {badgeActive && (
              <span
                className={`collect-badge ${badgeActive}`}
                title={findUnlockItem(badgeActive)?.name}
              >
                <UnlockGlyph id={badgeActive} />
              </span>
            )}
            <div className="character-preview-footer">
              <b>{character.name}</b>
              <span>{character.title}</span>
            </div>
          </div>
          <div className="character-info">
            <div className="character-info-head">
              <h4>{character.name}</h4>
              <span className="character-personality">{character.personalityLabel}</span>
            </div>
            <p className="character-bio">{character.bio}</p>
            <div className="character-traits">
              {character.traits.map((trait) => (
                <span key={trait}>{trait}</span>
              ))}
            </div>
            <div className="character-equipped">
              <span>当前边框：{activeFrameName}</span>
              <span>当前徽章：{activeBadgeName}</span>
            </div>
            <p className="character-style-hint">风格倾向：{character.styleHint}</p>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3>角色卡胜利边框</h3>
        <p className="import-note">按累计获胜场次解锁，每名角色可单独装备或卸下，不挤压头像与角标。</p>
        {renderItems(FRAME_ITEMS, 'frame')}
      </section>

      <section className="settings-section">
        <h3>挑战徽章</h3>
        <p className="import-note">按完成对局、有效吃子与夺旗等公开结果解锁，装备后显示在角色卡右上角。</p>
        {renderItems(BADGE_ITEMS, 'badge')}
      </section>

      <div className="visual-reset-row collection-reset-row">
        <button
          type="button"
          className={`btn ${confirmReset ? 'btn-orange' : 'btn-ghost'} btn-mini`}
          onClick={() => {
            if (!confirmReset) {
              setConfirmReset(true)
              confirmResetEnteredAt.current = Date.now()
              return
            }
            // 双击手势内的第二次点击不执行，防止跳过二次确认
            if (confirmCooldownActive(confirmResetEnteredAt.current)) return
            resetCollection()
            setConfirmReset(false)
          }}
        >
          {confirmReset ? '再次点击确认重置收藏' : '重置本地收藏'}
        </button>
        <span>只重置收藏进度与装备，不影响对局战绩和昵称；如需重置战绩请在“对战与系统”页操作</span>
      </div>
    </div>
  )
}