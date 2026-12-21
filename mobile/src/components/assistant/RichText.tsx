import React from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '@/theme';

/**
 * Small, safe formatter for assistant text: **bold**, `code`, and lines that
 * start with "- " or "• " as bullets. Everything else is shown as plain text;
 * nothing is interpreted as a link, HTML, or markup beyond these three.
 */

type Segment = { kind: 'plain' | 'bold' | 'code'; text: string };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
const BULLET = /^\s*[-•]\s+/;

export function inlineSegments(line: string): Segment[] {
  const segments: Segment[] = [];
  for (const piece of line.split(INLINE)) {
    if (!piece) continue;
    if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) segments.push({ kind: 'bold', text: piece.slice(2, -2) });
    else if (piece.length > 2 && piece.startsWith('`') && piece.endsWith('`')) segments.push({ kind: 'code', text: piece.slice(1, -1) });
    else segments.push({ kind: 'plain', text: piece });
  }
  return segments;
}

function Inline({ line, style }: { line: string; style: StyleProp<TextStyle> }) {
  const theme = useTheme();
  const segments = inlineSegments(line);
  const segmentStyle = (segment: Segment): StyleProp<TextStyle> => {
    if (segment.kind === 'bold') return styles.bold;
    if (segment.kind === 'code') return [styles.code, { backgroundColor: theme.colors.fill, color: theme.colors.text }];
    return undefined;
  };
  // One segment renders as one Text so screen readers and tests read it whole.
  if (segments.length === 1) return <Text style={[style, segmentStyle(segments[0])]}>{segments[0].text}</Text>;
  return (
    <Text style={style}>
      {segments.map((segment, index) => (
        segment.kind === 'plain' ? segment.text : <Text key={index} style={segmentStyle(segment)}>{segment.text}</Text>
      ))}
    </Text>
  );
}

function visibleLines(text: string): string[] {
  return text.split('\n').filter((line, index, all) => line.trim() !== '' || (index > 0 && index < all.length - 1));
}

/**
 * True when the text renders as a block (several lines or any bullet). Bullet
 * rows flex to fill their parent and add no intrinsic width, so a block needs
 * a container with a definite width or it shrinks to its widest plain line.
 */
export function isRichTextBlock(text: string): boolean {
  const lines = visibleLines(text);
  return lines.length > 1 || lines.some((line) => BULLET.test(line));
}

export function RichText({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
  const theme = useTheme();
  const base = [theme.type.body, styles.body, style];
  const lines = visibleLines(text);
  if (!isRichTextBlock(text)) return <Inline line={lines[0] ?? ''} style={base} />;
  return (
    <View style={styles.block}>
      {lines.map((line, index) => {
        if (BULLET.test(line)) {
          return (
            <View key={index} style={styles.bulletRow}>
              <Text style={[base, styles.dot, { color: theme.colors.accentText }]} accessibilityElementsHidden importantForAccessibility="no">•</Text>
              <View style={styles.bulletText}><Inline line={line.replace(BULLET, '')} style={base} /></View>
            </View>
          );
        }
        if (line.trim() === '') return <View key={index} style={styles.gap} />;
        return <Inline key={index} line={line} style={base} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { lineHeight: 23 },
  block: { gap: 4, alignSelf: 'stretch' },
  bold: { fontWeight: '700' },
  code: { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }), fontSize: 15, borderRadius: 4 },
  bulletRow: { flexDirection: 'row', gap: 8, paddingLeft: 2 },
  dot: { width: 12 },
  bulletText: { flex: 1, minWidth: 0 },
  gap: { height: 4 },
});
