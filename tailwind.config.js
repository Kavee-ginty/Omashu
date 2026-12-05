/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Funnel Display"', 'system-ui', 'sans-serif'],
        sans: ['"Funnel Sans"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        omashu: {
          page: '#eeeee8',
          surface: '#ffffff',
          muted: '#dcdcd3',
          ink: '#0d0e10',
          'ink-muted': '#4b4c49',
          lime: '#d4ff3a',
          mint: '#1e6a49',
          alert: '#ff3e88',
          purple: '#7c3aed',
          teal: '#0d9488',
        },
      },
    },
  },
  plugins: [],
};
