/* global __dirname */
const { existsSync } = require('node:fs');
const path = require('node:path');

// HTTP is permitted only for an explicitly requested local test APK.
// Production builds keep Android's HTTPS-only transport policy.
// Release builds enable R8 code & resource shrinking; preview APKs target 64-bit arm64-v8a
// phones for half the download size, while Play Store production AABs ship both ARM ABIs.
module.exports = ({ config }) => {
  const profile = process.env.EAS_BUILD_PROFILE || '';
  const isProduction = profile === 'production';
  const isPreview = profile === 'preview' || process.env.MARGIN_PHONE_ONLY === '1';
  const isRelease = isProduction || isPreview;
  const localGoogleServices = path.join(__dirname, 'google-services.json');
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON
    || (existsSync(localGoogleServices) ? './google-services.json' : undefined);

  const androidBuildProps = {
    usesCleartextTraffic: process.env.MARGIN_LOCAL_PREVIEW === '1',
    ...(isProduction
      ? { buildArchs: ['arm64-v8a', 'armeabi-v7a'] }
      : isPreview
        ? { buildArchs: ['arm64-v8a'] }
        : {}),
    ...(isRelease
      ? {
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          extraProguardRules: '-keep class expo.modules.videooverlay.** { *; }\n',
        }
      : {}),
  };

  return {
    ...config,
    ...(process.env.RIFFS_WEB_SUBPATH === '/app'
      ? { experiments: { ...config.experiments, baseUrl: '/app' } }
      : {}),
    android: {
      ...(config.android || {}),
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    plugins: [
      ...(config.plugins || []).filter((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) !== 'expo-build-properties'),
      ['expo-build-properties', { android: androidBuildProps }],
      './scripts/with-windows-build-tools',
    ],
  };
};
