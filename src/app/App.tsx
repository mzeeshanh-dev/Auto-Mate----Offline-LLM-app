import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AlertTriangle } from 'lucide-react-native';
import { createAppServices, type AppServices } from './composition';
import { createPlatformDeps } from './platform';
import { ServicesProvider, useStore } from './providers/ServicesProvider';
import { StaticThemeProvider, ThemeProvider, useTheme } from './theme/ThemeProvider';
import { RootNavigator } from './navigation/RootNavigator';
import { Button, EmptyState } from '../shared/components/primitives';
import { logger } from '../core/logging/logger';
import { toAppError, userMessageFor } from '../core/errors/AppError';

type BootState =
  | { kind: 'loading' }
  | { kind: 'ready'; services: AppServices }
  | { kind: 'failed'; message: string };

function BootScreen({
  state,
  onRetry,
}: {
  state: BootState;
  onRetry: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View style={[styles.center, { backgroundColor: colors.background }]}>
      {state.kind === 'failed' ? (
        <EmptyState
          icon={AlertTriangle}
          title="Auto Mate could not start"
          description={state.message}
          action={<Button label="Try again" onPress={onRetry} />}
        />
      ) : (
        <ActivityIndicator color={colors.primary} accessibilityLabel="Starting" />
      )}
    </View>
  );
}

function ThemedStatusBar(): React.JSX.Element {
  const theme = useTheme();
  return <StatusBar barStyle={theme.scheme === 'dark' ? 'light-content' : 'dark-content'} />;
}

function ReadyApp({ services }: { services: AppServices }): React.JSX.Element {
  // Subscribe so the provider tree re-renders on theme changes.
  useStore(services.settings.state);
  return (
    <ServicesProvider services={services}>
      <ThemeProvider settings={services.settings}>
        <ThemedStatusBar />
        <RootNavigator />
      </ThemeProvider>
    </ServicesProvider>
  );
}

export default function App(): React.JSX.Element {
  const [state, setState] = useState<BootState>({ kind: 'loading' });

  const boot = useCallback(() => {
    setState({ kind: 'loading' });
    createPlatformDeps()
      .then(createAppServices)
      .then(services => setState({ kind: 'ready', services }))
      .catch((e: unknown) => {
        const error = toAppError(e, 'DB_OPEN_FAILED');
        logger.error('app.boot_failed', { code: error.code });
        setState({ kind: 'failed', message: userMessageFor(error) });
      });
  }, []);

  useEffect(boot, [boot]);

  return (
    <SafeAreaProvider>
      {state.kind === 'ready' ? (
        <ReadyApp services={state.services} />
      ) : (
        <StaticThemeProvider>
          <BootScreen state={state} onRetry={boot} />
        </StaticThemeProvider>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
