'use strict'

const crypto = require('crypto')
const { app, dialog, screen } = require('electron')
const date = require('date-and-time')
const macaddress = require('macaddress')
const { isReachable, waitUntilReachable } = require('./src/main/reachable')
const { getLocalFileUrl } = require('./src/main/security')
const { getLoggers } = require('./src/main/logger')
const { getAppDir } = require('./src/main/paths')
const configService = require('./src/main/config-service')
const { applyWindowMode, isVideoWallCtrl } = require('./src/main/window-bounds')
const {
  hideConsoleChrome,
  stackLoginAboveConsole,
} = require('./src/main/window-stack')

class CreateConfig {
  static async createConfigFile(ipAddress, appDir, ex) {
    const { log } = getLoggers()
    if (ex) {
      log.warn(ex)
    }
    const snapshot = configService.createDefault(ipAddress, appDir || getAppDir())
    CreateConfig.showSuccessDialog(snapshot.iniPath, 'created')
  }

  static async checkVarExistingConfigFile(appDir) {
    return configService.hasIni(appDir) || configService.hasLegacyJs(appDir)
  }

  static async updateSpecificVarOnlyConfigFile(appDir, varArgs) {
    const { log } = getLoggers()
    try {
      if (appDir) {
        configService.initialize({ appDir })
      }
      const snapshot = configService.updateFromConfigureUi(varArgs)
      CreateConfig.showSuccessDialog(snapshot.iniPath, 'modify')
    } catch (error) {
      log.warn(`Error reading/writing file: ${error}`)
    }
  }

  static async updateExistingConfigFile(ipAddress, appDir) {
    const { log } = getLoggers()
    try {
      if (!configService.hasIni(appDir) && !configService.hasLegacyJs(appDir)) {
        configService.createDefault(ipAddress, appDir)
      } else {
        configService.initialize({ appDir, host: ipAddress })
      }
      CreateConfig.showSuccessDialog(configService.getIniPath(appDir), 'updated')
    } catch (error) {
      log.warn(`Error reading/writing file: ${error}`)
    }
  }

  static generateConfigContent(ipAddress) {
    return configService.generateDefaultIni(ipAddress)
  }

  static showSuccessDialog(configFilePath, msg) {
    const { log } = getLoggers()
    log.info('Config file updated.')

    const options = {
      type: 'info',
      buttons: ['Ok'],
      defaultId: 0,
      title: 'Setup and configuration',
      message: `Config file has been ${msg}.`,
      detail: `Please edit config.ini at this location:\r\n${configFilePath}\r\n\r\nNo JavaScript knowledge is required. Use KEY=VALUE settings, then restart CLEVER Player.\r\n\r\nCopyright © 2000-${date.format(new Date(), 'YYYY')} by Closed-loop Technology Pte Ltd. All rights reserved\r\nwww.closed-loop.biz`
    }

    dialog.showMessageBox(null, options).then((data) => {
      if (data.response === 0 && msg === 'created') {
        app.relaunch()
        app.exit(0)
      }
    })
  }

  static getConfigPath(appdir) {
    return configService.getIniPath(appdir)
  }

  static readConfig(appdir) {
    try {
      if (appdir) {
        if (configService.hasIni(appdir) || configService.hasLegacyJs(appdir)) {
          configService.initialize({ appDir: appdir })
        }
      }
      return configService.getLegacyConfig()
    } catch (error) {
      const { log } = getLoggers()
      log.error('Error reading config file:', error)
      return null
    }
  }

  static async checkSerial(appdir, { mainWin, serverWin }) {
    const { log, playerLog, errorLog } = getLoggers()
    const config = this.readConfig(appdir)
    if (!config) {
      errorLog.error('Failed to load configuration. Check the config file.')
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.loadURL(getLocalFileUrl('src/activate.html'))
      }
      return
    }

    const values = config.values || {}
    const timeoutMs = Number(config.timeout) || 10000
    let status = false
    if (values.OFFLINE_MODE) {
      playerLog.info('Offline mode enabled')
      status = false
    } else {
      try {
        // Retry on first launch — a single early miss used to flash offline.html
        // then recover once DHCP/LAN was ready.
        const attemptTimeout = Math.min(Math.max(timeoutMs, 1000), 3000)
        status = await waitUntilReachable('http://' + config.controller, {
          timeout: attemptTimeout,
          attempts: 6,
          delayMs: 350
        })
        if (!status) {
          // Final longer probe before committing to the offline page.
          status = await isReachable('http://' + config.controller, { timeout: timeoutMs })
        }
      } catch (error) {
        errorLog.warn('Network error while checking controller', error)
        status = false
      }
    }

