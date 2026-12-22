/* global jest */
// Jest stand-in for the native Sign in with Apple module (used automatically for
// the node module). Unavailable by default; tests opt in with isAvailableAsync.
const React = require('react');
const { Pressable, Text } = require('react-native');

const labels = { 0: 'Sign in with Apple', 1: 'Continue with Apple', 2: 'Sign up with Apple' };

function AppleAuthenticationButton({ onPress, buttonType }) {
  const label = labels[buttonType] ?? 'Sign in with Apple';
  return React.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: label, onPress }, React.createElement(Text, null, label));
}

module.exports = {
  isAvailableAsync: jest.fn(async () => false),
  signInAsync: jest.fn(async () => {
    throw Object.assign(new Error('The user canceled the authorization attempt'), { code: 'ERR_REQUEST_CANCELED' });
  }),
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
  AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
  AppleAuthenticationButton,
};
