'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { getAppDir } = require('./paths')

const FILE_NAME = 'device-id.json'

function deviceIdPath() {
  return path.join(getAppDir(), FILE_NAME)
}

function isPermanentDeviceId(value) {
  return typeof value === 'string' && /^\d{16}$/.test(value)
}

function generatePermanentDeviceId() {
  // 16 decimal digits, including leading zeros. Stored as a string.
  let digits = ''
  while (digits.length < 16) {
    digits += String(crypto.randomInt(0, 10))
  }
  return digits
}

function readRaw() {
  const file = deviceIdPath()
  try {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8')) || {}
    }
  } catch {
    // regenerate below
  }
  return {}
}

function persist(data) {
  const file = deviceIdPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    // Windows may ignore POSIX modes.
  }
  return data
}

/**
 * Stable CLEVER-Player device identity. Survives IP, hostname, and DHCP changes.
 * New installations receive a 16-digit ID. An existing UUID is preserved as
 * legacyDeviceId so CLEVER Server can migrate the registered row.
 */
function getOrCreateDeviceId() {
  const raw = readRaw()
  if (isPermanentDeviceId(raw.deviceId)) {
    return raw.deviceId
  }

  const next = {
    deviceId: generatePermanentDeviceId(),
    createdAt: raw.createdAt || new Date().toISOString(),
    hostname: raw.hostname || null,
    setupComplete: !!raw.setupComplete,
    deviceToken: raw.deviceToken || null,
    refreshToken: raw.refreshToken || null,
    accessToken: raw.accessToken || null,
    accessExpiresAt: raw.accessExpiresAt || null,
    configAppliedRevision: raw.configAppliedRevision || 0
  }
  if (typeof raw.deviceId === 'string' && raw.deviceId.length >= 8) {
    next.legacyDeviceId = raw.deviceId
  } else if (raw.legacyDeviceId) {
    next.legacyDeviceId = raw.legacyDeviceId
  }

  try {
    persist(Object.assign({}, raw, next))
  } catch {
    // still return the generated id for this process
  }
  return next.deviceId
}

function getLegacyDeviceId() {
  getOrCreateDeviceId()
  const raw = readRaw()
  return raw.legacyDeviceId || null
}

function getCreatedAt() {
  getOrCreateDeviceId()
  return readRaw().createdAt || null
}

function getConfiguredHostname() {
  const raw = readRaw()
  return raw.hostname ? String(raw.hostname) : null
}

function setConfiguredHostname(hostname) {
  return writeDeviceFile({ hostname: String(hostname || '').trim() })
}

function isSetupComplete() {
  return !!readRaw().setupComplete
}

function markSetupComplete() {
  return writeDeviceFile({ setupComplete: true })
}

function regenerateDeviceIdAfterCollision() {
  const raw = readRaw()
  if (raw.deviceToken) {
    return raw.deviceId
  }
  const deviceId = generatePermanentDeviceId()
  writeDeviceFile({ deviceId, collisionRotatedAt: new Date().toISOString() })
  return deviceId
}

function getStoredDeviceToken() {
  const raw = readDeviceFile()
  return raw && raw.deviceToken ? String(raw.deviceToken) : null
}

function getStoredRefreshToken() {
  const raw = readDeviceFile()
  return raw && raw.refreshToken ? String(raw.refreshToken) : null
}

function getStoredAccessToken() {
  const raw = readDeviceFile()
  return raw && raw.accessToken ? String(raw.accessToken) : null
}

function readDeviceFile() {
  getOrCreateDeviceId()
  return readRaw()
}

function writeDeviceFile(patch) {
  const data = Object.assign({ deviceId: getOrCreateDeviceId() }, readRaw(), patch || {})
  return persist(data)
}

function storeDeviceToken(token) {
  writeDeviceFile({
    deviceToken: token ? String(token) : null,
    tokenUpdatedAt: new Date().toISOString()
  })
}

function storeCredentials(bundle) {
  if (!bundle || typeof bundle !== 'object') return
  writeDeviceFile({
    deviceToken: bundle.deviceToken ? String(bundle.deviceToken) : getStoredDeviceToken(),
    refreshToken: bundle.refreshToken ? String(bundle.refreshToken) : readRaw().refreshToken || null,
    accessToken: bundle.accessToken ? String(bundle.accessToken) : readRaw().accessToken || null,
    accessExpiresAt: bundle.accessExpiresAt || readRaw().accessExpiresAt || null,
    tokenUpdatedAt: new Date().toISOString()
  })
}

function clearCredentials() {
  writeDeviceFile({
    deviceToken: null,
    refreshToken: null,
    accessToken: null,
    accessExpiresAt: null,
    setupComplete: false,
    pairingSessionId: null
  })
}

function clearServerBinding() {
  writeDeviceFile({
    deviceToken: null,
    refreshToken: null,
    accessToken: null,
    accessExpiresAt: null,
    setupComplete: false,
    pairingSessionId: null,
    configAppliedRevision: 0
  })
}

function storePairingSessionId(sessionId) {
  writeDeviceFile({ pairingSessionId: sessionId ? String(sessionId) : null })
}

function getStoredPairingSessionId() {
  const raw = readDeviceFile()
  return raw && raw.pairingSessionId ? String(raw.pairingSessionId) : null
}

function getAppliedConfigRevision() {
  const raw = readDeviceFile()
  const value = Number(raw.configAppliedRevision)
  return Number.isFinite(value) && value >= 0 ? value : 0
}

function storeAppliedConfigRevision(revision) {
  const value = Number(revision)
  writeDeviceFile({
    configAppliedRevision: Number.isFinite(value) && value >= 0 ? value : 0,
    configAppliedAt: new Date().toISOString()
  })
}

function rememberCommandId(commandId) {
  if (!commandId) return false
  const raw = readDeviceFile()
  const seen = Array.isArray(raw.executedCommandIds) ? raw.executedCommandIds : []
  if (seen.includes(commandId)) {
    return false
  }
  seen.push(commandId)
  writeDeviceFile({ executedCommandIds: seen.slice(-200) })
  return true
}

function hasExecutedCommand(commandId) {
  if (!commandId) return false
  const seen = readDeviceFile().executedCommandIds
  return Array.isArray(seen) && seen.includes(commandId)
}

module.exports = {
  getOrCreateDeviceId,
  getLegacyDeviceId,
  getCreatedAt,
  getConfiguredHostname,
  setConfiguredHostname,
  isSetupComplete,
  markSetupComplete,
  isPermanentDeviceId,
  generatePermanentDeviceId,
  regenerateDeviceIdAfterCollision,
  getStoredDeviceToken,
  getStoredRefreshToken,
  getStoredAccessToken,
  storeDeviceToken,
  storeCredentials,
  clearCredentials,
  clearServerBinding,
  storePairingSessionId,
  getStoredPairingSessionId,
  getAppliedConfigRevision,
  storeAppliedConfigRevision,
  rememberCommandId,
  hasExecutedCommand,
  deviceIdPath
}
