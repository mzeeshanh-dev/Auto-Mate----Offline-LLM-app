import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  AlertTriangle,
  Brain,
  Copy,
  Cpu,
  Globe,
  Info,
  RefreshCw,
  Square,
  Volume2,
  Cloud,
} from 'lucide-react-native';
import { AppText, Badge, IconButton } from '../../../shared/components/primitives';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { SourceList } from '../../search/components/SourceList';
import type { SourceRecord } from '../../search/types';
import { NOTICE_TEXT, type Message } from '../types';
import { MarkdownMessage } from './MarkdownMessage';
import { TypingIndicator } from './TypingIndicator';

export function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface Props {
  message: Message;
  sources: readonly SourceRecord[];
  isLast: boolean;
  canRegenerate: boolean;
  onRegenerate: () => void;
  /** This reply is being read aloud. */
  speaking?: boolean;
  /** Read this reply aloud (or stop). */
  onSpeak?: () => void;
}

function GroundingBadge({ message }: { message: Message }): React.JSX.Element | null {
  if (message.role !== 'assistant' || message.status === 'streaming') {
    return null;
  }
  const cloud = message.modelId?.startsWith('groq:') ?? false;
  if (message.grounding === 'web') {
    return (
      <Badge
        label={cloud ? 'Web-grounded · Groq' : 'Web-grounded'}
        tone="success"
        icon={Globe}
        testID="badge-web"
      />
    );
  }
  if (cloud) {
    return <Badge label="Groq · cloud" tone="info" icon={Cloud} testID="badge-cloud" />;
  }
  if (message.grounding === 'memory') {
    return <Badge label="Local model + memory · unverified" tone="info" icon={Brain} />;
  }
  if (message.grounding === 'local') {
    return (
      <Badge label="Local model · unverified" tone="neutral" icon={Cpu} testID="badge-local" />
    );
  }
  return null;
}

function MessageBubbleImpl({
  message,
  sources,
  isLast,
  canRegenerate,
  onRegenerate,
  speaking,
  onSpeak,
}: Props): React.JSX.Element {
  const { colors, spacing, radius } = useTheme();
  const isUser = message.role === 'user';
  const streaming = message.status === 'streaming';
  const textColor = isUser ? colors.userBubbleText : colors.text;

  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      testID={`message-${message.role}`}
      style={[
        styles.container,
        { alignItems: isUser ? 'flex-end' : 'stretch', marginVertical: spacing.xs },
      ]}
    >
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: isUser ? colors.userBubble : colors.assistantBubble,
            borderRadius: radius.lg,
            borderBottomRightRadius: isUser ? 6 : radius.lg,
            borderTopLeftRadius: isUser ? radius.lg : 6,
            padding: spacing.md,
            maxWidth: isUser ? '86%' : '100%',
            borderWidth: isUser ? 0 : StyleSheet.hairlineWidth,
            borderColor: colors.border,
          },
          isUser ? { elevation: 1 } : null,
        ]}
      >
        {isUser ? (
          <AppText color={textColor} selectable>
            {message.content}
          </AppText>
        ) : message.content ? (
          <MarkdownMessage content={message.content} color={textColor} />
        ) : streaming ? (
          <TypingIndicator />
        ) : null}

        {message.notice ? (
          <View
            style={[
              styles.notice,
              { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: spacing.sm },
            ]}
          >
            <Info size={14} color={colors.warning} />
            <AppText variant="caption" style={styles.flex} testID="message-notice">
              {NOTICE_TEXT[message.notice]}
            </AppText>
          </View>
        ) : null}

        {message.status === 'interrupted' ? (
          <AppText variant="caption" muted style={{ marginTop: 4 }}>
            Response stopped before completion.
          </AppText>
        ) : null}
        {message.status === 'error' ? (
          <View style={[styles.notice, { marginTop: 4 }]}>
            <AlertTriangle size={14} color={colors.danger} />
            <AppText variant="caption" color={colors.danger} style={styles.flex}>
              The response failed{message.errorCode ? ` (${message.errorCode})` : ''}. Try
              regenerating.
            </AppText>
          </View>
        ) : null}

        {!isUser ? <SourceList sources={sources} /> : null}
      </View>

      <View style={[styles.meta, { justifyContent: isUser ? 'flex-end' : 'flex-start' }]}>
        <AppText variant="caption" muted>
          {formatTimestamp(message.createdAt)}
        </AppText>
        <View style={styles.badgeSlot}>
          <GroundingBadge message={message} />
        </View>
        {!isUser && !streaming && message.content && onSpeak ? (
          <IconButton
            testID="speak-button"
            icon={speaking ? Square : Volume2}
            size={16}
            label={speaking ? 'Stop speaking' : 'Speak this reply'}
            color={speaking ? colors.secondary : colors.textMuted}
            onPress={onSpeak}
          />
        ) : null}
        {!isUser && !streaming && message.content ? (
          <IconButton
            icon={Copy}
            size={16}
            label="Copy response"
            color={colors.textMuted}
            onPress={() => Clipboard.setString(message.content)}
          />
        ) : null}
        {!isUser && isLast && canRegenerate && !streaming ? (
          <IconButton
            icon={RefreshCw}
            size={16}
            label="Regenerate response"
            color={colors.textMuted}
            onPress={onRegenerate}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

export const MessageBubble = memo(MessageBubbleImpl);

const styles = StyleSheet.create({
  container: { width: '100%' },
  bubble: {},
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 6 },
  flex: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  badgeSlot: { justifyContent: 'center' },
});
