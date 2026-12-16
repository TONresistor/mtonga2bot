import { useEffect, useRef } from 'react'
import lottie from 'lottie-web/build/player/lottie_light'

type Props = {
  data: object
}

export function Lottie({ data }: Props) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = container.current
    if (!element) return
    const anim = lottie.loadAnimation({
      container: element,
      renderer: 'svg',
      loop: true,
      autoplay: false,
      animationData: data,
      rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
    })
    let visible = false
    const syncPlayback = () => {
      if (visible && !document.hidden) anim.play()
      else anim.pause()
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      syncPlayback()
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', syncPlayback)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', syncPlayback)
      anim.destroy()
    }
  }, [data])

  return <div ref={container} className="lottie" />
}
