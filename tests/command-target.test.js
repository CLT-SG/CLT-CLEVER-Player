'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { commandTargetsPlayer } = require('../src/main/command-target')

const local = { deviceId: '2931263552003526', videowallId: '7' }

test('accepts a command addressed to this Device ID and wall', () => {
  assert.equal(commandTargetsPlayer({
    device_id: '2931263552003526',
    videowall_id: 7
  }, local), true)
})

test('rejects a command for another Device ID even when the LAN address is shared', () => {
  assert.equal(commandTargetsPlayer({
    device_id: '1140125255488876',
    videowall_id: 6
  }, local), false)
})

test('rejects a command for another wall id on this player', () => {
  assert.equal(commandTargetsPlayer({ videowall_id: 6 }, local), false)
})

test('accepts a legacy command that carries no device identity', () => {
  assert.equal(commandTargetsPlayer({ id: 2 }, local), true)
})
