import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModernButton } from '@/components/ui/ModernButton';
import { getAuthProviders } from '@/features/auth/api/authApi';
import { useTheme } from '@/theme';
import { space } from '@/theme/tokens';

export function GoogleContinue({
  onPress,
  loading = false,
  divider = false,
}: {
  onPress: () => void;
  loading?: boolean;
  /** Adds an "or use email" rule below the button, for screens where email fields follow. */
  divider?: boolean;
}) {
  const { colors, type } = useTheme();
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    getAuthProviders()
      .then((providers) => {
        if (active) setEnabled(providers.google);
      })
      .catch(() => {
        if (active) setEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!enabled) return null;

  return (
    <View style={styles.wrap}>
      <ModernButton variant="outline" size="lg" fullWidth loading={loading} onPress={onPress}>
        Continue with Google
      </ModernButton>
      {divider ? (
        <View style={styles.divider} accessible={false} importantForAccessibility="no-hide-descendants">
          <View style={[styles.rule, { backgroundColor: colors.separator }]} />
          <Text style={type.footnote}>or use email</Text>
          <View style={[styles.rule, { backgroundColor: colors.separator }]} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginBottom: space.md,
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.lg,
    marginBottom: space.sm,
  },
  rule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
});
