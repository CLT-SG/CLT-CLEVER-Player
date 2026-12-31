'use strict'

;(function (root) {
function pairingFailureHelp(error, context = {}) {
  const message = String((error && error.message) || error || '')
  const code = String((error && error.code) || '')
  const status = Number(error && error.statusCode) || 0
  const host = context.serviceHost || 'the CLEVER Server host'
  const port = context.controllerPort ? String(context.controllerPort) : 'the controller port'
  const lower = message.toLowerCase()

  if (/hostname or ip address|service host before|server host before/.test(lower)) {
    return {
      summary: 'Enter the CLEVER Server host before continuing.',
      steps: [
        'Use the internet name, for example clever.closed-loop.biz.',
        'Or use the local address, for example 192.168.1.44.',
        'Do not enter the player hostname. That name is shown above and is not the CLEVER Server address.',
        'Enter the CLEVER-Service URL, then connect and request a pairing code.'
      ]
    }
  }

  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || lower.includes('enotfound') || lower.includes('getaddrinfo')) {
    return {
      summary: 'CLEVER Server host name could not be resolved.',
      steps: [
        `Check the spelling of ${host}.`,
        'For internet setup, confirm this player can reach DNS and the public CLEVER Server name.',
        'For a local setup, use the CLEVER Server LAN address instead of a name that this network cannot resolve.',
        'Save the corrected host, then start pairing again.'
      ]
    }
  }

  if (code === 'ECONNREFUSED' || lower.includes('econnrefused') || lower.includes('connect refused')) {
    return {
      summary: 'CLEVER Server refused the connection.',
      steps: [
        `Confirm CLEVER Server is running at ${host} on port ${port}.`,
        'On a local network, use the CLEVER Server LAN address and the controller port saved in the player config.',
        'On the internet, use the public CLEVER Server host and confirm HTTPS or the published controller port is open.',
        'Allow outbound connections from this player. The player does not need an inbound port forward.',
        'Save the host again, then start pairing.'
      ]
    }
  }

  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ECONNRESET' || lower === 'timeout' || lower.includes('timed out') || lower.includes('network')) {
    return {
      summary: 'The player could not reach CLEVER Server.',
      steps: [
        `Check that ${host} is reachable from this player.`,
        'Confirm the network cable or Wi-Fi is connected. The Network line on this screen should say Connected.',
        'If this player is on another network, use the internet CLEVER Server host rather than a private LAN address.',
        'Check firewall rules for outbound access to the CLEVER Server controller port.',
        'Start pairing again after the connection works.'
      ]
    }
  }

  if (lower.includes('certificate') || lower.includes('cert') || lower.includes('unable to verify') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'CERT_HAS_EXPIRED') {
    return {
      summary: 'The CLEVER Server certificate was not accepted.',
      steps: [
        `Open https://${host} in a browser on this player and confirm the certificate is valid.`,
        'Check the player clock. A wrong date can make a valid certificate look expired.',
        'Use the same host name that the certificate was issued for.',
        'Start pairing again after the certificate is trusted.'
      ]
    }
  }

  if (status === 404 || lower.includes('could not be found') || lower.includes('not found')) {
    return {
      summary: 'This CLEVER Server does not offer Video Wall pairing.',
      steps: [
        'Confirm the host points at CLEVER Server, not another website.',
        'Update CLEVER Server to a version that supports Device ID pairing.',
        'Save the CLEVER Server host again, then start pairing.',
      ]
    }
  }

  if (status === 409 || lower.includes('collision')) {
    return {
      summary: 'This Device ID is already in use.',
      steps: [
        'Leave this player open. It will request a new Device ID if the current one collided.',
        'On CLEVER Server, open Video Wall & Console and confirm no other device is using this Device ID.',
        'Start pairing again after the Device ID changes or the conflicting record is removed.'
      ]
    }
  }

  if (lower.includes('revoked') || status === 403 || status === 401) {
    return {
      summary: 'CLEVER Server rejected this device.',
      steps: [
        'On CLEVER Server, open the device details and confirm the device is not revoked.',
        'If it was revoked, use Re-pair from the device details, then request a new OTP on this player.',
        'Confirm the operator account can manage Video Wall devices.'
      ]
    }
  }

  if (lower.includes('locked') || status === 423) {
    return {
      summary: 'Pairing is locked after repeated invalid OTP attempts.',
      steps: [
        'Wait until the lock ends. Do not keep entering old codes.',
        'On this player, request a new OTP after the lock ends.',
        'On CLEVER Server, enter the new six-digit OTP for this Device ID only.'
      ]
    }
  }

  if (lower.includes('expired')) {
    return {
      summary: 'The OTP expired before the device was activated.',
      steps: [
        'Request a new OTP on this player.',
        'On CLEVER Server, open Scan Players and activate this Device ID with the new code.',
        'The OTP is valid for five minutes and can be used once.'
      ]
    }
  }

  if (status === 422 || lower.includes('invalid')) {
    return {
      summary: message || 'CLEVER Server rejected the pairing request.',
      steps: [
        'Confirm the Device ID on this screen matches the device selected in CLEVER Server.',
        'Request a new OTP if the previous code was mistyped or already used.',
        'Start pairing again after correcting the CLEVER Server host or the selected device.'
      ]
    }
  }

  return {
    summary: message || 'Pairing failed.',
    steps: [
      `Confirm the CLEVER Server host is ${host}.`,
      'Check the player log in the clever-console logs folder for the connection error.',
      'Save the CLEVER Server host again, then start pairing.',
      'If the OTP is showing, enter that same code in CLEVER Server for this Device ID.'
    ]
  }
}

function setupGuideSteps() {
  return [
    'Check the Device ID, player hostname, LAN MAC, and local IP on this screen.',
    'Enter the CLEVER Server host. Use clever.closed-loop.biz for internet access, or 192.168.1.44 for a local CLEVER Server.',
    'Save the CLEVER Server host. The Device ID does not change when the host or network changes.',
    'Connect to CLEVER-Service. The server generates a six-digit pairing code that lasts five minutes.',
    'In CLEVER-Service, open Admin, Device Management, Pairing, and enter that code.',
    'Keep this player open until it reports that the device is registered. It then opens the assigned Video Wall or Console view.'
  ]
}

const api = {
  pairingFailureHelp,
  setupGuideSteps
}

if (typeof module === 'object' && module.exports) {
  module.exports = api
}
if (root) {
  root.pairingHelp = api
}
})(typeof window !== 'undefined' ? window : null)
