const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTsModule(relPath, mocks) {
  const source = fs.readFileSync(path.join(root, relPath), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = (name) => {
    if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
    throw new Error(`Unexpected require('${name}') in ${relPath}`);
  };
  new Function('require', 'module', 'exports', transpiled)(req, mod, mod.exports);
  return mod.exports;
}

function testViewShotPixels() {
  const layoutMod = loadTsModule('src/ui/videoLayout.tsx', {
    '@react-native-async-storage/async-storage': { default: {} },
    react: { useCallback: (fn) => fn, useEffect() {}, useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    'react-native': {
      PanResponder: { create: () => ({ panHandlers: {} }) },
      PixelRatio: { get: () => 3 },
      Platform: { OS: 'ios' },
      StyleSheet: { create: (s) => s, absoluteFill: {}, hairlineWidth: 1 },
      Text: 'Text',
      View: 'View',
    },
    './haptics': { haptic: { select() {} } },
    './primitives': { IconButton: 'IconButton' },
    './theme': { font: {}, radius: {}, space: {} },
  });

  // iOS divides physical target pixels by screen scale so UIGraphicsImageRenderer outputs exact physical px.
  assert.equal(layoutMod.viewShotPixels(1080, 'ios', 3), 360);
  assert.equal(layoutMod.viewShotPixels(1920, 'ios', 3), 640);
  assert.equal(layoutMod.viewShotPixels(1080, 'ios', 2), 540);
  assert.equal(layoutMod.viewShotPixels(1920, 'ios', 2), 960);
  assert.equal(layoutMod.viewShotPixels(1080, 'ios', 1), 1080);
  assert.equal(layoutMod.viewShotPixels(1920, 'ios', 1), 1920);

  // Android ViewShot interprets width/height as physical pixels directly across all densities.
  for (const ratio of [1, 2, 3, 3.5]) {
    assert.equal(layoutMod.viewShotPixels(1080, 'android', ratio), 1080);
    assert.equal(layoutMod.viewShotPixels(1920, 'android', ratio), 1920);
  }
}

async function testStoryExports() {
  const prevAppId = process.env.EXPO_PUBLIC_META_APP_ID;
  process.env.EXPO_PUBLIC_META_APP_ID = 'meta-app-123';
  try {
    // 1. iOS 3x: verify 1080x1920 -> 360x640 pt capture AND clean fallback when Instagram is not installed.
    let capturedOpts = null;
    let sharedWithSheet = false;
    let shareSingleCalled = false, target;
    const released = [];
    const saved = [];

    const makeStory = ({ os, ratio, iosCanOpen, androidInstalled, shareSingleThrows }) => loadTsModule('src/lib/story.ts', {
      'react-native': {
        Linking: { canOpenURL: async () => iosCanOpen },
        PixelRatio: { get: () => ratio },
        Platform: { OS: os },
        View: 'View',
      },
      'expo-clipboard': { setStringAsync: async () => true },
      'expo-sharing': {
        isAvailableAsync: async () => true,
        shareAsync: async () => { sharedWithSheet = true; },
      },
      'react-native-view-shot': {
        captureRef: async (_view, opts) => { capturedOpts = opts; return 'file:///tmp/card.png'; },
        releaseCapture: (uri) => { released.push(uri); },
      },
      'react-native-share': {
        __esModule: true,
        default: {
          isPackageInstalled: async () => ({ isInstalled: androidInstalled }),
          shareSingle: async options => {
            target = options;
            shareSingleCalled = true;
            if (shareSingleThrows) throw new Error('FileProvider failed');
          },
        },
        Social: { Instagram: 'instagram', InstagramStories: 'instagramstories' },
      },
      './saveVideo': {
        saveVideoToLibrary: async (uri, kind) => { saved.push({ uri, kind }); },
      },
    });

    // iOS 3x without Instagram -> falls back to system sheet, never lies "Instagram opened"
    const iosNoIg = makeStory({ os: 'ios', ratio: 3, iosCanOpen: false });
    const msg1 = await iosNoIg.exportCard({}, 640, 'riffs-test', 'instagram');
    assert.deepEqual({ w: capturedOpts.width, h: capturedOpts.height }, { w: 360, h: 640 });
    assert.equal(shareSingleCalled, false);
    assert.equal(sharedWithSheet, true);
    assert.equal(msg1, '');

    // iOS 3x with Instagram -> opens Instagram Stories
    sharedWithSheet = false;
    const iosWithIg = makeStory({ os: 'ios', ratio: 3, iosCanOpen: true });
    const msg2 = await iosWithIg.exportCard({}, 640, 'riffs-test', 'instagram');
    assert.equal(shareSingleCalled, true);
    assert.equal(sharedWithSheet, false);
    assert.match(msg2, /Instagram opened/);

    // Android 3x with Instagram installed, shareSingle throws -> falls back to system sheet cleanly
    sharedWithSheet = false;
    shareSingleCalled = false;
    const androidFallback = makeStory({ os: 'android', ratio: 3, androidInstalled: true, shareSingleThrows: true });
    const msg3 = await androidFallback.exportCard({}, 640, 'riffs-test', 'instagram');
    assert.deepEqual({ w: capturedOpts.width, h: capturedOpts.height }, { w: 1080, h: 1920 });
    assert.equal(shareSingleCalled, true);
    assert.equal(sharedWithSheet, true);
    assert.equal(msg3, '');

    // Save action releases tmpfile immediately after saving
    const saveMsg = await androidFallback.exportCard({}, 450, 'riffs-post', 'save');
    assert.equal(saveMsg, 'Saved to Photos.');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].kind, 'photo');
    assert.ok(released.includes('file:///tmp/card.png'));
    const direct = makeStory({ os: 'android', ratio: 3, androidInstalled: true });
    await direct.openInstagram('file:///tmp/video.mp4', 'video/mp4');
    assert.equal(target.backgroundVideo, 'file:///tmp/video.mp4');
    delete process.env.EXPO_PUBLIC_META_APP_ID;
    const chooser = makeStory({ os: 'android', ratio: 3, androidInstalled: true });
    assert.equal(await chooser.openInstagram('file:///tmp/card.png', 'image/png'), true);
    assert.equal(target.social, 'instagram');
    assert.equal(target.url, 'file:///tmp/card.png');
  } finally {
    if (prevAppId === undefined) delete process.env.EXPO_PUBLIC_META_APP_ID;
    else process.env.EXPO_PUBLIC_META_APP_ID = prevAppId;
  }
}

