'use strict'

const http = require('http')
const {
  getOrCreateDeviceId,
  getStoredDeviceToken,
  getStoredAccessToken,
  rememberCommandId,
  hasExecutedCommand
} = require('./device-id')
const { postJson, refreshAccessToken } = require('./registration')
const { getLoggers } = require('./logger')

let timer = null
let running = false

function localPath(action) {
  if (action === 'push') return '/api/push'
  if (action === 'pushFromConsole') return '/api/pushFromConsole'
  if (action === 'mute_update') return '/api/mute_update'
  if (action === 'overlay_update') return '/api/overlay_update'
  if (action === 'config_sync') return '/api/config_sync'
  if (action === 'screenshot') return '/api/getScreenshot'
  return '/api/sync'
}

function postLocal(pathname, body, commandId) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body || {}))
    const req = http.request({
      hostname: '127.0.0.1',
      port: 9000,
      path: pathname,
      method: pathname === '/api/getScreenshot' ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        'X-Clever-Command-Id': commandId || ''
      },
      timeout: 8000
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks),
          contentType: res.headers['content-type'] || ''
        })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (pathname !== '/api/getScreenshot') {
      req.write(payload)
    }
    req.end()
  })
}

async function uploadScreenshot(imageBuffer) {
  const token = getStoredDeviceToken()
  if (!token || !imageBuffer) return
  await postJson('/api/player/screenshot', {
    deviceId: getOrCreateDeviceId(),
    deviceToken: token,
    accessToken: getStoredAccessToken() || undefined,
    image: imageBuffer.toString('base64')
  }, 15000)
}

async function executeCommand(command) {
  const commandId = command && command.commandId
  if (!commandId) return
  if (hasExecutedCommand(commandId)) {
    await ack(commandId, true)
    return
  }
  const action = command.action || 'sync'
  const payload = Object.assign({}, command.payload || {}, { commandId, action })
  const result = await postLocal(localPath(action), payload, commandId)
  const ok = result.status >= 200 && result.status < 300
  if (action === 'screenshot' && ok) {
    await uploadScreenshot(result.body)
  }
  await ack(commandId, ok)
}

async function ack(commandId, ok) {
  try {
    await postJson('/api/player/commands/ack', {
      deviceId: getOrCreateDeviceId(),
      deviceToken: getStoredDeviceToken(),
      accessToken: getStoredAccessToken() || undefined,
      commandId,
      ok
    })
  } catch {
    // retry on the next poll if the command is redelivered
  }
}

async function pollOnce() {
  const { errorLog } = getLoggers()
  if (!getStoredDeviceToken() && !getStoredAccessToken()) {
    return
  }
  try {
    const result = await postJson('/api/player/commands', {
      deviceId: getOrCreateDeviceId(),
      deviceToken: getStoredDeviceToken() || undefined,
      accessToken: getStoredAccessToken() || undefined
    })
    const commands = (result && result.commands) || []
    for (const command of commands) {
      await executeCommand(command)
    }
  } catch (err) {
    if (err && err.statusCode === 403) {
      await refreshAccessToken()
    }
    try {
      const registration = require('./registration')
      if (registration.isLostRegistrationError(err)) {
        await registration.handleLostRegistration(err)
      }
    } catch {
      // registration recovery is best-effort
    }
    errorLog.warn('Player command poll failed', err && err.message)
  }
}

function startCommandLoop() {
  if (running) return
  running = true
  const tick = () => {
    pollOnce().catch(() => {})
  }
  tick()
  timer = setInterval(tick, 2000)
  if (timer.unref) timer.unref()
}

function stopCommandLoop() {
  running = false
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

module.exports = {
  startCommandLoop,
  stopCommandLoop,
  executeCommand,
  localPath
}
