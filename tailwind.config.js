/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        omashu: {
          green: '#0F5132',
          teal: '#0D9488',
          purple: '#7C3AED',
          amber: '#D97706',
          red: '#B91C1C',
        },
      },
    },
  },
  plugins: [],
};
