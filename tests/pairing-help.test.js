'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { pairingFailureHelp, setupGuideSteps } = require('../src/main/pairing-help')

test('setup guide explains service host and OTP pairing', () => {
  const steps = setupGuideSteps().join(' ')
  assert.match(steps, /clever\.closed-loop\.biz/)
  assert.match(steps, /192\.168\.1\.44/)
  assert.match(steps, /six-digit OTP/)
  assert.match(steps, /Scan Players/)
  assert.match(steps, /CLEVER Server/)
  assert.doesNotMatch(steps, /CLEVER-Service/)
})

test('connection failures include troubleshooting steps', () => {
  const refused = pairingFailureHelp({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }, {
    serviceHost: '192.168.1.44',
    controllerPort: 80
  })
  assert.match(refused.summary, /CLEVER Server refused/)
  assert.match(refused.steps.join(' '), /192\.168\.1\.44/)
  assert.match(refused.steps.join(' '), /port 80/)

  const missing = pairingFailureHelp({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND clever.closed-loop.biz' }, {
    serviceHost: 'clever.closed-loop.biz',
    controllerPort: 443
  })
  assert.match(missing.summary, /resolved/)
  assert.match(missing.steps.join(' '), /clever\.closed-loop\.biz/)

  const expired = pairingFailureHelp(new Error('OTP has expired. Request a new OTP on the Video Wall.'))
  assert.match(expired.summary, /expired/)
  assert.match(expired.steps.join(' '), /five minutes/)
})