async function testSaveVideo() {
  const runSave = async ({ os, version, createFailsOnce = false, permGranted = true, canAskAgain = true }) => {
    let permRequests = 0;
    let creates = 0;
    let openedSettings = false;
    const mod = loadTsModule('src/lib/saveVideo.ts', {
      'expo-media-library': {
        Asset: {
          create: async () => {
            creates++;
            if (createFailsOnce && creates === 1) throw new Error('Needs permission');
          },
        },
        requestPermissionsAsync: async () => {
          permRequests++;
          return { granted: permGranted, canAskAgain };
        },
      },
      'react-native': {
        Linking: { openSettings: async () => { openedSettings = true; } },
        Platform: { OS: os, Version: version },
      },
    });
    let error = null;
    try { await mod.saveVideoToLibrary('file:///tmp/clip.mp4', 'video'); } catch (e) { error = e; }
    return { permRequests, creates, openedSettings, error };
  };

  // Android API 34 uses Scoped Storage without requesting WRITE_EXTERNAL_STORAGE.
  const api34 = await runSave({ os: 'android', version: 34 });
  assert.equal(api34.error, null);
  assert.equal(api34.permRequests, 0);
  assert.equal(api34.creates, 1);

  // Android API 29 requests write-only permission before saving.
  const api29 = await runSave({ os: 'android', version: 29 });
  assert.equal(api29.error, null);
  assert.equal(api29.permRequests, 1);
  assert.equal(api29.creates, 1);

  // iOS permanent denial opens Settings and throws guidance error.
  const iosDenied = await runSave({ os: 'ios', version: '18.0', permGranted: false, canAskAgain: false });
  assert.ok(iosDenied.error);
  assert.equal(iosDenied.openedSettings, true);
}

