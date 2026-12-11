// Applica subito il tema scelto a mano (prima del primo disegno, per non far "lampeggiare" la pagina).
try { const t = localStorage.getItem('bauswi_theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t; } catch (e) {}