    let mac
    try {
      mac = await macaddress.one()
    } catch (error) {
      errorLog.warn('Failed to read MAC address', error)
      mac = ''
    }

    const secret = 'Clt@2022'
    let hash
    try {
      hash = crypto.createHash('sha256', secret).update(mac).digest('hex')
    } catch {
      hash = crypto.createHash('sha256').update(mac).digest('hex')
    }
    if (!mainWin || mainWin.isDestroyed()) {
      return
    }

    try {
      const pairing = require('./src/main/pairing')
      if (pairing.needsSetupScreen()) {
        hideConsoleChrome(serverWin)
        await mainWin.loadURL(getLocalFileUrl('src/setup.html'))
        applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
        if (!mainWin.isVisible()) mainWin.show()
        mainWin.focus()
        return
      }
    } catch (error) {
      errorLog.warn('Setup screen check failed', error)
    }

    let registered = false
    try {
      registered = require('./src/main/pairing').isRegisteredDevice()
    } catch (error) {
      errorLog.warn('Registration status check failed', error)
    }

    // OTP pairing stores a device token. That replaces the legacy MAC serial
    // gate for devices registered through Video Wall activation.
    if (config.serialkey === hash || registered) {
      if (status) {
        playerLog.info('Device connection status online')
        if (isVideoWallCtrl(config.ctrltype) || isVideoWallCtrl(values)) {
          // Video Wall: preview only — never open login or management console.
          hideConsoleChrome(serverWin)
          let preview = 'http://' + config.controller + '/preview/' + config.tempid + '/videowall/false'
          if (config.videowall_id) {
            preview += '?videowall_id=' + encodeURIComponent(String(config.videowall_id))
          }
          await mainWin.loadURL(preview)
          applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
          if (!mainWin.isVisible()) {
            mainWin.show()
          }
          mainWin.focus()
        } else if (config.ctrltype === 'console' && serverWin && !serverWin.isDestroyed()) {
          // Console: Console login/preview on top; management underneath until
          // the operator switches with Alt+PageUp / app-switchwindow.
          let loginUrl = 'http://' + config.controller + '/preview/login'
          if (config.videowall_id) {
            const wallId = encodeURIComponent(String(config.videowall_id))
            const redirect = encodeURIComponent('/previewAuth?videowall_id=' + wallId + '&reload=true')
            loginUrl += '?videowall_id=' + wallId + '&redirect=' + redirect
          }
          await mainWin.loadURL(loginUrl)
          applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
          applyWindowMode(serverWin, values, screen.getPrimaryDisplay())
          await serverWin.loadURL('http://' + config.controller)
          // Console login/preview must stay above management until Alt+PageUp.
          stackLoginAboveConsole(mainWin, serverWin)
          try {
            const { schedulePreferredStackEnforcement } = require('./src/main/window-stack')
            schedulePreferredStackEnforcement(mainWin, serverWin)
          } catch {
            setTimeout(() => stackLoginAboveConsole(mainWin, serverWin), 250)
          }
        } else {
          applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
          if (!mainWin.isVisible()) {
            mainWin.show()
          }
          mainWin.focus()
        }
        log.info('Server http://' + config.controller + '/preview/' + config.tempid + ' is online')
      } else {
        playerLog.info('Device connection status offline')
        hideConsoleChrome(serverWin)
        await mainWin.loadURL(getLocalFileUrl('src/offline.html'))
        log.warn('Server http://' + config.cleverweb + ' is offline')
        applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
        if (!mainWin.isVisible()) {
          mainWin.show()
        }
        mainWin.focus()
      }
    } else {
      hideConsoleChrome(serverWin)
      await mainWin.loadURL(getLocalFileUrl('src/activate.html'))
      applyWindowMode(mainWin, values, screen.getPrimaryDisplay())
      if (!mainWin.isVisible()) {
        mainWin.show()
      }
      mainWin.focus()
    }
  }
}

CreateConfig.applyWindowMode = function applyWindowModeToWindow(win, values) {
  return applyWindowMode(win, values, screen.getPrimaryDisplay())
}

module.exports = CreateConfig
