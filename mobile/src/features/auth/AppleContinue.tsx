import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { getAppleSignInAvailable } from '@/features/auth/api/authApi';
import { useTheme } from '@/theme';
import { space } from '@/theme/tokens';

/**
 * Native Sign in with Apple button. Renders only on iOS devices that support
 * it and when the server accepts Apple identity tokens.
 */
export function AppleContinue({
  onPress,
  loading = false,
  mode = 'continue',
}: {
  onPress: () => void;
  loading?: boolean;
  mode?: 'sign-in' | 'sign-up' | 'continue';
}) {
  const { isDark } = useTheme();
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    getAppleSignInAvailable()
      .then((available) => {
        if (active) setEnabled(available);
      })
      .catch(() => {
        if (active) setEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!enabled) return null;

  const buttonType = mode === 'sign-in'
    ? AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN
    : mode === 'sign-up'
      ? AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP
      : AppleAuthentication.AppleAuthenticationButtonType.CONTINUE;

  return (
    <View style={styles.wrap} pointerEvents={loading ? 'none' : 'auto'} accessibilityState={{ busy: loading }}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={buttonType}
        buttonStyle={isDark
          ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
          : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={999}
        style={[styles.button, loading && styles.loading]}
        onPress={onPress}
      />
      {loading ? <ActivityIndicator style={StyleSheet.absoluteFill} color={isDark ? '#000000' : '#FFFFFF'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginBottom: space.md,
  },
  button: {
    width: '100%',
    height: 52,
  },
  loading: {
    opacity: 0.6,
  },
});
