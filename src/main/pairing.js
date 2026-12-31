'use strict'

const {
  getOrCreateDeviceId,
  getConfiguredHostname,
  markSetupComplete,
  isSetupComplete,
  storeCredentials,
  getStoredDeviceToken,
  storePairingSessionId,
  getStoredPairingSessionId,
  clearServerBinding
} = require('./device-id')
const { buildDeviceInfo, primaryLanMac, collectNetworkInterfaces, primaryLanIp } = require('./device-info')
const { postJson, getJson, controllerBase } = require('./registration')
const { getLoggers } = require('./logger')
const { isValidHost, isPrivateHost } = require('./config-template')
const configService = require('./config-service')
const { pairingFailureHelp } = require('./pairing-help')
const { trustCertificate } = require('./tls-trust')

let pairingState = {
  status: 'idle',
  sessionId: null,
  expiresAt: null,
  otp: null,
  message: null,
  help: [],
  serverIdentity: null
}
let statusTimer = null
let lastConnection = {
  ok: false,
  message: null,
  identity: null,
  fingerprint: null
}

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
      return {
        host: url.hostname,
        port,
        protocol: url.protocol === 'https:' ? 'https' : 'http',
        href: url.origin
      }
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
    return {
      host: hostPort[1],
      port,
      protocol: port === 443 ? 'https' : 'http',
      href: null
    }
  }
  if (!isValidHost(text)) {
    return null
  }
  return { host: text, port: null, protocol: null, href: null }
}

function currentServiceHost() {
  const values = configService.getValues() || {}
  return values.HOST || '127.0.0.1'
}

function currentServiceUrl() {
  try {
    return controllerBase()
  } catch {
    return currentServiceHost()
  }
}

