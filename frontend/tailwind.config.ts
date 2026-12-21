import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        brand: {
          50: '#eef4ff', 100: '#d9e6ff', 200: '#bcd3ff', 300: '#8eb6ff', 400: '#598dff',
          500: '#3366ff', 600: '#1f47f5', 700: '#1834e1', 800: '#1a2db6', 900: '#1b2c8f',
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
