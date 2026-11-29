// Expo SDK 52+ configures Metro for pnpm/yarn monorepos automatically (watchFolders = workspace
// root, node_modules lookup from the app and the root). The `shared` workspace package is
// symlinked into apps/mobile/node_modules and resolved from source (src/index.ts).
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
