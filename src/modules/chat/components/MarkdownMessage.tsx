import React, { useMemo } from 'react';
import { Alert, Linking } from 'react-native';
import Markdown from 'react-native-markdown-display';
import MarkdownIt from 'markdown-it';
import { useTheme } from '../../../app/theme/ThemeProvider';
import { parseHttpUrl } from '../../../shared/utils/url';

/**
 * Security notes:
 * - `html: false`: raw HTML in model/web output is rendered as text, never interpreted.
 * - `linkify: false`: disables auto-linking, which also avoids the linkify-it
 *   ReDoS advisories (GHSA-22p9-wv53-3rq4, GHSA-v245-v573-v5vm) on untrusted text.
 * - Images are disabled so model output cannot trigger network requests.
 * - Explicit markdown links open only for http(s) after user confirmation.
 */
const parser = new MarkdownIt({ html: false, linkify: false, typographer: false }).disable([
  'image',
]);

export function confirmOpenLink(url: string): boolean {
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.hasCredentials) {
    return false;
  }
  Alert.alert('Open link?', `This will open ${parsed.hostname} in your browser.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Open', onPress: () => void Linking.openURL(url) },
  ]);
  return false;
}

export function MarkdownMessage({
  content,
  color,
}: {
  content: string;
  color: string;
}): React.JSX.Element {
  const theme = useTheme();
  const style = useMemo(
    () => ({
      body: { color, fontSize: 15, lineHeight: 22 },
      paragraph: { marginTop: 0, marginBottom: 8 },
      heading1: { fontSize: 20, fontWeight: '700' as const, marginBottom: 6, color },
      heading2: { fontSize: 18, fontWeight: '700' as const, marginBottom: 6, color },
      heading3: { fontSize: 16, fontWeight: '700' as const, marginBottom: 4, color },
      code_inline: {
        backgroundColor: theme.colors.codeBackground,
        color: theme.colors.text,
        fontFamily: 'monospace',
        borderRadius: 4,
        paddingHorizontal: 4,
      },
      code_block: {
        backgroundColor: theme.colors.codeBackground,
        color: theme.colors.text,
        fontFamily: 'monospace',
        fontSize: 13,
        borderRadius: 8,
        padding: 10,
      },
      fence: {
        backgroundColor: theme.colors.codeBackground,
        color: theme.colors.text,
        fontFamily: 'monospace',
        fontSize: 13,
        borderRadius: 8,
        padding: 10,
        borderWidth: 0,
      },
      blockquote: {
        backgroundColor: theme.colors.surfaceAlt,
        borderLeftColor: theme.colors.secondary,
        borderLeftWidth: 3,
        paddingHorizontal: 8,
      },
      link: { color: theme.colors.secondary, textDecorationLine: 'underline' as const },
      bullet_list: { marginBottom: 6 },
      ordered_list: { marginBottom: 6 },
      table: { borderColor: theme.colors.border },
      tr: { borderColor: theme.colors.border },
    }),
    [color, theme],
  );
  return (
    <Markdown markdownit={parser} style={style} onLinkPress={confirmOpenLink}>
      {content}
    </Markdown>
  );
}
