import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './web/**/*.{ts,tsx}', './features/**/*.{ts,tsx}'],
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
          yellow: '#FFD60A',
        },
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
