import type { ReactNode } from 'react';
import { KeyboardAvoidingView, StyleSheet } from 'react-native';
import { useHeaderHeight } from '@react-navigation/elements';

type Props = { children: ReactNode };

/**
 * The Android app draws edge to edge, so the system no longer resizes the window for the keyboard.
 * This shortens the screen by the part the keyboard covers, which lets scroll views reach their last
 * field and keeps footers visible. Screens inside must not subtract the keyboard again on Android.
 */
function KeyboardLayout({ children }: Props) {
  // The keyboard is measured from the top of the window, and the screen from below its header.
  const headerHeight = useHeaderHeight();

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={styles.fill}>
      {children}
    </KeyboardAvoidingView>
  );
}

export function keyboardLayout({ children }: Props) {
  return <KeyboardLayout>{children}</KeyboardLayout>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
