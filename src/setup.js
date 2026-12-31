'use strict'

const deviceIdEl = document.getElementById('deviceId')
const macEl = document.getElementById('mac')
const ipEl = document.getElementById('ip')
const networkEl = document.getElementById('network')
const playerHostnameEl = document.getElementById('playerHostname')
const serviceHostEl = document.getElementById('serviceHost')
const saveBtn = document.getElementById('save')
const pairBtn = document.getElementById('pair')
const retryBtn = document.getElementById('retry')
const changeBtn = document.getElementById('change')
const pairingEl = document.getElementById('pairing')
const otpEl = document.getElementById('otp')
const countdownEl = document.getElementById('countdown')
const statusEl = document.getElementById('status')
const renewBtn = document.getElementById('renew')
const refreshBtn = document.getElementById('refresh')
const cancelBtn = document.getElementById('cancel')
const trustBtn = document.getElementById('trust')
const messageEl = document.getElementById('message')
const guideEl = document.getElementById('guide')
const helpEl = document.getElementById('help')
const helpSummaryEl = document.getElementById('helpSummary')
const helpStepsEl = document.getElementById('helpSteps')
const pairingIntroEl = document.getElementById('pairingIntro')
const pairingGuideEl = document.getElementById('pairingGuide')
const pairingShotOtpEl = document.getElementById('pairingShotOtp')
const visualCaptionEl = document.getElementById('visualCaption')
const serverSummaryEl = document.getElementById('serverSummary')

let expiresAt = null
let timer = null
let pendingFingerprint = null
let serviceContext = { serviceHost: '', controllerPort: 80 }

function setMessage(text) {
  messageEl.textContent = text || ''
}

function fitSetup() {
  document.body.classList.toggle('pairing-open', !pairingEl.hidden)
  document.body.classList.toggle('help-open', !helpEl.hidden)
  document.body.classList.toggle('otp-shown', pairingGuideEl && !pairingGuideEl.hidden)
}

function showPairingGuide(visible) {
  if (!pairingGuideEl || !pairingIntroEl) return
  pairingGuideEl.hidden = !visible
  pairingIntroEl.hidden = visible
  if (pairingShotOtpEl) pairingShotOtpEl.textContent = 'XXXXXX'
  if (visualCaptionEl) {
    visualCaptionEl.textContent = visible
      ? 'In CLEVER-Service Admin, open Device Management, enter this six-digit pairing code, then approve the device.'
      : 'Enter the CLEVER-Service URL. The player connects outbound and displays the server-generated pairing code.'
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
    steps: (error && error.help) || ['Check the CLEVER-Service URL, then try again.']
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
  if (!serviceHostEl.value) serviceHostEl.value = state.serviceUrl || state.serviceHost || ''
  if (serverSummaryEl) {
    serverSummaryEl.textContent = 'Server: ' + (state.serviceHost || 'not connected')
      + (state.hostname ? ' · Device hostname: ' + state.hostname : '')
      + (state.deviceId ? ' · Device ID: ' + state.deviceId : '')
  }
  renderPairing(state.pairing || {})
  if (state.registered) {
    window.ipcRenderer.send('setup-finished')
  }
}

function renderPairing(pairing) {
  pairingEl.hidden = false
  if (!pairing || pairing.status === 'idle') {
    otpEl.textContent = '------'
    statusEl.textContent = 'Status: Connect to CLEVER-Service to receive a pairing code.'
    countdownEl.textContent = ''
    renewBtn.hidden = true
    showPairingGuide(false)
    fitSetup()
    return
  }
  otpEl.textContent = pairing.otp || '------'
  showPairingGuide(/^\d{6}$/.test(String(pairing.otp || '')))
  statusEl.textContent = 'Status: ' + (pairing.message || pairing.status)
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
  countdownEl.textContent = remaining > 0 ? ('Pairing code expires in ' + minutes + ':' + seconds) : 'Pairing code expired'
  if (remaining === 0) renewBtn.hidden = false
}

async function connectAndPair() {
  pendingFingerprint = null
  if (trustBtn) trustBtn.hidden = true
  try {
    const result = await window.ipcRenderer.invoke('setup-connect-pair', serviceHostEl.value)
    if (result && result.ok === false) {
      const help = helpFor(result)
      setMessage(result.message || help.summary)
      showHelp(result.message || help.summary, result.help || help.steps)
      if (result.fingerprint && trustBtn) {
        pendingFingerprint = result.fingerprint
        trustBtn.hidden = false
      }
      return
    }
    const state = result.state || result
    serviceHostEl.value = state.serviceUrl || serviceHostEl.value
    serviceContext.serviceHost = state.serviceHost || serviceHostEl.value
    serviceContext.controllerPort = state.controllerPort || serviceContext.controllerPort
    showHelp('', [])
    setMessage('Connected to CLEVER-Service. Pairing code issued by the server.')
    renderPairing((result && result.pairing) || state.pairing || {})
  } catch (err) {
    const help = helpFor(err)
    setMessage(help.summary)
    showHelp(help.summary, help.steps)
    if (err && err.fingerprint && trustBtn) {
      pendingFingerprint = err.fingerprint
      trustBtn.hidden = false
    }
  }
}

saveBtn.addEventListener('click', connectAndPair)
pairBtn.addEventListener('click', async () => {
  try {
    const pairing = await window.ipcRenderer.invoke('setup-start-pairing')
    renderPairing(pairing)
  } catch (err) {
    const help = helpFor(err)
    setMessage(help.summary)
    showHelp(help.summary, help.steps)
  }
})
renewBtn.addEventListener('click', () => pairBtn.click())
retryBtn.addEventListener('click', connectAndPair)
refreshBtn.addEventListener('click', async () => {
  const pairing = await window.ipcRenderer.invoke('setup-refresh-pairing')
  renderPairing(pairing || {})
})
cancelBtn.addEventListener('click', async () => {
  const pairing = await window.ipcRenderer.invoke('setup-cancel-pairing')
  renderPairing(pairing || {})
  setMessage('Pairing cancelled.')
})
changeBtn.addEventListener('click', async () => {
  const next = window.prompt('Enter the new CLEVER-Service URL', serviceHostEl.value || 'https://')
  if (!next) return
  const confirmed = window.confirm('Changing servers disconnects the current registration and clears credentials for the previous CLEVER-Service. The Device ID stays the same. Continue?')
  if (!confirmed) return
  try {
    await window.ipcRenderer.invoke('setup-change-server', { url: next, confirmed: true })
    serviceHostEl.value = next
    setMessage('Previous server credentials cleared. Requesting a pairing code from the new server.')
    await refresh()
  } catch (err) {
    const help = helpFor(err)
    setMessage(help.summary)
    showHelp(help.summary, help.steps)
  }
})
if (trustBtn) {
  trustBtn.addEventListener('click', async () => {
    if (!pendingFingerprint) return
    const confirmed = window.confirm('Trust this CLEVER-Service certificate fingerprint?\n' + pendingFingerprint)
    if (!confirmed) return
    try {
      await window.ipcRenderer.invoke('setup-trust-certificate', {
        hostname: serviceContext.serviceHost,
        fingerprint: pendingFingerprint
      })
      trustBtn.hidden = true
      await connectAndPair()
    } catch (err) {
      setMessage((err && err.message) || 'Could not trust the certificate')
    }
  })
}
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
