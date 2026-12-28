import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { ContentDetail } from '../../api/index'

export function motionEnabled() {
  return (
    typeof Element.prototype.animate === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function captureOrder(
  board: HTMLElement | null,
  selector: '.suggestion-card' | '.suggestion-comment' = '.suggestion-card',
) {
  if (!board || !motionEnabled()) return
  const positions = new Map<Element, number>()
  for (const row of board.querySelectorAll(selector)) {
    const box = row.getBoundingClientRect()
    if (box.top > window.innerHeight) break
    if (box.bottom > 0) positions.set(row, box.top)
  }
  return () => {
    for (const [row, top] of positions) {
      if (!row.isConnected) continue
      for (const animation of row.getAnimations()) animation.cancel()
      const delta = top - row.getBoundingClientRect().top
      if (Math.abs(delta) < 1 || Math.abs(delta) > window.innerHeight) continue
      if (selector === '.suggestion-comment') {
        row.animate(
          [{ transform: `translateY(${delta}px)` }, { transform: 'none' }],
          { duration: 190, easing: 'cubic-bezier(.25,.08,.25,1)' },
        )
        continue
      }
      const lift = delta > 0
      row.animate(
        [
          { transform: `translateY(${delta}px)`, opacity: 1 },
          {
            transform: `translateY(${delta / 2}px)`,
            opacity: lift ? 1 : 0.14,
            boxShadow: lift ? '0 2px 12px rgba(0,0,0,.17)' : 'none',
            borderRadius: '12px',
          },
          { transform: 'translateY(0)', opacity: 1 },
        ].map((frame) => ({
          ...frame,
          backgroundColor: 'var(--section-bg)',
          zIndex: lift ? 2 : 1,
        })),
        { duration: 240, easing: 'ease-in-out' },
      )
    }
  }
}

export function foldResults(board: HTMLElement, height: number) {
  const list = board.querySelector<HTMLElement>('.suggestion-list')
  if (!list || !motionEnabled()) return false
  const end = list.getBoundingClientRect().height
  if (!end || height <= end + 1) return false
  list.animate([{ height: height + 'px' }, { height: end + 'px' }], {
    duration: 200,
    easing: 'ease-out',
  })
  return true
}

export function useCardMotion(
  board: RefObject<HTMLElement | null>,
  selected: ContentDetail | null,
  close: () => void,
) {
  const source = useRef<HTMLElement | null>(null)
  const transition = useRef<Animation[]>([])
  useLayoutEffect(() => {
    const card = source.current
    const detail =
      board.current?.querySelector<HTMLElement>('.suggestion-detail')
    const label = card?.querySelector('.suggestion-card__title')
    const title = detail?.querySelector('h1')
    if (!selected || !card || !label || !title || !detail || !motionEnabled())
      return
    const start = label.getBoundingClientRect()
    const end = title.getBoundingClientRect()
    const box = card.getBoundingClientRect()
    const view = detail.getBoundingClientRect()
    if (
      !box.width ||
      !view.width ||
      start.bottom < 0 ||
      start.top > view.bottom
    )
      return
    const scale =
      parseFloat(getComputedStyle(label).fontSize) /
      parseFloat(getComputedStyle(title).fontSize)
    const options: KeyframeAnimationOptions = {
      duration: 260,
      fill: 'backwards',
      easing: 'cubic-bezier(.32,.08,.15,1)',
    }
    const inset = [
      box.top - view.top,
      view.right - box.right,
      view.bottom - box.bottom,
      box.left - view.left,
    ]
      .map((n) => Math.max(n, 0) + 'px')
      .join(' ')
    const animations = [
      detail.animate(
        [
          { clipPath: `inset(${inset} round 15px)` },
          { clipPath: 'inset(0 round 0px)' },
        ],
        { ...options, easing: 'cubic-bezier(.2,.8,.2,1)' },
      ),
      title.animate(
        [
          {
            transformOrigin: 'top left',
            transform: `translate(${start.left - end.left}px,${start.top - end.top}px) scale(${scale})`,
          },
          { transformOrigin: 'top left', transform: 'none' },
        ],
        options,
      ),
    ]
    for (const node of detail.querySelectorAll(
      '.suggestion-detail__content > :not(h1)',
    )) {
      animations.push(
        node.animate(
          [
            { transform: `translateY(${box.top - view.top}px)`, opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          options,
        ),
      )
    }
    transition.current = animations
    return () => {
      transition.current = []
      for (const animation of animations) {
        animation.oncancel = null
        animation.onfinish = null
        animation.cancel()
      }
    }
  }, [board, selected])
  const fromCard = useCallback((node?: HTMLElement) => {
    source.current = node ?? null
  }, [])
  const back = useCallback(() => {
    const animations = transition.current
    const main = animations[0]
    const scroll = board.current?.querySelector('.suggestion-detail__scroll')
    if (
      !main ||
      !(main.effect as KeyframeEffect)?.target?.isConnected ||
      !source.current?.isConnected ||
      scroll?.scrollTop ||
      !motionEnabled() ||
      !selected?.getSnapshot().data ||
      main.onfinish
    ) {
      close()
      return
    }
    // Keep the detail modal over the board until the reverse transition ends.
    const panel =
      board.current?.querySelector<HTMLElement>('.suggestion-detail')
    if (panel) panel.inert = true
    main.onfinish = close
    main.oncancel = close
    for (const animation of animations) animation.reverse()
  }, [board, close, selected])
  return { fromCard, back }
}
