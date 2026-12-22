import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Pressable,
  StyleSheet,
  TextInput,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth, useStore } from '@/store';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/navigation/types';
import { ModernInput } from '@/components/ui/ModernInput';
import { ModernButton } from '@/components/ui/ModernButton';
import { BrandMark, BRAND_NAME } from '@/components/ui/BrandMark';
import { authErrorMessage } from '@/features/auth/api/authApi';
import { AppleContinue } from '@/features/auth/AppleContinue';
import { GoogleContinue } from '@/features/auth/GoogleContinue';
import { radius, space } from '@/theme/tokens';
import { useTheme } from '@/theme';

type LoginScreenNavigationProp = NativeStackNavigationProp<AuthStackParamList, 'Login'>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WRONG_CREDENTIALS = 'That email and password don’t match. Check them and try again.';

// Sign-in only checks that something sensible was entered. Password rules
// belong to sign-up; enforcing them here locks out older accounts.
function validate(email: string, password: string) {
  const trimmed = email.trim();
  return {
    email: !trimmed ? 'Enter your email address.' : EMAIL_PATTERN.test(trimmed) ? '' : 'Enter a valid email address, like name@business.co.nz.',
    password: password ? '' : 'Enter your password.',
  };
}

function signInFailureCopy(error: unknown): string {
  const message = authErrorMessage(error);
  return !message || message === 'Please sign in again.' ? WRONG_CREDENTIALS : message;
}

export default function LoginScreen() {
  const theme = useTheme();
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<LoginScreenNavigationProp>();
  const { signIn, signInWithGoogle, signInWithApple } = useAuth();
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({ email: '', password: '' });
  const [formError, setFormError] = useState('');

  const handleGoogle = async () => {
    setGoogleLoading(true);
    const result = await signInWithGoogle();
    setGoogleLoading(false);
    if (result.cancelled) return;
    if (result.error) {
      Alert.alert('Google sign-in', authErrorMessage(result.error));
      return;
    }
    if (!useStore.getState().hasCompletedOnboarding) navigation.replace('Onboarding');
  };

  const handleApple = async () => {
    setAppleLoading(true);
    const result = await signInWithApple();
    setAppleLoading(false);
    if (result.cancelled) return;
    if (result.error) {
      Alert.alert('Sign in with Apple', authErrorMessage(result.error));
      return;
    }
    if (!useStore.getState().hasCompletedOnboarding) navigation.replace('Onboarding');
  };

  const handleLogin = async () => {
    if (loading) return;
    const errors = validate(email, password);
    setFieldErrors(errors);
    setFormError('');
    if (errors.email || errors.password) return;

    setLoading(true);
    const { error } = await signIn(email.trim(), password);
    setLoading(false);

    if (error) {
      setFormError(signInFailureCopy(error));
    } else if (!useStore.getState().hasCompletedOnboarding) {
      navigation.replace('Onboarding');
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xxl, paddingBottom: insets.bottom + space.xxl }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brand}>
          <BrandMark size={48} />
          <Text style={styles.wordmark}>{BRAND_NAME}</Text>
        </View>

        <Text style={styles.title} accessibilityRole="header">
          Sign in to {BRAND_NAME}
        </Text>
        <Text style={styles.subtitle}>Welcome back.</Text>

        <AppleContinue mode="sign-in" loading={appleLoading} onPress={() => void handleApple()} />
        <GoogleContinue divider loading={googleLoading} onPress={() => void handleGoogle()} />

        <ModernInput
          label="Email address"
          value={email}
          onChangeText={(text) => {
            setEmail(text);
            if (fieldErrors.email) setFieldErrors((current) => ({ ...current, email: '' }));
          }}
          placeholder="name@business.co.nz"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="username"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          error={fieldErrors.email}
        />

        <ModernInput
          ref={passwordRef}
          label="Password"
          value={password}
          onChangeText={(text) => {
            setPassword(text);
            if (fieldErrors.password) setFieldErrors((current) => ({ ...current, password: '' }));
          }}
          placeholder="Your password"
          secureTextEntry
          showPasswordToggle
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void handleLogin()}
          error={fieldErrors.password}
        />

        <Pressable
          onPress={() => navigation.navigate('ForgotPassword')}
          accessibilityRole="button"
          accessibilityLabel="Forgot password?"
          hitSlop={8}
          style={styles.forgot}
        >
          <Text style={styles.link}>Forgot password?</Text>
        </Pressable>

        {formError ? (
          <View style={styles.formError} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Feather name="alert-circle" size={16} color={theme.colors.danger} style={styles.formErrorIcon} />
            <Text style={styles.formErrorText}>{formError}</Text>
          </View>
        ) : null}

        <ModernButton onPress={handleLogin} variant="primary" size="lg" fullWidth loading={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </ModernButton>

        <Pressable
          onPress={() => navigation.navigate('Signup')}
          accessibilityRole="button"
          accessibilityLabel={`New to ${BRAND_NAME}? Create an account`}
          style={styles.footerLink}
        >
          <Text style={styles.footer}>
            New to {BRAND_NAME}? <Text style={styles.link}>Create an account</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: palette.surface,
    },
    content: {
      flexGrow: 1,
      paddingHorizontal: space.xxl,
    },
    brand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      marginBottom: 40,
    },
    wordmark: {
      ...type.headline,
    },
    title: {
      ...type.title,
      marginBottom: 6,
    },
    subtitle: {
      ...type.subhead,
      marginBottom: 28,
    },
    forgot: {
      alignSelf: 'flex-end',
      minHeight: 44,
      justifyContent: 'center',
      marginTop: -space.sm,
      marginBottom: space.md,
    },
    link: {
      color: palette.accentText,
      fontWeight: '600',
      fontSize: 15,
    },
    formError: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: space.sm,
      backgroundColor: palette.dangerFill,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.md,
      marginBottom: space.lg,
    },
    formErrorIcon: {
      marginTop: 1,
    },
    formErrorText: {
      flex: 1,
      color: palette.danger,
      fontSize: 15,
      lineHeight: 20,
    },
    footerLink: {
      marginTop: space.xl,
      minHeight: 44,
      justifyContent: 'center',
    },
    footer: {
      ...type.subhead,
      textAlign: 'center',
    },
  });
