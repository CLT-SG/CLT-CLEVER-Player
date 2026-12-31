'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const registration = require('../src/main/registration')

test('revoked, deleted, and invalid credential responses end the local registration', () => {
  assert.equal(registration.isLostRegistrationError({
    statusCode: 422,
    message: 'Device credentials have been revoked'
  }), true)
  assert.equal(registration.isLostRegistrationError({
    statusCode: 422,
    message: 'Device is not registered or credentials were revoked'
  }), true)
  assert.equal(registration.isLostRegistrationError({
    statusCode: 403,
    message: 'Device is not authorized'
  }), true)
  assert.equal(registration.isLostRegistrationError({
    statusCode: 422,
    message: 'Invalid or missing deviceToken'
  }), true)
  assert.equal(registration.isLostRegistrationError({
    statusCode: 500,
    message: 'Heartbeat failed'
  }), false)
  assert.equal(registration.isLostRegistrationError({
    statusCode: 422,
    message: 'Device is disabled'
  }), false)
})
