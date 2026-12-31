import React from 'react'
import { TipIcon } from './Tooltip'

interface Props {
  children: React.ReactNode
  tip?: string
  /** Beside the title but not part of the heading: a chip for the hovered year, a button. */
  extra?: React.ReactNode
  /** 3 for a title inside a card that already has one. */
  level?: 2 | 3
  className?: string
  style?: React.CSSProperties
}

/** A card's title as a real heading, so a screen reader can jump from card to card. */
export function CardTitle({ children, tip, extra, level = 2, className, style }: Props): React.JSX.Element {
  const Heading = `h${level}` as const
  return (
    <div className={className ? `ct ${className}` : 'ct'} style={style}>
      <div className="ct-t"><Heading>{children}</Heading>{tip && <> <TipIcon text={tip} /></>}</div>
      {extra}
    </div>
  )
}
