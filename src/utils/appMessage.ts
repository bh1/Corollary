/** Dispatched on `window` with the text to show; the top bar, which owns the message at the foot of the window, shows it. */
export const APP_MESSAGE = 'corollary:message'

export const showAppMessage = (message: string): void => {
  window.dispatchEvent(new CustomEvent<string>(APP_MESSAGE, { detail: message }))
}
