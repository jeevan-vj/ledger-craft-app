module.exports = {
  preset: 'jest-expo',
  // Gesture Handler 3 needs its own mocks under Jest (a root view and the UI runtime are native).
  setupFiles: ['<rootDir>/jest.gesture-setup.js', 'react-native-gesture-handler/jestSetup.js'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  // Reanimated 4.7+ loads native Worklets on import; its resolver swaps in the web build under Jest.
  resolver: 'react-native-reanimated/jest/resolver',
  testEnvironment: 'node',
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|@sentry/.*|native-base|react-native-svg|@supabase/.*)'
  ],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^hono/http-exception$': '<rootDir>/src/shims/hono-http-exception.ts',
    '^hono/utils/http-status$': '<rootDir>/src/shims/hono-http-status.ts',
    '^@ledgercraft/contracts$': '<rootDir>/../packages/contracts/src/index.ts',
    '^zod$': '<rootDir>/node_modules/zod',
    '^@babel/runtime/(.*)$': '<rootDir>/node_modules/@babel/runtime/$1',
  },
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/__tests__/**',
    '!src/**/*.test.{ts,tsx}',
  ],
  coverageThreshold: {
    global: {
      statements: 50,
      branches: 40,
      functions: 50,
      lines: 50,
    },
  },
  testMatch: [
    '**/__tests__/**/*.test.(ts|tsx|js)',
    '**/*.(test|spec).(ts|tsx|js)'
  ],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  testTimeout: 10000, // 10 seconds for integration tests with Supabase
};

