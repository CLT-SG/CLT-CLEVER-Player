'use strict'

const http = require('http')
const https = require('https')
const { URL } = require('url')
const configService = require('./config-service')
const {
  getOrCreateDeviceId,
  getStoredDeviceToken,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeDeviceToken,
  storeCredentials,
  clearCredentials,
  regenerateDeviceIdAfterCollision,
  getAppliedConfigRevision,
  storeAppliedConfigRevision
} = require('./device-id')
const { isPrivateHost } = require('./config-template')
const { verifyServerEndpoint, endpointChanged } = require('./server-endpoint')
const { certificateAllowed, fingerprintFromCert } = require('./tls-trust')
const { buildDeviceInfo } = require('./device-info')
const { getLoggers } = require('./logger')

let heartbeatTimer = null
let lastAppliedRevision = 0
let applyConfigHandler = null
let registrationLostHandler = null
let handlingLostRegistration = false
let applyingRevision = null
let pendingConfigError = null

function loadPersistedRevision() {
  try {
    lastAppliedRevision = Number(getAppliedConfigRevision()) || 0
  } catch {
    lastAppliedRevision = 0
  }
}

function connectionPath() {
  try {
    const host = new URL(controllerBase()).hostname
    return isPrivateHost(host) ? 'local' : 'internet'
  } catch {
    return 'internet'
  }
}

async function refreshAccessToken() {
  const refreshToken = getStoredRefreshToken()
  if (!refreshToken) return null
  try {
    const result = await postJson('/api/player/token/refresh', {
      deviceId: getOrCreateDeviceId(),
      refreshToken
    })
    if (result && result.accessToken) {
      storeCredentials(result)
      return result.accessToken
    }
  } catch {
    return null
  }
  return null
}

function controllerBase() {
  const values = configService.getValues()
  const host = values.HOST || '127.0.0.1'
  const port = Number(values.CONTROLLER_PORT) || 80
  const proto = values.CONTROLLER_PROTOCOL === 'https' || port === 443 ? 'https' : 'http'
  const defaultPort = proto === 'https' ? 443 : 80
  if (Number(port) === defaultPort) {
    return `${proto}://${host}`
  }
  return `${proto}://${host}:${port}`
}

function requestJson(method, pathname, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let url
    try {
      url = new URL(pathname, controllerBase())
    } catch (err) {
      return reject(err)
    }
    const payload = body == null ? null : Buffer.from(JSON.stringify(body || {}))
    const lib = url.protocol === 'https:' ? https : http
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: method || 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload ? payload.length : 0,
        Accept: 'application/json'
      },
      timeout: timeoutMs || 8000,
      rejectUnauthorized: url.protocol === 'https:',
      checkServerIdentity: url.protocol === 'https:'
        ? (hostname, cert) => {
            const defaultCheck = require('tls').checkServerIdentity(hostname, cert)
            if (!defaultCheck) return undefined
            if (certificateAllowed(hostname, cert)) return undefined
            const err = defaultCheck
            err.fingerprint = fingerprintFromCert(cert)
            return err
          }
        : undefined
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = text ? JSON.parse(text) : {}
        } catch {
          json = { raw: text }
        }
        if (res.statusCode >= 400) {
          const err = new Error((json && json.message) || `HTTP ${res.statusCode}`)
          err.statusCode = res.statusCode
          err.body = json
          return reject(err)
        }
        resolve(json)
      })
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy(new Error('timeout'))
    })
    if (payload) req.write(payload)
    req.end()
  })
}

function postJson(pathname, body, timeoutMs) {
  return requestJson('POST', pathname, body, timeoutMs)
}

function getJson(pathname, timeoutMs) {
  return requestJson('GET', pathname, null, timeoutMs)
}

function setApplyConfigHandler(fn) {
  applyConfigHandler = typeof fn === 'function' ? fn : null
}

function setRegistrationLostHandler(fn) {
  registrationLostHandler = typeof fn === 'function' ? fn : null
}

function isLostRegistrationError(err) {
  if (!err || (err.statusCode !== 422 && err.statusCode !== 403)) return false
  const message = String(err.message || '').toLowerCase()
  return message.includes('revoked')
    || message.includes('not registered')
    || message.includes('invalid or missing devicetoken')
    || message.includes('device is not authorized')
    || message.includes('device not found')
}

async function handleLostRegistration(err) {
  if (!isLostRegistrationError(err) || handlingLostRegistration) return false
  handlingLostRegistration = true
  const hadCredential = Boolean(getStoredDeviceToken() || getStoredAccessToken())
  try {
    clearCredentials()
    stopHeartbeatLoop()
    try {
      require('./command-loop').stopCommandLoop()
    } catch {
      // command loop may not be running
    }
    const claimed = await tryClaimPendingToken(getOrCreateDeviceId())
    if (claimed) return true
    if (hadCredential && registrationLostHandler) {
      await registrationLostHandler()
    }
    return false
  } finally {
    handlingLostRegistration = false
  }
}

