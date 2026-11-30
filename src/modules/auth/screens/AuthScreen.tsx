import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Eye, EyeOff, LogIn, Sparkles, UserPlus } from 'lucide-react-native';
import { useServices } from '../../../app/providers/ServicesProvider';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { AppText, Button, Segmented } from '../../../shared/components/primitives';
import { TextField } from '../../../shared/components/inputs';
import { useKeyboardInset } from '../../../shared/hooks/useKeyboardInset';
import { toAppError, userMessageFor } from '../../../core/errors/AppError';
import { EMAIL_PATTERN, passwordProblem } from '../AuthService';

type Mode = 'signin' | 'signup';

/** Sign in / create account. Shown until a user is signed in. */
export function AuthScreen(): React.JSX.Element {
  const { auth } = useServices();
  const { colors, spacing, radius } = useTheme();
  const keyboard = useKeyboardInset();
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const emailError = touched && !EMAIL_PATTERN.test(email.trim()) ? 'Enter a valid email.' : null;
  const passwordError = touched && mode === 'signup' ? passwordProblem(password) : null;
  const confirmError =
    touched && mode === 'signup' && confirm !== password ? 'Passwords do not match.' : null;
  const nameError = touched && mode === 'signup' && !name.trim() ? 'Enter your name.' : null;

  const submit = async () => {
    setTouched(true);
    setError(null);
    const invalid =
      !EMAIL_PATTERN.test(email.trim()) ||
      (mode === 'signin' && !password) ||
      (mode === 'signup' && (!name.trim() || passwordProblem(password) || confirm !== password));
    if (invalid) {
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        await auth.signIn(email, password);
      } else {
        await auth.signUp(name, email, password);
      }
    } catch (e) {
      const appError = toAppError(e);
      setError(appError.code === 'VALIDATION_FAILED' ? appError.message : userMessageFor(appError));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setTouched(false);
    setConfirm('');
  };

  return (
    <Animated.View
      ref={keyboard.ref}
      style={[styles.fill, { backgroundColor: colors.background }, keyboard.style]}
      testID="auth-screen"
    >
      <ScrollView
        contentContainerStyle={[styles.content, { padding: spacing.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        <Animated.View entering={FadeIn.duration(220)} style={styles.header}>
          <View style={[styles.logo, { backgroundColor: colors.accent }]}>
            <Sparkles size={34} color={colors.accentText} />
          </View>
          <AppText variant="title" style={styles.center}>
            Auto Mate
          </AppText>
          <AppText muted style={styles.center}>
            {mode === 'signin' ? 'Welcome back. Sign in to continue.' : 'Create your account.'}
          </AppText>
        </Animated.View>

        <Segmented<Mode>
          testID="auth-mode"
          value={mode}
          onChange={switchMode}
          options={[
            { value: 'signin', label: 'Sign in' },
            { value: 'signup', label: 'Create account' },
          ]}
        />

        <View style={{ height: spacing.md }} />
        {mode === 'signup' ? (
          <TextField
            testID="auth-name"
            label="Name"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            maxLength={60}
            error={nameError}
          />
        ) : null}
        <TextField
          testID="auth-email"
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          maxLength={200}
          error={emailError}
        />
        <View>
          <TextField
            testID="auth-password"
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoComplete={mode === 'signin' ? 'password' : 'new-password'}
            maxLength={128}
            error={passwordError}
            style={styles.passwordField}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            onPress={() => setShowPassword(v => !v)}
            style={[styles.eye, { borderRadius: radius.md }]}
            hitSlop={8}
          >
            {showPassword ? (
              <EyeOff size={20} color={colors.textMuted} />
            ) : (
              <Eye size={20} color={colors.textMuted} />
            )}
          </Pressable>
        </View>
        {mode === 'signup' ? (
          <TextField
            testID="auth-confirm"
            label="Confirm password"
            value={confirm}
            onChangeText={setConfirm}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            maxLength={128}
            error={confirmError}
          />
        ) : null}
        {mode === 'signup' ? (
          <AppText variant="caption" muted>
            At least 8 characters, with letters and a number.
          </AppText>
        ) : null}

        {error ? (
          <Animated.View entering={FadeIn.duration(160)}>
            <AppText testID="auth-error" color={colors.danger} style={{ marginTop: spacing.sm }}>
              {error}
            </AppText>
          </Animated.View>
        ) : null}

        <Button
          testID="auth-submit"
          label={mode === 'signin' ? 'Sign in' : 'Create account'}
          icon={mode === 'signin' ? LogIn : UserPlus}
          loading={busy}
          onPress={() => void submit()}
          style={{ marginTop: spacing.lg }}
        />
        <AppText variant="caption" muted style={[styles.center, { marginTop: spacing.lg }]}>
          Accounts are stored on this phone for now, with encrypted (hashed) passwords.
        </AppText>
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center' },
  header: { alignItems: 'center', marginBottom: 24, gap: 6 },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  center: { textAlign: 'center' },
  passwordField: { paddingRight: 48 },
  eye: {
    position: 'absolute',
    right: 6,
    bottom: 10,
    width: 40,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
