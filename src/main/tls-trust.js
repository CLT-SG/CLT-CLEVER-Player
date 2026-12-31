'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { getAppDir } = require('./paths')

const FILE_NAME = 'tls-pins.json'

function pinPath() {
  return path.join(getAppDir(), FILE_NAME)
}

function readPins() {
  try {
    if (fs.existsSync(pinPath())) {
      return JSON.parse(fs.readFileSync(pinPath(), 'utf8')) || {}
    }
  } catch {
    // ignore corrupt pin file
  }
  return {}
}

function writePins(pins) {
  fs.mkdirSync(path.dirname(pinPath()), { recursive: true })
  fs.writeFileSync(pinPath(), JSON.stringify(pins, null, 2), { mode: 0o600 })
}

function fingerprintFromCert(cert) {
  if (!cert) return null
  if (cert.fingerprint256) {
    return String(cert.fingerprint256).replace(/:/g, '').toLowerCase()
  }
  if (cert.raw) {
    return crypto.createHash('sha256').update(cert.raw).digest('hex')
  }
  return null
}

function pinnedFingerprint(hostname) {
  const pins = readPins()
  const value = pins[String(hostname || '').toLowerCase()]
  return value ? String(value).toLowerCase() : null
}

function trustCertificate(hostname, fingerprint) {
  const host = String(hostname || '').toLowerCase()
  const fp = String(fingerprint || '').replace(/:/g, '').toLowerCase()
  if (!host || !/^[a-f0-9]{64}$/.test(fp)) {
    throw new Error('A valid certificate fingerprint is required')
  }
  const pins = readPins()
  pins[host] = fp
  writePins(pins)
  return { hostname: host, fingerprint: fp }
}

function clearTrust(hostname) {
  const pins = readPins()
  delete pins[String(hostname || '').toLowerCase()]
  writePins(pins)
}

function certificateAllowed(hostname, cert) {
  const pinned = pinnedFingerprint(hostname)
  if (!pinned) return false
  const actual = fingerprintFromCert(cert)
  return Boolean(actual && actual === pinned)
}

module.exports = {
  fingerprintFromCert,
  pinnedFingerprint,
  trustCertificate,
  clearTrust,
  certificateAllowed,
  readPins
}
