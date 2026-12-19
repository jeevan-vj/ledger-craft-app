// Gesture Handler 3 under Jest. App.tsx wraps the app in GestureHandlerRootView; tests render
// components on their own, so give them the same root context the app provides.
jest.mock('react-native-gesture-handler/lib/module/GestureHandlerRootViewContext', () => {
  const React = require('react');
  return { __esModule: true, default: React.createContext(true) };
});
// Reanimated's Jest resolver loads the web build of Worklets, which has no UI runtime to bind.
jest.mock('react-native-gesture-handler/lib/module/handlers/gestures/installUIRuntimeBindings', () => ({
  installUIRuntimeBindings: () => undefined,
}));
