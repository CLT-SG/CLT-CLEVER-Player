'use strict'

const deviceIdEl = document.getElementById('deviceId')
const macEl = document.getElementById('mac')
const ipEl = document.getElementById('ip')
const networkEl = document.getElementById('network')
const playerHostnameEl = document.getElementById('playerHostname')
const serviceHostEl = document.getElementById('serviceHost')
const saveBtn = document.getElementById('save')
const pairBtn = document.getElementById('pair')
const pairingEl = document.getElementById('pairing')
const otpEl = document.getElementById('otp')
const countdownEl = document.getElementById('countdown')
const statusEl = document.getElementById('status')
const renewBtn = document.getElementById('renew')
const messageEl = document.getElementById('message')
const guideEl = document.getElementById('guide')
const helpEl = document.getElementById('help')
const helpSummaryEl = document.getElementById('helpSummary')
const helpStepsEl = document.getElementById('helpSteps')
const pairingIntroEl = document.getElementById('pairingIntro')
const pairingGuideEl = document.getElementById('pairingGuide')
const pairingShotOtpEl = document.getElementById('pairingShotOtp')
const visualCaptionEl = document.getElementById('visualCaption')

let expiresAt = null
let timer = null
let serviceContext = { serviceHost: '', controllerPort: 80 }

function setMessage(text) {
  messageEl.textContent = text || ''
}

function fitSetup() {
  document.body.classList.toggle('pairing-open', !pairingEl.hidden)
  document.body.classList.toggle('help-open', !helpEl.hidden)
  document.body.classList.toggle('otp-shown', pairingGuideEl && !pairingGuideEl.hidden)
}

function showPairingGuide(visible, otp) {
  if (!pairingGuideEl || !pairingIntroEl) return
  pairingGuideEl.hidden = !visible
  pairingIntroEl.hidden = visible
  if (pairingShotOtpEl) pairingShotOtpEl.textContent = visible ? String(otp) : '------'
  if (visualCaptionEl) {
    visualCaptionEl.textContent = visible
      ? 'In CLEVER Server, open Scan Players, choose Activate, and enter this six-digit OTP.'
      : 'Video wall pairing. Enter the server host, then activate this Device ID with the OTP shown on this player.'
  }
  fitSetup()
}

function showHelp(summary, steps) {
  const items = Array.isArray(steps) ? steps.filter(Boolean) : []
  if (!summary && items.length === 0) {
    helpEl.hidden = true
    helpSummaryEl.textContent = ''
    helpStepsEl.innerHTML = ''
    fitSetup()
    return
  }
  helpEl.hidden = false
  helpEl.style.animation = 'none'
  void helpEl.offsetWidth
  helpEl.style.animation = ''
  helpSummaryEl.textContent = summary || ''
  helpStepsEl.innerHTML = ''
  items.forEach((step) => {
    const item = document.createElement('li')
    item.textContent = step
    helpStepsEl.appendChild(item)
  })
  fitSetup()
}

function helpFor(error) {
  if (window.pairingHelp && typeof window.pairingHelp.pairingFailureHelp === 'function') {
    return window.pairingHelp.pairingFailureHelp(error, serviceContext)
  }
  return {
    summary: (error && error.message) || 'Setup failed.',
    steps: ['Check the CLEVER Server host, then try again.']
  }
}

function renderGuide() {
  const steps = window.pairingHelp && window.pairingHelp.setupGuideSteps
    ? window.pairingHelp.setupGuideSteps()
    : []
  guideEl.innerHTML = ''
  steps.forEach((step) => {
    const item = document.createElement('li')
    item.textContent = step
    guideEl.appendChild(item)
  })
}