function currentAppliedRole() {
  const values = configService.getValues()
  const role = String(values.CTRL_TYPE || values.ctrltype || '').toLowerCase()
  return role === 'console' ? 'console' : 'videowall'
}

async function tryClaimPendingToken(deviceId) {
  try {
    const result = await postJson('/api/player/claim', {
      deviceId,
      sessionId: require('./device-id').getStoredPairingSessionId() || undefined
    })
    if (result && result.deviceToken) {
      storeCredentials(result)
      return result.deviceToken
    }
  } catch {
    // no pending claim
  }
  return null
}

async function announce() {
  const { playerLog, errorLog } = getLoggers()
  loadPersistedRevision()
  const info = buildDeviceInfo()
  let token = getStoredDeviceToken()
  if (!token) {
    token = await tryClaimPendingToken(info.deviceId)
  }
  const body = Object.assign({}, info, {
    deviceToken: token || undefined,
    accessToken: getStoredAccessToken() || undefined,
    configAppliedRevision: lastAppliedRevision,
    appliedRole: currentAppliedRole(),
    connectionPath: connectionPath()
  })
  try {
    const result = await postJson('/api/player/announce', body)
    playerLog.info('Announced to CLEVER Server', {
      registrationStatus: result.registrationStatus,
      deviceId: info.deviceId
    })
    if (result.deviceToken) {
      storeCredentials(result)
    }
    if (result.registrationStatus === 'registered' && !getStoredDeviceToken()) {
      await tryClaimPendingToken(info.deviceId)
    }
    await maybeApplyDesiredConfig(result)
    return result
  } catch (err) {
    if (err && err.statusCode === 409 && String(err.message || '').includes('device_id_collision')) {
      regenerateDeviceIdAfterCollision()
      return announce()
    }
    if (isLostRegistrationError(err)) {
      const claimed = await handleLostRegistration(err)
      if (claimed) {
        return announce()
      }
      throw err
    }
    if (err && (err.statusCode === 422 || err.statusCode === 403)) {
      const claimed = await tryClaimPendingToken(info.deviceId)
      if (claimed) {
        return announce()
      }
    }
    errorLog.warn('Player announce failed', err && err.message)
    throw err
  }
}

async function maybeApplyDesiredConfig(result) {
  const { playerLog, errorLog } = getLoggers()
  if (!result) return false

  const revision = Number(result.configRevision) || 0
  const desired = result.desiredConfig
  if (!desired || revision <= lastAppliedRevision) {
    return false
  }
  if (applyingRevision === revision) {
    return false
  }

  applyingRevision = revision
  pendingConfigError = null
  try {
    const previousRole = currentAppliedRole()
    const desiredRole = normalizeRole(desired.deviceRole || result.deviceRole || result.desiredRole)

    if (applyConfigHandler) {
      await applyConfigHandler(desired, revision, {
        previousRole,
        desiredRole,
        videowallId: result.videowallId || desired.videowallId,
        templateId: result.templateId || desired.templateId
      })
    } else {
      applyDesiredConfigLocally(desired)
      if (desiredRole) {
        configService.updateValues({ CTRL_TYPE: desiredRole })
      }
    }

    // Only acknowledge after runtime application succeeds.
    lastAppliedRevision = revision
    storeAppliedConfigRevision(revision)
    playerLog.info('Applied desired config revision', {
      revision,
      previousRole,
      appliedRole: currentAppliedRole(),
      desiredRole
    })
    return true
  } catch (err) {
    pendingConfigError = String(err && err.message ? err.message : err)
    errorLog.warn('Failed applying desired config', pendingConfigError)
    return false
  } finally {
    applyingRevision = null
  }
}

function normalizeRole(role) {
  const value = String(role || '').toLowerCase()
  return value === 'console' ? 'console' : (value === 'videowall' ? 'videowall' : null)
}

async function heartbeat() {
  const { errorLog } = getLoggers()
  loadPersistedRevision()
  const info = buildDeviceInfo()
  let token = getStoredDeviceToken()
  if (!token) {
    token = await tryClaimPendingToken(info.deviceId)
  }

  const reportedConfig = Object.assign({}, info.reportedConfig || {}, {
    appliedRole: currentAppliedRole(),
    deviceRole: currentAppliedRole(),
    ctrlType: currentAppliedRole(),
    configAppliedRevision: lastAppliedRevision
  })

  const body = Object.assign({}, info, {
    deviceToken: token || undefined,
    accessToken: getStoredAccessToken() || undefined,
    configAppliedRevision: lastAppliedRevision,
    appliedRole: currentAppliedRole(),
    reportedRole: currentAppliedRole(),
    reportedConfig,
    configError: pendingConfigError || undefined,
    connectionPath: connectionPath()
  })

  try {
    const result = await postJson('/api/player/heartbeat', body)
    if (result.deviceToken) {
      storeCredentials(result)
    }
    applyAuthenticatedServerEndpoint(result, token)

    const pendingRevision = Number(result.configRevision) || 0
    // Pending revisions must go through maybeApplyDesiredConfig so the apply
    // handler can detect template/wall changes and reload preview. Writing
    // TEMPLATE_ID here first made templateOrWallChanged look false.
    if (pendingRevision > lastAppliedRevision) {
      const applied = await maybeApplyDesiredConfig(result)
      if (applied) {
        pendingConfigError = null
        // One-shot acknowledgment heartbeat with the new applied role (no recurse loop).
        return acknowledgeAppliedConfig()
      }
      return result
    }

    // Already synced — keep local ids aligned without a reload cycle.
    const updates = {}
    if (result.videowallId != null && result.videowallId !== '') {
      updates.VIDEOWALL_ID = String(result.videowallId)
    }
    if (result.templateId != null && result.templateId !== '') {
      updates.TEMPLATE_ID = String(result.templateId)
    }
    if (Object.keys(updates).length) {
      configService.updateValues(updates)
    }

    return result
  } catch (err) {
    if (isLostRegistrationError(err)) {
      const claimed = await handleLostRegistration(err)
      if (claimed) {
        return heartbeat()
      }
    }
    errorLog.warn('Player heartbeat failed', err && err.message)
    throw err
  }
}

