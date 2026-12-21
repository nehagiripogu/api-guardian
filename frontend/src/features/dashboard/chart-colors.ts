import type { Classification } from '@/api/compare';
import type { Theme } from '@/theme/theme-context';

/**
 * Classification colours for charts, chosen per theme and checked with the dataviz palette
 * validator (lightness band, chroma, colour-blind and normal-vision separation of adjacent pairs).
 * Light amber is below 3:1 against white, so every chart using it also has a legend and a table.
 * Documentation is a grey context colour.
 */
export const CLASSIFICATION_COLORS: Record<Theme, Record<Classification, string>> = {
  light: {
    BREAKING: '#dc2626',
    POTENTIALLY_BREAKING: '#e08a00',
    NON_BREAKING: '#059669',
    DOCUMENTATION: '#94a3b8',
  },
  dark: {
    BREAKING: '#dc2626',
    POTENTIALLY_BREAKING: '#d98a00',
    NON_BREAKING: '#10b981',
    DOCUMENTATION: '#64748b',
  },
};

/** Recessive chart chrome: grid, axes, tick text, chart surface (for 2px gaps between fills). */
export const CHART_CHROME: Record<
  Theme,
  { grid: string; axis: string; text: string; surface: string; line: string }
> = {
  light: { grid: '#e2e8f0', axis: '#cbd5e1', text: '#64748b', surface: '#ffffff', line: '#1f47f5' },
  dark: { grid: '#1e293b', axis: '#334155', text: '#94a3b8', surface: '#0f172a', line: '#598dff' },
};
