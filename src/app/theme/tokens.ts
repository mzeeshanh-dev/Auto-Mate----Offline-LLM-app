/**
 * Design tokens. Colours are defined once per scheme; components read them via
 * useTheme() and never hard-code hex values.
 */
export interface ColorTokens {
  readonly background: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly border: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textInverse: string;
  readonly primary: string;
  readonly primaryPressed: string;
  readonly secondary: string;
  readonly accent: string;
  readonly accentText: string;
  readonly userBubble: string;
  readonly userBubbleText: string;
  readonly assistantBubble: string;
  readonly codeBackground: string;
  readonly danger: string;
  readonly warning: string;
  readonly success: string;
  readonly info: string;
  readonly gradientStart: string;
  readonly gradientEnd: string;
  /** Soft halo around the voice orb and the active tab. */
  readonly glow: string;
  /** Raised surfaces (tab bar, composer). */
  readonly elevated: string;
  /** Voice orb core colours (listening / thinking / speaking). */
  readonly orbListen: string;
  readonly orbThink: string;
  readonly orbSpeak: string;
}

const palette = {
  forest900: '#0F2E22',
  forest700: '#1B4332',
  forest600: '#245B43',
  emerald500: '#2D9A6B',
  emerald400: '#40B883',
  mint200: '#B7E4C7',
  mint100: '#D8F3DC',
  charcoal950: '#0D0F0E',
  charcoal900: '#151917',
  charcoal800: '#1E2421',
  charcoal700: '#2A322E',
  offWhite: '#FAF8F3',
  paper: '#FFFFFF',
  sand100: '#F1EEE6',
  sand200: '#E4E0D5',
  ink900: '#1A1F1C',
  ink600: '#5B645F',
  ink400: '#8D968F',
  red500: '#D64545',
  amber500: '#C98A1B',
  blue500: '#3B7DD8',
};

export const lightColors: ColorTokens = {
  background: palette.offWhite,
  surface: palette.paper,
  surfaceAlt: palette.sand100,
  border: palette.sand200,
  text: palette.ink900,
  textMuted: palette.ink600,
  textInverse: palette.offWhite,
  primary: palette.forest700,
  primaryPressed: palette.forest900,
  secondary: palette.emerald500,
  accent: palette.mint100,
  accentText: palette.forest700,
  userBubble: palette.forest700,
  userBubbleText: palette.offWhite,
  assistantBubble: palette.paper,
  codeBackground: palette.sand100,
  danger: palette.red500,
  warning: palette.amber500,
  success: palette.emerald500,
  info: palette.blue500,
  gradientStart: palette.mint100,
  gradientEnd: palette.offWhite,
  glow: 'rgba(45, 154, 107, 0.22)',
  elevated: palette.paper,
  orbListen: palette.emerald500,
  orbThink: palette.forest600,
  orbSpeak: palette.emerald400,
};

export const darkColors: ColorTokens = {
  background: palette.charcoal950,
  surface: palette.charcoal900,
  surfaceAlt: palette.charcoal800,
  border: palette.charcoal700,
  text: '#E9EEEA',
  textMuted: palette.ink400,
  textInverse: palette.charcoal950,
  primary: palette.emerald400,
  primaryPressed: palette.emerald500,
  secondary: palette.emerald500,
  accent: '#183A2B',
  accentText: palette.mint200,
  userBubble: palette.forest600,
  userBubbleText: '#F2F7F3',
  assistantBubble: palette.charcoal900,
  codeBackground: palette.charcoal800,
  danger: '#E86A6A',
  warning: '#E0A63A',
  success: palette.emerald400,
  info: '#6EA3EC',
  gradientStart: '#12261D',
  gradientEnd: palette.charcoal950,
  glow: 'rgba(64, 184, 131, 0.26)',
  elevated: palette.charcoal900,
  orbListen: palette.emerald400,
  orbThink: palette.forest600,
  orbSpeak: palette.mint200,
};

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 18, pill: 999 } as const;
export const typography = {
  caption: { fontSize: 12, lineHeight: 16 },
  body: { fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: '600' as const },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700' as const },
  headline: { fontSize: 24, lineHeight: 30, fontWeight: '700' as const },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: 'monospace' },
} as const;
/** Minimum accessible touch target (Android guideline: 48dp). */
export const MIN_TOUCH = 48;

export interface Theme {
  readonly scheme: 'light' | 'dark';
  readonly colors: ColorTokens;
  readonly spacing: typeof spacing;
  readonly radius: typeof radius;
  readonly typography: typeof typography;
}

export function buildTheme(scheme: 'light' | 'dark'): Theme {
  return {
    scheme,
    colors: scheme === 'dark' ? darkColors : lightColors,
    spacing,
    radius,
    typography,
  };
}

export function resolveScheme(
  mode: 'system' | 'light' | 'dark',
  system: 'light' | 'dark' | null | undefined,
): 'light' | 'dark' {
  if (mode === 'system') {
    return system === 'dark' ? 'dark' : 'light';
  }
  return mode;
}
