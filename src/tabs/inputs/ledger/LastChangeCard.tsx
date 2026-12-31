import React from 'react'
import { useInputsStore } from '../../../state/store'
import type { FireInputs } from '../../../types/index'
import { redoShortcut, undoShortcut } from '../../../utils/platform'
import { changeText } from './lastChange'

/** The rail's last edit in words with Undo and, after an Undo, Redo. Only the sentence is a live region. */
export function LastChangeCard({ inputs }: { inputs: FireInputs }): React.JSX.Element {
  const last = useInputsStore(s => s.lastChange)
  const undone = useInputsStore(s => s.undoneChanges[s.undoneChanges.length - 1])
  const undo = useInputsStore(s => s.undoLastChange)
  const redo = useInputsStore(s => s.redoChange)
  const text = last ? changeText(last, inputs) : undone ? `Undone: ${changeText(undone.change, undone.inputs)}` : null
  return (
    <div className="lg-lastchange card" style={text ? undefined : { display: 'none' }}>
      <div className="lg-lastchange-title">Last change</div>
      <div className="lg-lastchange-text" aria-live="polite">{text}</div>
      {text && (
        <div className="lg-lastchange-btns">
          <button type="button" className="btn sm" title={undoShortcut()} disabled={!last} onClick={undo}>Undo</button>
          {undone && <button type="button" className="btn sm" title={redoShortcut()} onClick={redo}>Redo</button>}
        </div>
      )}
    </div>
  )
}
