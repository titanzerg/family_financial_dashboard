/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Noto Sans Thai"', 'system-ui', 'sans-serif'] },
      colors: {
        // Group colours (A-D from spec, E-G from static/style.css).
        gA: '#e8913a',
        gB: '#3d8bd4',
        gC: '#5aa046',
        gD: '#9b59b6',
        gE: '#a5503b',
        gF: '#4f7a3a',
        gG: '#5a5f6e',
      },
    },
  },
  plugins: [],
};
