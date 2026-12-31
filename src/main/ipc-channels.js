'use strict'

const SEND_CHANNELS = Object.freeze([
  'app-exit',
  'app-update-id',
  'app-savelog',
  'app-reload',
  'app-mainreload',
  'app-resetdefault',
  'app-configsave',
  'app-switchwindow',
  'app-registerShortkey',
  'app-unregisterShortkey',
  'app-registerOsdShortcut',
  'app-unregisterOsdShortcut',
  'window-set-bounds',
  'window-load-url',
  'window-center',
  'window-show',
  'window-focus',
  'window-open-devtools',
  'updater-install',
  'updater-check',
  'setup-finished'
])

const INVOKE_CHANNELS = Object.freeze([
  'app-urlstatus',
  'app-get-mac',
  'app-qrcode',
  'app-get-config',
  'updater-status',
  'media-open-file',
  'meeting-open-window',
  'meeting-close-window',
  'meeting-update-bounds',
  'meeting-get-user-agent',
  'audio-get-state',
  'audio-set-system-volume',
  'audio-set-system-mute',
  'audio-set-output-device',
  'audio-set-app-volume',
  'audio-set-app-mute',
  'audio-refresh',
  'setup-get-state',
  'setup-save-hostname',
  'setup-save-service-host',
  'setup-start-pairing',
  'setup-connect-pair',
  'setup-test-server',
  'setup-cancel-pairing',
  'setup-refresh-pairing',
  'setup-change-server',
  'setup-trust-certificate',
  'boot-finished'
])

const RECEIVE_CHANNELS = Object.freeze([
  'app-shortkeyRefresh',
  'app-toggleOsd',
  'updater-status'
])

const SYNC_CHANNELS = Object.freeze([
  'app-get-path',
  'app-get-config',
  'app-get-version'
])

function isAllowed(list, channel) {
  return typeof channel === 'string' && list.includes(channel)
}

module.exports = {
  SEND_CHANNELS,
  INVOKE_CHANNELS,
  RECEIVE_CHANNELS,
  SYNC_CHANNELS,
  isAllowed
}
