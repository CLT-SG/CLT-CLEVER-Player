'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

test('permanent device ids are 16 digits and stable across hostname changes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clever-player-id-'))
  const paths = require('../src/main/paths')
  const original = paths.getAppDir
  paths.getAppDir = () => tmp
  delete require.cache[require.resolve('../src/main/device-id')]
  const deviceId = require('../src/main/device-id')

  const first = deviceId.getOrCreateDeviceId()
  assert.match(first, /^\d{16}$/)
  assert.equal(deviceId.getOrCreateDeviceId(), first)
  deviceId.setConfiguredHostname('Lobby-Wall')
  assert.equal(deviceId.getOrCreateDeviceId(), first)
  assert.equal(deviceId.getConfiguredHostname(), 'Lobby-Wall')

  const stored = JSON.parse(fs.readFileSync(path.join(tmp, 'device-id.json'), 'utf8'))
  assert.equal(typeof stored.deviceId, 'string')
  assert.equal(stored.deviceId, first)

  paths.getAppDir = original
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('legacy uuid is preserved while a permanent id is assigned', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clever-player-legacy-'))
  fs.writeFileSync(path.join(tmp, 'device-id.json'), JSON.stringify({
    deviceId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    createdAt: '2026-01-01T00:00:00.000Z'
  }))
  const paths = require('../src/main/paths')
  const original = paths.getAppDir
  paths.getAppDir = () => tmp
  delete require.cache[require.resolve('../src/main/device-id')]
  const deviceId = require('../src/main/device-id')
  const next = deviceId.getOrCreateDeviceId()
  assert.match(next, /^\d{16}$/)
  assert.equal(deviceId.getLegacyDeviceId(), 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
  paths.getAppDir = original
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('a stored device token ends setup and counts as registered', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clever-player-token-'))
  const paths = require('../src/main/paths')
  const original = paths.getAppDir
  paths.getAppDir = () => tmp
  delete require.cache[require.resolve('../src/main/device-id')]
  delete require.cache[require.resolve('../src/main/pairing')]
  const deviceId = require('../src/main/device-id')
  const pairing = require('../src/main/pairing')

  deviceId.getOrCreateDeviceId()
  assert.equal(pairing.needsSetupScreen(), true)
  assert.equal(pairing.isRegisteredDevice(), false)

  deviceId.storeCredentials({ deviceToken: 'token-for-test' })
  assert.equal(pairing.isRegisteredDevice(), true)
  assert.equal(pairing.needsSetupScreen(), false)

  paths.getAppDir = original
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('hostname validation and command path mapping', () => {
  const pairing = require('../src/main/pairing')
  const commands = require('../src/main/command-loop')
  assert.equal(pairing.hostnameIsValid('Lobby-Wall'), true)
  assert.equal(pairing.hostnameIsValid('bad host'), false)
  assert.equal(commands.localPath('push'), '/api/push')
  assert.equal(commands.localPath('mute_update'), '/api/mute_update')
  assert.equal(commands.localPath('slot_update'), '/api/sync')
})
