'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')
const { canonicalPayload, verifyServerEndpoint, endpointChanged } = require('../src/main/server-endpoint')

function sign(endpoint, token) {
  return crypto.createHmac('sha256', token).update(JSON.stringify(canonicalPayload(endpoint))).digest('hex')
}

describe('authenticated server endpoint updates', () => {
  it('accepts a payload signed with the device token', () => {
    const endpoint = {
      revision: 2,
      host: '192.168.1.50',
      port: 8000,
      protocol: 'http',
      internalUrl: 'http://192.168.1.50:8000',
      externalUrl: 'http://192.168.1.50:8000',
      websocketUrl: 'ws://192.168.1.50:8840',
      webrtcUrl: 'http://192.168.1.50:8000'
    }
    endpoint.signature = sign(endpoint, 'device-token')
    assert.equal(verifyServerEndpoint(endpoint, 'device-token'), true)
  })

  it('rejects an unauthenticated or tampered announcement', () => {
    const endpoint = {
      revision: 2,
      host: '10.0.0.9',
      port: 8000,
      protocol: 'http',
      internalUrl: 'http://10.0.0.9:8000',
      externalUrl: 'http://10.0.0.9:8000',
      websocketUrl: 'ws://10.0.0.9:8840',
      webrtcUrl: 'http://10.0.0.9:8000',
      signature: '00'
    }
    assert.equal(verifyServerEndpoint(endpoint, 'device-token'), false)
    assert.equal(verifyServerEndpoint(endpoint, ''), false)
  })

  it('detects host, port, and protocol changes', () => {
    const current = { HOST: '192.168.1.10', CONTROLLER_PORT: 80, CONTROLLER_PROTOCOL: 'http' }
    assert.equal(endpointChanged(current, { host: '192.168.1.10', port: 80, protocol: 'http' }), false)
    assert.equal(endpointChanged(current, { host: 'clever-server.local', port: 8000, protocol: 'https' }), true)
  })
})
