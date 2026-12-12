/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#101828",
        canvas: "#f6f7f9",
        accent: "#0f766e",
      },
    },
  },
  plugins: [],
};
