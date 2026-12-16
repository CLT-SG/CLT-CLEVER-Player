'use strict'

function text(value) {
  if (value == null) return ''
  return String(value).trim()
}

/**
 * A LAN or polled command is for this player only when its Device ID and
 * Video Wall id match. Commands with no identity fields stay accepted so an
 * older Service can still push to a legacy player.
 */
function commandTargetsPlayer(body, local) {
  const payload = body && typeof body === 'object' ? body : {}
  const wantedDevice = text(payload.device_id || payload.deviceId)
  const wantedWall = text(payload.videowall_id != null ? payload.videowall_id : payload.videowallId)
  const localDevice = text(local && local.deviceId)
  const localWall = text(local && (local.videowallId != null ? local.videowallId : local.videowall_id))

  if (wantedDevice && localDevice && wantedDevice !== localDevice) return false
  if (wantedWall && localWall && wantedWall !== localWall) return false
  return true
}

module.exports = {
  commandTargetsPlayer
}