async function acknowledgeAppliedConfig() {
  const info = buildDeviceInfo()
  const token = getStoredDeviceToken()
  const body = Object.assign({}, info, {
    deviceToken: token || undefined,
    configAppliedRevision: lastAppliedRevision,
    appliedRole: currentAppliedRole(),
    reportedRole: currentAppliedRole(),
    reportedConfig: Object.assign({}, info.reportedConfig || {}, {
      appliedRole: currentAppliedRole(),
      deviceRole: currentAppliedRole(),
      ctrlType: currentAppliedRole(),
      configAppliedRevision: lastAppliedRevision
    })
  })
  return postJson('/api/player/heartbeat', body)
}

/**
 * Immediate pull triggered by CLEVER Server NotifyPlayerConfigSyncJob.
 */
async function pullAndApplyConfig() {
  return heartbeat()
}

function applyAuthenticatedServerEndpoint(result, deviceToken) {
  const { playerLog, errorLog } = getLoggers()
  const endpoint = result && result.serverEndpoint
  if (!endpoint) return false
  const token = deviceToken || getStoredDeviceToken()
  if (!verifyServerEndpoint(endpoint, token)) {
    errorLog.warn('Ignored unauthenticated CLEVER-Service endpoint update')
    return false
  }
  const values = configService.getValues()
  if (!endpointChanged(values, endpoint)) {
    return false
  }
  // Server switching is an explicit operator action. Heartbeat announcements
  // must not replace the configured CLEVER-Service URL.
  playerLog.info('Ignored automatic CLEVER-Service endpoint change; use Change Server on the player', {
    host: endpoint.host,
    port: endpoint.port,
    protocol: endpoint.protocol,
    revision: endpoint.revision
  })
  return false
}

function applyDesiredConfigLocally(config) {
  if (!config || typeof config !== 'object') return
  const updates = {}
  const role = normalizeRole(config.deviceRole || config.ctrlType)
  if (role) updates.CTRL_TYPE = role
  if (config.videowallId != null && config.videowallId !== '') {
    updates.VIDEOWALL_ID = String(config.videowallId)
  }
  if (config.templateId != null && config.templateId !== '') {
    updates.TEMPLATE_ID = String(config.templateId)
  }
  if (typeof config.fullscreen === 'boolean') updates.FULLSCREEN = config.fullscreen
  if (typeof config.kioskMode === 'boolean') updates.KIOSK_MODE = config.kioskMode
  if (typeof config.alwaysOnTop === 'boolean') updates.ALWAYS_ON_TOP = config.alwaysOnTop
  if (typeof config.logLevel === 'string') updates.LOG_LEVEL = config.logLevel
  if (typeof config.heartbeatInterval === 'number') updates.HEARTBEAT_INTERVAL = config.heartbeatInterval
  if (Object.keys(updates).length) {
    configService.updateValues(updates)
  }
}

function startHeartbeatLoop() {
  stopHeartbeatLoop()
  loadPersistedRevision()
  const values = configService.getValues()
  const intervalSec = Math.max(10, Number(values.HEARTBEAT_INTERVAL) || 30)
  const tick = () => {
    heartbeat().catch(() => {})
  }
  tick()
  heartbeatTimer = setInterval(tick, intervalSec * 1000)
  if (heartbeatTimer.unref) heartbeatTimer.unref()
}

function stopHeartbeatLoop() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

function getLastAppliedRevision() {
  loadPersistedRevision()
  return lastAppliedRevision
}

module.exports = {
  announce,
  heartbeat,
  pullAndApplyConfig,
  startHeartbeatLoop,
  stopHeartbeatLoop,
  setApplyConfigHandler,
  setRegistrationLostHandler,
  isLostRegistrationError,
  handleLostRegistration,
  applyDesiredConfigLocally,
  getOrCreateDeviceId,
  currentAppliedRole,
  getLastAppliedRevision,
  controllerBase,
  applyAuthenticatedServerEndpoint,
  postJson,
  getJson,
  connectionPath,
  refreshAccessToken,
  clearCredentials
}
