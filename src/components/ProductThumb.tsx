import { useState } from 'react'

interface ProductThumbProps {
  src?: string
  alt: string
  fallback: string
  tone?: number
  round?: boolean
}

export default function ProductThumb({ src, alt, fallback, tone = 0, round = false }: ProductThumbProps) {
  const [failed, setFailed] = useState(false)
  if (src && !failed) {
    return (
      <span className={`u-thumb ${round ? 'round' : ''} t${tone}`}>
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      </span>
    )
  }
  return <span className={`u-mono ${round ? 'round' : ''} t${tone}`}>{fallback}</span>
}
