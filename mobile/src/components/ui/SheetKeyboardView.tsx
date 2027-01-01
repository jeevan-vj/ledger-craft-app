import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';

/**
 * Fills a Modal and, on Android, keeps its content above the keyboard. A Modal opens in its own
 * window, so the tab screens' keyboardLayout does not reach it. On iOS this is a plain container.
 */
export function SheetKeyboardView({ children }: { children: ReactNode }) {
  return (
    <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === 'android'} style={styles.fill}>
      {children}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
