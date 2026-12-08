import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './web/**/*.{ts,tsx}', './features/**/*.{ts,tsx}', './src/components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#7A0B2E',
          dark: '#5E0823',
          deep: '#450619',
          tint: '#FDEEF2',
          soft: '#F9DDE6',
          line: '#F1D3DD',
        },
        flux: {
          maroon: '#78002E',
          maroonDark: '#560020',
          yellow: '#FACC15',
          blush: '#FFF1F2',
        },
      },
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'Inter', 'sans-serif'],
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(122,11,46,.06), 0 8px 24px -12px rgba(122,11,46,.18)',
        lift: '0 30px 60px -20px rgba(122,11,46,.55)',
      },
    },
  },
  plugins: [],
};

export default config;
