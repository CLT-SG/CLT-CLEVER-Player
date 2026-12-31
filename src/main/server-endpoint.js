'use strict'

const crypto = require('crypto')

function canonicalPayload(endpoint) {
  const payload = {
    revision: endpoint.revision,
    host: endpoint.host,
    port: endpoint.port,
    protocol: endpoint.protocol,
    internalUrl: endpoint.internalUrl,
    externalUrl: endpoint.externalUrl,
    websocketUrl: endpoint.websocketUrl,
    webrtcUrl: endpoint.webrtcUrl
  }
  const ordered = {}
  Object.keys(payload).sort().forEach((key) => {
    ordered[key] = payload[key]
  })
  return ordered
}

function verifyServerEndpoint(endpoint, deviceToken) {
  if (!endpoint || typeof endpoint !== 'object') return false
  if (!deviceToken || !endpoint.signature) return false
  if (!endpoint.host || !endpoint.port || !endpoint.protocol) return false
  const expected = crypto
    .createHmac('sha256', String(deviceToken))
    .update(JSON.stringify(canonicalPayload(endpoint)))
    .digest('hex')
  const actual = String(endpoint.signature)
  if (expected.length !== actual.length) return false
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual))
}

function endpointChanged(current, endpoint) {
  if (!endpoint) return false
  const host = String(current.HOST || '')
  const port = Number(current.CONTROLLER_PORT) || 80
  const protocol = current.CONTROLLER_PROTOCOL === 'https' || port === 443 ? 'https' : (current.CONTROLLER_PROTOCOL || 'http')
  return host !== String(endpoint.host) || port !== Number(endpoint.port) || protocol !== String(endpoint.protocol)
}

module.exports = {
  canonicalPayload,
  verifyServerEndpoint,
  endpointChanged
}
