'use strict'

const {
  getOrCreateDeviceId,
  getConfiguredHostname,
  markSetupComplete,
  isSetupComplete,
  storeCredentials,
  getStoredDeviceToken
} = require('./device-id')
const { buildDeviceInfo, primaryLanMac, collectNetworkInterfaces, primaryLanIp } = require('./device-info')
const { postJson } = require('./registration')
const { getLoggers } = require('./logger')
const { isValidHost } = require('./config-template')
const configService = require('./config-service')
const { pairingFailureHelp } = require('./pairing-help')

let pairingState = {
  status: 'idle',
  sessionId: null,
  expiresAt: null,
  otp: null,
  message: null,
  help: []
}
let statusTimer = null

function hostnameIsValid(hostname) {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(String(hostname || '').trim())
}

function parseServiceTarget(value) {
  const text = String(value || '').trim()
  if (!text || text.length > 253) {
    return null
  }
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return null
      }
      if (!isValidHost(url.hostname)) {
        return null
      }
      const port = url.port
        ? Number(url.port)
        : (url.protocol === 'https:' ? 443 : 80)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return null
      }
      return { host: url.hostname, port }
    } catch {
      return null
    }
  }
  const hostPort = text.match(/^([^:]+):(\d{1,5})$/)
  if (hostPort) {
    const port = Number(hostPort[2])
    if (!isValidHost(hostPort[1]) || port < 1 || port > 65535) {
      return null
    }
    return { host: hostPort[1], port }
  }
  if (!isValidHost(text)) {
    return null
  }
  return { host: text, port: null }
}

function currentServiceHost() {
  const values = configService.getValues() || {}
  return values.HOST || '127.0.0.1'
}

function getSetupState() {
  const info = buildDeviceInfo()
  const values = configService.getValues() || {}
  return {
    deviceId: info.deviceId,
    hostname: info.hostname,
    serviceHost: currentServiceHost(),
    controllerPort: Number(values.CONTROLLER_PORT) || 80,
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
    help: pairingState.help || [],
    hostname: getConfiguredHostname() || buildDeviceInfo().hostname,
    serviceHost: currentServiceHost(),
    deviceId: getOrCreateDeviceId()
  }
}

function serviceContext() {
  const values = configService.getValues() || {}
  return {
    serviceHost: currentServiceHost(),
    controllerPort: Number(values.CONTROLLER_PORT) || 80
  }
}

function applyPairingFailure(error) {
  const help = pairingFailureHelp(error, serviceContext())
  pairingState.status = pairingState.status === 'locked' || pairingState.status === 'expired'
    ? pairingState.status
    : 'error'
  pairingState.message = help.summary
  pairingState.help = help.steps
  return help
}

function saveServiceHost(value) {
  const target = parseServiceTarget(value)
  if (!target) {
    throw new Error('Enter the CLEVER Server hostname or IP address')
  }
  const partial = { HOST: target.host }
  if (target.port) {
    partial.CONTROLLER_PORT = target.port
  }
  configService.updateValues(partial)
  markSetupComplete()
  try {
    require('./registration').announce().catch(() => {})
  } catch {
    // announce is retried by the registration loop
  }
  return getSetupState()
}

function saveHostname(hostname) {
  return saveServiceHost(hostname)
}

async function startPairing() {
  const { playerLog, errorLog } = getLoggers()
  if (!parseServiceTarget(currentServiceHost())) {
    const help = applyPairingFailure(new Error('Set the CLEVER Server host before starting pairing'))
    const err = new Error(help.summary)
    err.help = help.steps
    throw err
  }
  const info = buildDeviceInfo()
  const hostname = getConfiguredHostname() || info.hostname
  try {
    const result = await postJson('/api/player/pairing/start', Object.assign({}, info, {
      hostname
    }))
    pairingState = {
      status: 'waiting_otp',
      sessionId: result.sessionId,
      expiresAt: result.expiresAt,
      otp: result.otp,
      message: 'Enter this OTP in CLEVER Server to activate the device',
      help: []
    }
    markSetupComplete()
    startStatusPoll()
    playerLog.info('Pairing challenge received', {
      deviceId: info.deviceId,
      expiresAt: result.expiresAt
    })
    return publicPairingState()
  } catch (err) {
    const help = applyPairingFailure(err)
    errorLog.warn('Pairing start failed', pairingState.message)
    const wrapped = new Error(help.summary)
    wrapped.help = help.steps
    wrapped.statusCode = err && err.statusCode
    throw wrapped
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
      pairingState.help = claimed ? [] : [
        'CLEVER Server accepted the OTP, but this player has not stored the device credentials yet.',
        'Keep this player open and connected to the saved CLEVER Server host.',
        'If this message stays, start pairing again and activate the new OTP.'
      ]
      stopStatusPoll()
      const commandLoop = require('./command-loop')
      commandLoop.startCommandLoop()
      return publicPairingState()
    }
    if (result.lockedUntil) {
      pairingState.status = 'locked'
      const locked = pairingFailureHelp(new Error('Pairing is temporarily locked after repeated invalid attempts'), serviceContext())
      pairingState.message = locked.summary
      pairingState.help = locked.steps
    } else if (result.pairingStatus === 'waiting_otp') {
      pairingState.status = 'waiting_otp'
      pairingState.help = []
    } else if (pairingState.expiresAt && Date.parse(pairingState.expiresAt) <= Date.now()) {
      pairingState.status = 'expired'
      pairingState.otp = null
      const expired = pairingFailureHelp(new Error('OTP has expired. Request a new OTP on the Video Wall.'), serviceContext())
      pairingState.message = expired.summary
      pairingState.help = expired.steps
    }
  } catch (err) {
    const help = pairingFailureHelp(err, serviceContext())
    pairingState.message = help.summary
    pairingState.help = help.steps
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
  saveServiceHost,
  parseServiceTarget,
  startPairing,
  pollPairingStatus,
  publicPairingState,
  needsSetupScreen,
  isRegisteredDevice,
  hostnameIsValid,
  stopStatusPoll
}
