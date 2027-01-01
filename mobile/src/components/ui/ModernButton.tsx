import React from 'react';
import {
  Text,
  ActivityIndicator,
  View,
  StyleSheet,
} from 'react-native';
import { OPACITY } from '@/utils/animations';
import { lightImpactHaptic } from '@/utils/haptics';
import { radius } from '@/theme/tokens';
import { useTheme } from '@/theme';
import { AppPressable } from './AppPressable';

interface ModernButtonProps {
  onPress: () => void;
  children: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  style?: object;
}

export function ModernButton({
  onPress,
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  icon,
  iconPosition = 'left',
  style,
}: ModernButtonProps) {
  const theme = useTheme();
  const { colors: palette, type } = theme;
  const styles = createStyles(theme);
  const isDisabled = disabled || loading;
  const padding = {
    sm: { paddingHorizontal: 14, minHeight: theme.control.touchTarget },
    md: { paddingHorizontal: 20, height: 52 },
    lg: { paddingHorizontal: 24, height: 56 },
  };

  return (
    // Not a gesture-handler tap: those never arrive inside an Android Modal.
    <AppPressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={() => { lightImpactHaptic(); onPress(); }}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.primary,
        variant === 'secondary' && styles.secondary,
        variant === 'outline' && styles.outline,
        variant === 'ghost' && styles.ghost,
        fullWidth && styles.fullWidth,
        isDisabled && styles.disabled,
        pressed && { transform: [{ scale: theme.motion.pressedScale }] },
        style,
      ]}
    >
      <View style={[styles.buttonContent, padding[size], fullWidth && styles.fullWidth]}>
        {loading ? (
          <ActivityIndicator
            size="small"
            color={variant === 'primary' ? palette.accentForeground : palette.text}
            style={{ marginRight: 8 }}
          />
        ) : null}
        {!loading && icon && iconPosition === 'left' ? (
          <View style={{ marginRight: 8 }}>{icon}</View>
        ) : null}
        <Text
          style={[
            styles.buttonText,
            variant === 'primary' ? styles.primaryText : styles.secondaryText,
            size === 'lg' && { fontSize: 17 },
          ]}
        >
          {children}
        </Text>
        {!loading && icon && iconPosition === 'right' ? (
          <View style={{ marginLeft: 8 }}>{icon}</View>
        ) : null}
      </View>
    </AppPressable>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  button: {
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontWeight: '600',
    textAlign: 'center',
    fontSize: 16,
  },
  primary: {
    backgroundColor: palette.accent,
  },
  primaryText: {
    color: palette.accentForeground,
  },
  secondary: {
    backgroundColor: palette.fill,
  },
  outline: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: palette.separator,
  },
  ghost: {
    backgroundColor: 'transparent',
  },
  secondaryText: {
    color: palette.text,
  },
  fullWidth: {
    width: '100%',
  },
  disabled: {
    opacity: OPACITY.disabled,
  },
});

export default ModernButton;
