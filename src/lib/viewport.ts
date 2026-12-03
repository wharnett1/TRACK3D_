// iOS keyboard workaround.
//
// After the on-screen keyboard closes (especially when the focused input is
// removed, e.g. a bottom sheet closing), iOS can leave the *visual* viewport
// panned below the *layout* viewport. Everything positioned against the layout
// viewport then drifts: the fixed rest bar / tab bar float mid-screen and the
// sticky header slides up under the status bar, until the page is reloaded.
//
// We publish that pan as `--vv-shift` and the `.vv-pin` class translates fixed
// and sticky chrome back onto the visible screen. Normally the shift is 0.

const KEYBOARD_MIN = 120 // px of height loss that means "keyboard is open"

export function installViewportFix() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  let raf = 0
  let last = -1

  const update = () => {
    raf = 0
    const keyboardOpen = window.innerHeight - vv.height > KEYBOARD_MIN
    const zoomed = vv.scale > 1.01
    // While the keyboard is up (or the user pinch-zooms) the pan is intentional.
    const shift = keyboardOpen || zoomed ? 0 : Math.max(0, Math.round(vv.offsetTop + vv.height - window.innerHeight))
    const value = shift > 1 ? shift : 0
    if (value !== last) {
      last = value
      root.style.setProperty('--vv-shift', `${value}px`)
    }
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(update)
  }

  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('orientationchange', schedule)
  // The keyboard animates away after blur; check again once it has.
  document.addEventListener('focusout', () => {
    schedule()
    setTimeout(schedule, 350)
    setTimeout(schedule, 800)
  })
  update()
}

/**
 * Ref callback for containers that hold inputs and get removed (sheets):
 * blur the focused input *before* the element leaves the DOM, so iOS dismisses
 * the keyboard normally instead of leaving the viewport panned.
 */
export function blurOnDetach(el: HTMLElement | null) {
  if (!el) return
  return () => {
    const a = document.activeElement
    if (a instanceof HTMLElement && el.contains(a)) a.blur()
  }
}
