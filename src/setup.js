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

let expiresAt = null
let timer = null

function setMessage(text) {
  messageEl.textContent = text || ''
}

async function refresh() {
  const state = await window.ipcRenderer.invoke('setup-get-state')
  deviceIdEl.textContent = state.deviceId || '-'
  playerHostnameEl.textContent = state.hostname || '-'
  macEl.textContent = state.macAddress || 'Unavailable'
  ipEl.textContent = state.ip || '-'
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
  if (!pairing || pairing.status === 'idle') return
  pairingEl.hidden = false
  otpEl.textContent = pairing.otp || '------'
  statusEl.textContent = pairing.message || pairing.status
  expiresAt = pairing.expiresAt ? Date.parse(pairing.expiresAt) : null
  renewBtn.hidden = pairing.status !== 'expired' && pairing.status !== 'error' && pairing.status !== 'locked'
  if (pairing.status === 'registered') {
    window.ipcRenderer.send('setup-finished')
  }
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
    pairBtn.disabled = !state.serviceHost
    setMessage('CLEVER-Service host saved. Device ID is unchanged.')
  } catch (err) {
    setMessage(err && err.message ? err.message : 'Could not save the CLEVER-Service host')
  }
})

async function startPairing() {
  try {
    const pairing = await window.ipcRenderer.invoke('setup-start-pairing')
    renderPairing(pairing)
    setMessage('')
  } catch (err) {
    setMessage(err && err.message ? err.message : 'Pairing failed')
  }
}

pairBtn.addEventListener('click', startPairing)
renewBtn.addEventListener('click', startPairing)

timer = setInterval(() => {
  tickCountdown()
  refresh().catch(() => {})
}, 2000)

refresh().catch((err) => setMessage(err && err.message ? err.message : 'Setup unavailable'))