function testAppConfigAndManifest() {
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const baseConfig = appJson.expo;

  // ProMotion 120Hz enabled on iPhone Pro
  assert.equal(baseConfig.ios.infoPlist.CADisableMinimumFrameDurationOnPhone, true);

  // Monochrome Android notification icon configured and asset exists
  const notifPlugin = baseConfig.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-notifications');
  assert.ok(notifPlugin, 'expo-notifications plugin must be configured with icon options');
  assert.equal(notifPlugin[1].icon, './assets/android-icon-monochrome.png');
  assert.ok(fs.existsSync(path.join(root, notifPlugin[1].icon)));

  const appConfig = require(path.join(root, 'app.config.js'));
  const withEnv = (env, fn) => {
    const prev = {};
    for (const key of Object.keys(env)) {
      prev[key] = process.env[key];
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    try { return fn(); } finally {
      for (const key of Object.keys(env)) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
    }
  };
  const getBuildProps = (cfg) => {
    const entry = cfg.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-build-properties');
    assert.ok(entry, 'expo-build-properties plugin must be present');
    return entry[1].android;
  };

  // Development profile: no ABI restriction, no R8 minification, no cleartext traffic
  const devCfg = withEnv({ EAS_BUILD_PROFILE: 'development', MARGIN_PHONE_ONLY: undefined, MARGIN_LOCAL_PREVIEW: undefined, GOOGLE_SERVICES_JSON: undefined }, () => appConfig({ config: baseConfig }));
  const devProps = getBuildProps(devCfg);
  assert.equal(devProps.usesCleartextTraffic, false);
  assert.equal(devProps.buildArchs, undefined);
  assert.equal(devProps.enableMinifyInReleaseBuilds, undefined);
  assert.equal(devProps.enableShrinkResourcesInReleaseBuilds, undefined);

  // Preview profile: arm64-v8a only + R8 minify & resource shrinking + VideoOverlay keep rule
  const previewCfg = withEnv({ EAS_BUILD_PROFILE: 'preview', MARGIN_PHONE_ONLY: undefined, MARGIN_LOCAL_PREVIEW: undefined, GOOGLE_SERVICES_JSON: undefined }, () => appConfig({ config: baseConfig }));
  const previewProps = getBuildProps(previewCfg);
  assert.equal(previewProps.usesCleartextTraffic, false);
  assert.deepEqual(previewProps.buildArchs, ['arm64-v8a']);
  assert.equal(previewProps.enableMinifyInReleaseBuilds, true);
  assert.equal(previewProps.enableShrinkResourcesInReleaseBuilds, true);
  assert.match(previewProps.extraProguardRules, /expo\.modules\.videooverlay/);

  // Production profile: both ARM ABIs + R8 minify & resource shrinking + GOOGLE_SERVICES_JSON wired
  const prodCfg = withEnv({ EAS_BUILD_PROFILE: 'production', MARGIN_PHONE_ONLY: undefined, MARGIN_LOCAL_PREVIEW: undefined, GOOGLE_SERVICES_JSON: '/secrets/google-services.json' }, () => appConfig({ config: baseConfig }));
  const prodProps = getBuildProps(prodCfg);
  assert.equal(prodProps.usesCleartextTraffic, false);
  assert.deepEqual(prodProps.buildArchs, ['arm64-v8a', 'armeabi-v7a']);
  assert.equal(prodProps.enableMinifyInReleaseBuilds, true);
  assert.equal(prodProps.enableShrinkResourcesInReleaseBuilds, true);
  assert.equal(prodCfg.android.googleServicesFile, '/secrets/google-services.json');

  // Local preview cleartext opt-in
  const localCfg = withEnv({ EAS_BUILD_PROFILE: 'preview', MARGIN_LOCAL_PREVIEW: '1' }, () => appConfig({ config: baseConfig }));
  assert.equal(getBuildProps(localCfg).usesCleartextTraffic, true);
}

function testWindowsBuildToolsRegex() {
  const scriptSrc = fs.readFileSync(path.join(root, 'scripts/with-windows-build-tools.js'), 'utf8');
  let capturedModFn = null;
  const mod = { exports: {} };
  const fakeReq = (name) => {
    if (name === 'node:fs') return { existsSync: () => true };
    if (name === 'expo/config-plugins') {
      return {
        withAppBuildGradle: (cfg, fn) => { capturedModFn = fn; return cfg; },
      };
    }
    throw new Error(`Unexpected require ${name}`);
  };
  new Function('require', 'module', 'exports', scriptSrc)(fakeReq, mod, mod.exports);

  const prevNinja = process.env.MARGIN_NINJA_PATH;
  const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  process.env.MARGIN_NINJA_PATH = 'C:\\tools\\ninja.exe';
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  try {
    mod.exports({});
    assert.ok(capturedModFn, 'Expected withAppBuildGradle callback to be registered');

    for (const sample of [
      'android {\n    defaultConfig {\n        applicationId "com.riffs.app"\n    }\n}',
      'android {\n  defaultConfig{\n    applicationId "com.riffs.app"\n  }\n}',
      'android {\n\tdefaultConfig {\n\t\tapplicationId "com.riffs.app"\n\t}\n}',
    ]) {
      const once = capturedModFn({ modResults: { language: 'groovy', contents: sample } });
      assert.match(once.modResults.contents, /CMAKE_MAKE_PROGRAM=C:\/tools\/ninja\.exe/);
      // Idempotent on second run
      const twice = capturedModFn(once);
      assert.equal(twice.modResults.contents, once.modResults.contents);
    }

    assert.throws(() => capturedModFn({ modResults: { language: 'groovy', contents: 'android {}' } }), /Cannot configure local Ninja/);
  } finally {
    if (prevNinja === undefined) delete process.env.MARGIN_NINJA_PATH;
    else process.env.MARGIN_NINJA_PATH = prevNinja;
    if (origPlatform) Object.defineProperty(process, 'platform', origPlatform);
  }
}

function testNativeModuleGuards() {
  const kt = fs.readFileSync(path.join(root, 'modules/video-overlay/android/src/main/java/expo/modules/videooverlay/VideoOverlayModule.kt'), 'utf8');
  assert.match(kt, /Presentation\.createForWidthAndHeight\(/);
  assert.match(kt, /HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL/);
  assert.match(kt, /setAudioMimeType\(MimeTypes\.AUDIO_AAC\)/);
  assert.match(kt, /OnDestroy/);
  assert.match(kt, /override fun release\(\)/);
  assert.match(kt, /pruneStaleOutputs/);

  const swift = fs.readFileSync(path.join(root, 'modules/video-overlay/ios/VideoOverlayModule.swift'), 'utf8');
  assert.match(swift, /MainActor\.run/);
  assert.match(swift, /AVVideoColorPrimaries_ITU_R_709_2/);
  assert.match(swift, /AVAssetExportPreset1920x1080/);
  assert.match(swift, /#available\(iOS 18\.0, \*\)/);
  assert.match(swift, /isLast \? \.forwards : \.removed/);
  assert.match(swift, /floor\(\$0 \/ 2\.0\) \* 2\.0/);
  assert.match(swift, /pruneStaleOutputs/);
}

(async () => {
  const { rotation } = loadTsModule('src/lib/rotation.ts', {});
  const artist = title => ({ title, kind: 'artist', id: title, artist: 'Artist' });
  const song = (name, title) => ({ kind: 'song', title, artist: name, id: title });
  const pool = [artist('Metallica'), artist('SZA'), artist('Taylor Swift')];
  assert.equal(rotation(pool, [artist('Kendrick Lamar')], [])[0].title, 'SZA');
  const track = song('SZA', 'Saturn');
  const candidates = [song('SZA Tribute', 'Cover'), track, { ...track, id: 'duplicate' }, song('SZA & Drake', 'Collab')];
  assert.deepEqual(rotation(candidates, [artist('SZA')], [], true).map(x => x.title), ['Saturn', 'Collab']);
  assert.equal(rotation(candidates, [], [], true).length, 0);
  assert.equal(rotation(candidates, [artist('Radiohead')], [{item: song('SZA', 'Good Days'), tier: 2}], true).length, 0);
  assert.equal(rotation(pool, [], [{ item: track, tier: 0 }]).some(a => a.title === 'SZA'), false);
  testViewShotPixels();
  await testStoryExports();
  await testSaveVideo();
  testAppConfigAndManifest();
  testWindowsBuildToolsRegex();
  testNativeModuleGuards();
  console.log('Native logic, ViewShot scaling, media sharing, and build config checks passed.');
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
