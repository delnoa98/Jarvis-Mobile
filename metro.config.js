const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('onnx'); // openWakeWord models ship inside the app
module.exports = config;
