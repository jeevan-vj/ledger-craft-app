const appJson = require('./app.json');
const EAS_PROJECT_ID = '6bb662da-bb2f-405d-876f-cea471908f74';
const CAMERA_USAGE = 'EasyBizInvoice uses your camera to scan receipts, invoices and bills so their details can be filled in for you, and to take a photo for your business logo.';
const PHOTOS_USAGE = 'EasyBizInvoice uses your photo library so you can choose receipt, invoice and bill images to scan, and pick an image for your business logo.';

module.exports = {
  expo: {
    name: 'EasyBizInvoice',
    owner: 'jnok',
    slug: 'easybizinvoice',
    version: appJson.expo.version,
    runtimeVersion: { policy: 'fingerprint' },
    updates: {
      url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
    },
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'automatic',
    ios: {
      supportsTablet: false,
      bundleIdentifier: 'com.easybizinvoice.app',
      usesAppleSignIn: true,
      buildNumber: appJson.expo.ios.buildNumber,
      associatedDomains: ['applinks:easybiz.iamjeevan.com'],
      config: {
        usesNonExemptEncryption: false,
      },
      infoPlist: {
        NSCameraUsageDescription: CAMERA_USAGE,
        NSPhotoLibraryUsageDescription: PHOTOS_USAGE,
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#1B262C',
      },
      package: 'com.easybizinvoice.app',
      versionCode: appJson.expo.android.versionCode,
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            {
              scheme: 'https',
              host: 'easybiz.iamjeevan.com',
              pathPrefix: '/shared/invoice/',
            },
            {
              scheme: 'https',
              host: 'easybiz.iamjeevan.com',
              pathPrefix: '/shared/quote/',
            },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
      permissions: [
        'CAMERA',
        'READ_EXTERNAL_STORAGE',
      ],
      // Google Play limits READ_MEDIA_IMAGES to apps that need constant photo access; the photo
      // picker works without it. The Expo template adds SYSTEM_ALERT_WINDOW for debug overlays.
      blockedPermissions: [
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.SYSTEM_ALERT_WINDOW',
      ],
      predictiveBackGestureEnabled: false,
    },
    plugins: [
      // Keep first: Expo runs native mods from later plugins first, so listing the gate
      // first makes it run after Sentry adds sentry.gradle and its Xcode build phases.
      './plugins/withSentryUploadGate',
      // No biometric unlock, so no Face ID usage string.
      ['expo-secure-store', { faceIDPermission: false }],
      // Receipt scanning and logo upload only; the app never records audio.
      [
        'expo-image-picker',
        {
          cameraPermission: CAMERA_USAGE,
          photosPermission: PHOTOS_USAGE,
          microphonePermission: false,
        },
      ],
      'expo-apple-authentication',
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          resizeMode: 'contain',
          backgroundColor: '#1B262C',
        },
      ],
      'react-native-bottom-tabs',
      [
        '@sentry/react-native/expo',
        {
          url: 'https://us.sentry.io/',
          organization: 'ledgercraft',
          project: process.env.SENTRY_PROJECT || 'ledgercraft-mobile',
        },
      ],
    ],
    scheme: 'easybizinvoice',
    extra: {
      eas: {
        projectId: EAS_PROJECT_ID,
      },
    },
  },
};
