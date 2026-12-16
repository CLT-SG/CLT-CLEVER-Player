'use strict'

const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const delay = reduceMotion ? 200 : 1800

setTimeout(() => {
  window.ipcRenderer.invoke('boot-finished').catch(() => {})
}, delay)
