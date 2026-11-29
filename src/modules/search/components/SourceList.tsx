import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ExternalLink } from 'lucide-react-native';
import { AppText, Badge } from '../../../shared/components/primitives';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { confirmOpenLink } from '../../chat/components/MarkdownMessage';
import type { SourceRecord } from '../types';

/** Wikipedia pages have no publication date; the stored date is the last update. */
const WIKI_DOMAIN = /(^|\.)wikipedia\.org$/;

export function formatRetrieved(ts: number): string {
  return new Date(ts).toLocaleString();
}

export function SourceItem({ source }: { source: SourceRecord }): React.JSX.Element {
  const { colors, spacing, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Source ${source.marker}: ${source.title}, ${source.domain}`}
      onPress={() => confirmOpenLink(source.url)}
      style={({ pressed }) => [
        styles.item,
        {
          backgroundColor: colors.surfaceAlt,
          borderRadius: radius.md,
          padding: spacing.sm,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={styles.row}>
        <AppText variant="bodyStrong" style={styles.flex} numberOfLines={2}>
          [{source.marker}] {source.title}
        </AppText>
        <ExternalLink size={14} color={colors.textMuted} />
      </View>
      <AppText variant="caption" muted numberOfLines={1}>
        {source.domain}
        {source.publishedAt
          ? ` · ${WIKI_DOMAIN.test(source.domain) ? 'updated' : 'published'} ${source.publishedAt}`
          : ''}
      </AppText>
      <AppText variant="caption" muted>
        Retrieved {formatRetrieved(source.retrievedAt)}
      </AppText>
      <View style={[styles.row, { marginTop: 4, gap: 6 }]}>
        <Badge
          label={source.isPrimary ? 'Primary source' : 'Secondary source'}
          tone={source.isPrimary ? 'success' : 'neutral'}
        />
        {!source.fetched ? <Badge label="Snippet only" tone="warning" /> : null}
      </View>
    </Pressable>
  );
}

export function SourceList({
  sources,
}: {
  sources: readonly SourceRecord[];
}): React.JSX.Element | null {
  const { spacing } = useTheme();
  if (sources.length === 0) {
    return null;
  }
  return (
    <View style={{ marginTop: spacing.sm, gap: spacing.xs }} testID="source-list">
      <AppText variant="caption" muted>
        Sources
      </AppText>
      {sources.map(s => (
        <SourceItem key={s.id} source={s} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, paddingRight: 6 },
});
