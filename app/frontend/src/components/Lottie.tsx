import { useEffect, useRef } from 'react'
import lottie from 'lottie-web/build/player/lottie_light'

type Props = {
  data: object
}

export function Lottie({ data }: Props) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!container.current) return
    const anim = lottie.loadAnimation({
      container: container.current,
      renderer: 'svg',
      loop: true,
      autoplay: true,
      animationData: data,
      rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
    })
    return () => anim.destroy()
  }, [data])

  return <div ref={container} className="lottie" />
}
