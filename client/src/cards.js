export const suitSymbol = {
  spades: "\u2660",
  hearts: "\u2665",
  diamonds: "\u2666",
  clubs: "\u2663"
};

export const suitColor = {
  spades: "text-slate-900",
  clubs: "text-slate-900",
  hearts: "text-rose-600",
  diamonds: "text-rose-600"
};

export function teamClass(teamName) {
  return teamName === "Team A" ? "border-rose-300 bg-rose-50" : "border-sky-300 bg-sky-50";
}