function getSetupState() {
  const info = buildDeviceInfo()
  const values = configService.getValues() || {}
  return {
    deviceId: info.deviceId,
    hostname: info.hostname,
    os: info.os,
    appVersion: info.appVersion,
    serviceHost: currentServiceHost(),
    serviceUrl: currentServiceUrl(),
    controllerPort: Number(values.CONTROLLER_PORT) || 80,
    controllerProtocol: values.CONTROLLER_PROTOCOL || 'http',
    macAddress: primaryLanMac(),
    ip: primaryLanIp(),
    networkInterfaces: collectNetworkInterfaces(),
    setupComplete: isSetupComplete(),
    registered: Boolean(getStoredDeviceToken()),
    connection: lastConnection,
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
    serviceUrl: currentServiceUrl(),
    deviceId: getOrCreateDeviceId(),
    serverIdentity: pairingState.serverIdentity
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

function persistServiceTarget(target) {
  const partial = { HOST: target.host }
  let port = target.port
  let protocol = target.protocol
  // A public hostname without a scheme is the internet deployment case.
  // Private addresses keep the existing LAN defaults unless the operator typed a URL.
  if (!protocol && !port && target.host && !isPrivateHost(target.host)) {
    protocol = 'https'
    port = 443
  } else if (!protocol && !port && target.host && isPrivateHost(target.host)) {
    protocol = 'http'
    port = 80
  }
  if (port) {
    partial.CONTROLLER_PORT = port
  }
  if (protocol) {
    partial.CONTROLLER_PROTOCOL = protocol
  }
  configService.updateValues(partial)
}

async function testServerConnection(value) {
  const target = parseServiceTarget(value)
  if (!target) {
    const err = new Error('Enter a valid CLEVER-Service URL, hostname, or host:port')
    err.help = pairingFailureHelp(err, serviceContext()).steps
    throw err
  }
  persistServiceTarget(target)
  try {
    const identity = await getJson('/api/player/identity', 8000)
    if (!identity || identity.service !== 'CLEVER-Service') {
      throw new Error('The server did not identify itself as CLEVER-Service')
    }
    lastConnection = {
      ok: true,
      message: 'Connected to ' + (identity.serverInstance || target.host),
      identity,
      fingerprint: null
    }
    pairingState.serverIdentity = identity
    return {
      ok: true,
      target,
      identity,
      state: getSetupState()
    }
  } catch (err) {
    lastConnection = {
      ok: false,
      message: err && err.message,
      identity: null,
      fingerprint: err && err.fingerprint ? err.fingerprint : null
    }
    const help = pairingFailureHelp(err, {
      serviceHost: target.host,
      controllerPort: target.port
    })
    const wrapped = new Error(help.summary)
    wrapped.help = help.steps
    wrapped.statusCode = err && err.statusCode
    wrapped.code = err && err.code
    wrapped.fingerprint = lastConnection.fingerprint
    throw wrapped
  }
}

function saveServiceHost(value) {
  const target = parseServiceTarget(value)
  if (!target) {
    throw new Error('Enter the CLEVER-Service URL, hostname, or IP address')
  }
  persistServiceTarget(target)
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

async function connectAndPair(value) {
  const result = await testServerConnection(value)
  const pairing = await startPairing()
  return Object.assign({}, result, { pairing, state: getSetupState() })
}

async function startPairing() {
  const { playerLog, errorLog } = getLoggers()
  if (!parseServiceTarget(currentServiceHost()) && !parseServiceTarget(currentServiceUrl())) {
    const help = applyPairingFailure(new Error('Set the CLEVER-Service URL before starting pairing'))
    const err = new Error(help.summary)
    err.help = help.steps
    throw err
  }
  const info = buildDeviceInfo()
  const hostname = getConfiguredHostname() || info.hostname
  try {
    const result = await postJson('/api/player/pairing/start', Object.assign({}, info, {
      hostname,
      serverUrl: currentServiceUrl()
    }))
    pairingState = {
      status: 'waiting_otp',
      sessionId: result.sessionId,
      expiresAt: result.expiresAt,
      otp: result.otp,
      message: 'Waiting for administrator approval',
      help: [],
      serverIdentity: pairingState.serverIdentity
    }
    storePairingSessionId(result.sessionId)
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
      sessionId: pairingState.sessionId || getStoredPairingSessionId()
    })
    if (result.registered) {
      const claimed = await registrationClaim()
      pairingState.status = 'registered'
      pairingState.otp = null
      pairingState.message = claimed ? 'Device registered' : 'Registered. Waiting for credential claim.'
      pairingState.help = claimed ? [] : [
        'CLEVER-Service accepted the pairing code, but this player has not stored the device credentials yet.',
        'Keep this player open and connected to the configured CLEVER-Service URL.',
        'If this message stays, regenerate the pairing code and ask an administrator to approve the new code.'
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
    } else if (result.sessionStatus === 'rejected' || result.sessionStatus === 'cancelled') {
      pairingState.status = 'error'
      pairingState.otp = null
      pairingState.message = 'The pairing request was cancelled or rejected.'
    } else if (result.pairingStatus === 'waiting_otp') {
      pairingState.status = 'waiting_otp'
      pairingState.message = 'Waiting for administrator approval'
      pairingState.help = []
    } else if (pairingState.expiresAt && Date.parse(pairingState.expiresAt) <= Date.now()) {
      pairingState.status = 'expired'
      pairingState.otp = null
      const expired = pairingFailureHelp(new Error('Expired code'), serviceContext())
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
  try {
    const result = await postJson('/api/player/claim', {
      deviceId: getOrCreateDeviceId(),
      sessionId: pairingState.sessionId || getStoredPairingSessionId()
    })
    if (result && result.deviceToken) {
      storeCredentials(result)
      return true
    }
  } catch {
    // claim window may already have been consumed by announce
  }
  return Boolean(getStoredDeviceToken())
}

async function cancelPairing() {
  stopStatusPoll()
  try {
    await postJson('/api/player/pairing/cancel', {
      deviceId: getOrCreateDeviceId(),
      sessionId: pairingState.sessionId || getStoredPairingSessionId()
    })
  } catch {
    // local cancel still clears the displayed code
  }
  pairingState = {
    status: 'idle',
    sessionId: null,
    expiresAt: null,
    otp: null,
    message: 'Pairing cancelled',
    help: [],
    serverIdentity: pairingState.serverIdentity
  }
  storePairingSessionId(null)
  return publicPairingState()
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

async function changeServer(value, confirmed) {
  if (!confirmed) {
    const err = new Error('Confirm that the existing registration will be disconnected before changing servers')
    throw err
  }
  try {
    require('./command-loop').stopCommandLoop()
  } catch {
    // ignore
  }
  try {
    require('./registration').stopHeartbeatLoop()
  } catch {
    // ignore
  }
  stopStatusPoll()
  clearServerBinding()
  pairingState = {
    status: 'idle',
    sessionId: null,
    expiresAt: null,
    otp: null,
    message: null,
    help: [],
    serverIdentity: null
  }
  lastConnection = { ok: false, message: null, identity: null, fingerprint: null }
  if (value) {
    return connectAndPair(value)
  }
  return getSetupState()
}

function pinServerCertificate(hostname, fingerprint) {
  return trustCertificate(hostname || currentServiceHost(), fingerprint)
}

module.exports = {
  getSetupState,
  saveHostname,
  saveServiceHost,
  parseServiceTarget,
  testServerConnection,
  connectAndPair,
  startPairing,
  pollPairingStatus,
  cancelPairing,
  changeServer,
  pinServerCertificate,
  publicPairingState,
  needsSetupScreen,
  isRegisteredDevice,
  hostnameIsValid,
  stopStatusPoll
}
