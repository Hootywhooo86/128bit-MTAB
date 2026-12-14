/**
 * Lets the app install its own updates (Settings → About and the "Build N is ready" bar):
 * the downloaded APK opens in Android's installer.
 */
const { AndroidConfig } = require('expo/config-plugins');

module.exports = (config) =>
  AndroidConfig.Permissions.withPermissions(config, ['android.permission.REQUEST_INSTALL_PACKAGES']);
