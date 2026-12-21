// Expo's Metro setup, plus inline requires: a module is loaded the first time something
// in it is used rather than all at launch, so the app starts drawing sooner.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.transformer.getTransformOptions = async () => ({
  transform: {
    experimentalImportSupport: true,
    inlineRequires: true,
  },
});

module.exports = config;
