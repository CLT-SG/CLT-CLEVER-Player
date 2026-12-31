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
  deviceId.storePairingSessionId('session-old')
  assert.equal(pairing.isRegisteredDevice(), true)
  assert.equal(pairing.needsSetupScreen(), false)

  const keptId = deviceId.getOrCreateDeviceId()
  deviceId.clearServerBinding()
  assert.equal(deviceId.getOrCreateDeviceId(), keptId)
  assert.equal(deviceId.getStoredDeviceToken(), null)
  assert.equal(deviceId.getStoredPairingSessionId(), null)
  assert.equal(pairing.needsSetupScreen(), true)

  paths.getAppDir = original
  fs.rmSync(tmp, { recursive: true, force: true })
})

test('setup host targets CLEVER Server on the internet or the local network', () => {
  const pairing = require('../src/main/pairing')
  const commands = require('../src/main/command-loop')
  assert.deepEqual(pairing.parseServiceTarget('clever.closed-loop.biz'), {
    host: 'clever.closed-loop.biz',
    port: null,
    protocol: null,
    href: null
  })
  assert.deepEqual(pairing.parseServiceTarget('192.168.1.44'), {
    host: '192.168.1.44',
    port: null,
    protocol: null,
    href: null
  })
  assert.deepEqual(pairing.parseServiceTarget('https://clever.closed-loop.biz'), {
    host: 'clever.closed-loop.biz',
    port: 443,
    protocol: 'https',
    href: 'https://clever.closed-loop.biz'
  })
  assert.deepEqual(pairing.parseServiceTarget('https://clever.closed-loop.biz:8443'), {
    host: 'clever.closed-loop.biz',
    port: 8443,
    protocol: 'https',
    href: 'https://clever.closed-loop.biz:8443'
  })
  assert.deepEqual(pairing.parseServiceTarget('192.168.1.44:8000'), {
    host: '192.168.1.44',
    port: 8000,
    protocol: 'http',
    href: null
  })
  assert.equal(pairing.parseServiceTarget('bad host'), null)
  assert.equal(pairing.parseServiceTarget(''), null)
  assert.equal(commands.localPath('push'), '/api/push')
  assert.equal(commands.localPath('mute_update'), '/api/mute_update')
  assert.equal(commands.localPath('slot_update'), '/api/sync')
})

test('saving the setup host writes the CLEVER Server address', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clever-player-host-'))
  const paths = require('../src/main/paths')
  const original = paths.getAppDir
  paths.getAppDir = () => tmp
  const configService = require('../src/main/config-service')
  configService.resetForTests()
  configService.createDefault('127.0.0.1', tmp)
  delete require.cache[require.resolve('../src/main/pairing')]
  const pairing = require('../src/main/pairing')

  const internet = pairing.saveServiceHost('clever.closed-loop.biz')
  assert.equal(internet.serviceHost, 'clever.closed-loop.biz')
  assert.equal(configService.getValues().HOST, 'clever.closed-loop.biz')
  assert.equal(configService.getValues().CONTROLLER_PROTOCOL, 'https')
  assert.equal(Number(configService.getValues().CONTROLLER_PORT), 443)

  const local = pairing.saveServiceHost('192.168.1.44')
  assert.equal(local.serviceHost, '192.168.1.44')
  assert.equal(configService.getValues().HOST, '192.168.1.44')
  assert.equal(configService.getValues().CONTROLLER_PROTOCOL, 'http')
  assert.equal(Number(configService.getValues().CONTROLLER_PORT), 80)

  assert.throws(() => pairing.saveServiceHost('Lobby Wall'), /CLEVER-Service/)

  paths.getAppDir = original
  configService.resetForTests()
  fs.rmSync(tmp, { recursive: true, force: true })
})
