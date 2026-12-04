import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './web/**/*.{ts,tsx}', './features/**/*.{ts,tsx}'],
  theme: {
    extend: {},
  },
  plugins: [],
};

export default config;
