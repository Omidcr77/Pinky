export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "Tahoma", "Arial"]
      },
      boxShadow: {
        card: "0 14px 30px rgba(15, 23, 42, 0.18)"
      }
    }
  },
  plugins: []
};
