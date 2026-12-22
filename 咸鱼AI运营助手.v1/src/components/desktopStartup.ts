export function revealDesktop() {
  const splash = document.getElementById('zsverse-startup')
  if (!splash || splash.dataset.ready || getComputedStyle(splash).visibility === 'hidden') return

  const logo = splash.querySelector('.zs-brand-logo')
  const time = logo?.getAnimations()[0]?.currentTime
  const elapsed = typeof time === 'number' ? time : 580
  splash.style.setProperty('--zs-startup-delay', `${Math.max(0, 580 - elapsed)}ms`)
  splash.dataset.ready = 'true'
}
