// Single source of truth for category names, colours and icons (browser + server).
const CATEGORIES = {
  Food: { color: '#ff9f45', icon: '🍛' },
  Travel: { color: '#38bdf8', icon: '🛺' },
  Rent: { color: '#a78bfa', icon: '🏠' },
  Bills: { color: '#facc15', icon: '🧾' },
  Shopping: { color: '#f472b6', icon: '🛍️' },
  Health: { color: '#4ade80', icon: '💊' },
  Education: { color: '#2dd4bf', icon: '📚' },
  Entertainment: { color: '#fb7185', icon: '🎬' },
  Other: { color: '#a8b3cf', icon: '📦' },
};
if (typeof module !== 'undefined') module.exports = CATEGORIES;