async function refresh() {
  const state = await window.ipcRenderer.invoke('setup-get-state')
  deviceIdEl.textContent = state.deviceId || '-'
  playerHostnameEl.textContent = state.hostname || '-'
  macEl.textContent = state.macAddress || 'Unavailable'
  ipEl.textContent = state.ip || '-'
  serviceContext = {
    serviceHost: state.serviceHost || serviceHostEl.value || '',
    controllerPort: state.controllerPort || 80
  }
  const online = (state.networkInterfaces || []).some((iface) => !iface.internal && iface.family === 'IPv4')
  networkEl.textContent = online ? 'Connected' : 'No LAN address detected'
  if (!serviceHostEl.value) serviceHostEl.value = state.serviceHost || ''
  pairBtn.disabled = !state.serviceHost
  renderPairing(state.pairing || {})
  if (state.registered) {
    window.ipcRenderer.send('setup-finished')
  }
}

function renderPairing(pairing) {
  pairingEl.hidden = false
  if (!pairing || pairing.status === 'idle') {
    otpEl.textContent = '------'
    statusEl.textContent = 'The OTP appears here after Start pairing.'
    countdownEl.textContent = ''
    renewBtn.hidden = true
    showPairingGuide(false)
    fitSetup()
    return
  }
  otpEl.textContent = pairing.otp || '------'
  showPairingGuide(/^\d{6}$/.test(String(pairing.otp || '')), pairing.otp)
  statusEl.textContent = pairing.message || pairing.status
  expiresAt = pairing.expiresAt ? Date.parse(pairing.expiresAt) : null
  renewBtn.hidden = pairing.status !== 'expired' && pairing.status !== 'error' && pairing.status !== 'locked'
  const failed = pairing.status === 'error' || pairing.status === 'expired' || pairing.status === 'locked' || (Array.isArray(pairing.help) && pairing.help.length > 0 && pairing.status !== 'registered')
  if (failed) {
    showHelp(pairing.message, pairing.help)
  } else if (pairing.status === 'waiting_otp') {
    showHelp('', [])
  }
  if (pairing.status === 'registered') {
    window.ipcRenderer.send('setup-finished')
  }
  fitSetup()
}

function tickCountdown() {
  if (!expiresAt) {
    countdownEl.textContent = ''
    return
  }
  const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000))
  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0')
  const seconds = String(remaining % 60).padStart(2, '0')
  countdownEl.textContent = remaining > 0 ? ('OTP expires in ' + minutes + ':' + seconds) : 'OTP expired'
  if (remaining === 0) renewBtn.hidden = false
}

saveBtn.addEventListener('click', async () => {
  try {
    const state = await window.ipcRenderer.invoke('setup-save-service-host', serviceHostEl.value)
    serviceHostEl.value = state.serviceHost || serviceHostEl.value
    serviceContext.serviceHost = state.serviceHost || serviceHostEl.value
    serviceContext.controllerPort = state.controllerPort || serviceContext.controllerPort
    pairBtn.disabled = !state.serviceHost
    showHelp('', [])
    setMessage('CLEVER Server host saved. Device ID is unchanged.')
  } catch (err) {
    const help = helpFor(err)
    setMessage(help.summary)
    showHelp(help.summary, help.steps)
  }
})

async function startPairing() {
  try {
    const pairing = await window.ipcRenderer.invoke('setup-start-pairing')
    renderPairing(pairing)
    if (pairing && pairing.status === 'error') {
      setMessage(pairing.message || 'Pairing failed')
      showHelp(pairing.message, pairing.help)
    } else {
      setMessage('')
    }
  } catch (err) {
    const help = helpFor(err)
    setMessage(help.summary)
    showHelp(help.summary, help.steps)
  }
}

pairBtn.addEventListener('click', startPairing)
renewBtn.addEventListener('click', startPairing)
serviceHostEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    saveBtn.click()
  }
})

renderGuide()
fitSetup()

timer = setInterval(() => {
  tickCountdown()
  refresh().catch(() => {})
}, 2000)

refresh().catch((err) => {
  const help = helpFor(err)
  setMessage(help.summary)
  showHelp(help.summary, help.steps)
})
