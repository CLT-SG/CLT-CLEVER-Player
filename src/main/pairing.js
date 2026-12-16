'use strict'

const {
  getOrCreateDeviceId,
  getConfiguredHostname,
  setConfiguredHostname,
  markSetupComplete,
  isSetupComplete,
  storeCredentials,
  getStoredDeviceToken
} = require('./device-id')
const { buildDeviceInfo, primaryLanMac, collectNetworkInterfaces, primaryLanIp } = require('./device-info')
const { postJson } = require('./registration')
const { getLoggers } = require('./logger')

let pairingState = {
  status: 'idle',
  sessionId: null,
  expiresAt: null,
  otp: null,
  message: null
}
let statusTimer = null

function hostnameIsValid(hostname) {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(String(hostname || '').trim())
}

function getSetupState() {
  const info = buildDeviceInfo()
  return {
    deviceId: info.deviceId,
    hostname: getConfiguredHostname() || info.hostname,
    macAddress: primaryLanMac(),
    ip: primaryLanIp(),
    networkInterfaces: collectNetworkInterfaces(),
    setupComplete: isSetupComplete(),
    registered: Boolean(getStoredDeviceToken()),
    pairing: publicPairingState()
  }
}

function publicPairingState() {
  return {
    status: pairingState.status,
    sessionId: pairingState.sessionId,
    expiresAt: pairingState.expiresAt,
    otp: pairingState.otp,
    message: pairingState.message,
    hostname: getConfiguredHostname(),
    deviceId: getOrCreateDeviceId()
  }
}

function saveHostname(hostname) {
  const value = String(hostname || '').trim()
  if (!hostnameIsValid(value)) {
    throw new Error('Hostname must be 1-63 letters, digits, or hyphens')
  }
  setConfiguredHostname(value)
  return getSetupState()
}

async function startPairing() {
  const { playerLog, errorLog } = getLoggers()
  const hostname = getConfiguredHostname()
  if (!hostnameIsValid(hostname)) {
    throw new Error('Set a hostname before starting pairing')
  }
  const info = buildDeviceInfo()
  try {
    const result = await postJson('/api/player/pairing/start', Object.assign({}, info, {
      hostname
    }))
    pairingState = {
      status: 'waiting_otp',
      sessionId: result.sessionId,
      expiresAt: result.expiresAt,
      otp: result.otp,
      message: 'Enter this OTP in CLEVER-Service to activate the device'
    }
    markSetupComplete()
    startStatusPoll()
    playerLog.info('Pairing challenge received', {
      deviceId: info.deviceId,
      expiresAt: result.expiresAt
    })
    return publicPairingState()
  } catch (err) {
    pairingState.status = 'error'
    pairingState.message = err && err.message ? err.message : 'Pairing failed'
    errorLog.warn('Pairing start failed', pairingState.message)
    throw err
  }
}

async function pollPairingStatus() {
  if (!pairingState.sessionId && !getStoredDeviceToken()) {
    return publicPairingState()
  }
  try {
    const result = await postJson('/api/player/pairing/status', {
      deviceId: getOrCreateDeviceId(),
      sessionId: pairingState.sessionId
    })
    if (result.registered) {
      const registration = require('./registration')
      const claimed = await registrationClaim()
      pairingState.status = 'registered'
      pairingState.otp = null
      pairingState.message = claimed ? 'Device registered' : 'Registered. Waiting for credential claim.'
      stopStatusPoll()
      const commandLoop = require('./command-loop')
      commandLoop.startCommandLoop()
      return publicPairingState()
    }
    if (result.lockedUntil) {
      pairingState.status = 'locked'
      pairingState.message = 'Too many invalid attempts. Try again later.'
    } else if (result.pairingStatus === 'waiting_otp') {
      pairingState.status = 'waiting_otp'
    } else if (pairingState.expiresAt && Date.parse(pairingState.expiresAt) <= Date.now()) {
      pairingState.status = 'expired'
      pairingState.otp = null
      pairingState.message = 'OTP expired. Request a new code.'
    }
  } catch (err) {
    pairingState.message = err && err.message ? err.message : 'Pairing status unavailable'
  }
  return publicPairingState()
}

async function registrationClaim() {
  const registration = require('./registration')
  try {
    const result = await postJson('/api/player/claim', { deviceId: getOrCreateDeviceId() })
    if (result && result.deviceToken) {
      storeCredentials(result)
      return true
    }
  } catch {
    // claim window may already have been consumed by announce
  }
  return Boolean(getStoredDeviceToken())
}

function startStatusPoll() {
  stopStatusPoll()
  statusTimer = setInterval(() => {
    pollPairingStatus().catch(() => {})
  }, 3000)
  if (statusTimer.unref) statusTimer.unref()
  pollPairingStatus().catch(() => {})
}

function stopStatusPoll() {
  if (statusTimer) {
    clearInterval(statusTimer)
    statusTimer = null
  }
}

function isRegisteredDevice() {
  return Boolean(getStoredDeviceToken())
}

function needsSetupScreen() {
  if (isRegisteredDevice()) return false
  return true
}

module.exports = {
  getSetupState,
  saveHostname,
  startPairing,
  pollPairingStatus,
  publicPairingState,
  needsSetupScreen,
  isRegisteredDevice,
  hostnameIsValid,
  stopStatusPoll
}
