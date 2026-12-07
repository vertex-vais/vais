// ApeX-Bot-Gesichter: eigene SVGs (Ball-Familie mit zwei schrägen Kapsel-Augen, ohne Mund). Augen blinzeln per CSS.
'use strict';
(function () {
  const S = 100;
  // 14 Formen der Ball-Familie (Pfad in 100×100)
  const SHAPES = [
    'M50 6a44 44 0 1 1 0 88a44 44 0 1 1 0-88z', // Ball
    'M50 8C82 8 92 18 92 50S82 92 50 92 8 82 8 50 18 8 50 8z', // Squircle
    'M24 10h52a14 14 0 0 1 14 14v52a14 14 0 0 1-14 14H24a14 14 0 0 1-14-14V24a14 14 0 0 1 14-14z', // Kissen
    'M50 8l36 21v42L50 92 14 71V29z', // Sechseck
    'M50 10c8 0 12 6 16 13l22 40c5 9-1 19-12 19H24c-11 0-17-10-12-19l22-40c4-7 8-13 16-13z', // Dreieck weich
    'M50 6l40 44-40 44L10 50z', // Raute
    'M30 30a22 22 0 0 1 40 0a20 20 0 0 1 4 40H26a20 20 0 0 1 4-40z', // Wolke
    'M50 8c26 0 40 14 40 40 0 30-18 44-40 44S10 80 10 52C10 24 24 8 50 8z', // Tropfen
    'M34 8h32l26 26v32L66 92H34L8 66V34z', // Achteck
    'M50 8l34 12v28c0 22-14 38-34 44C30 86 16 70 16 48V20z', // Schild
    'M18 22c0-8 6-14 14-14h36c8 0 14 6 14 14v6c6 4 10 12 10 22v20c0 12-10 22-22 22H30C18 92 8 82 8 70V50c0-10 4-18 10-22z', // Becher
    'M50 6c10 10 26 6 34 16s2 24 6 36-8 26-20 30-24 6-36-2S6 70 8 56 4 30 16 20 40-4 50 6z', // Klecks
    'M20 30a20 20 0 0 1 20-20h20a20 20 0 0 1 20 20v40a20 20 0 0 1-20 20H40a20 20 0 0 1-20-20z', // Kapsel hoch
    'M50 10l11 22 24 4-17 17 4 24-22-11-22 11 4-24-17-17 24-4z', // Stern weich
  ];
  const darken = (hex, f) => {
    const n = parseInt(String(hex).slice(1), 16);
    const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
    return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, '0')).join('')}`;
  };
  let uid = 0;
  function face(shape = 0, color = '#f2f2f2', { size = 40, blink = true, cls = '' } = {}) {
    const id = `fg${++uid}`;
    const d = SHAPES[Math.abs(Number(shape) || 0) % SHAPES.length];
    const light = color.toLowerCase() === '#f2f2f2' || color.toLowerCase() === '#ffffff';
    const eye = light ? '#0d0d0d' : '#141414';
    return `<svg class="face ${blink ? 'blink' : ''} ${cls}" width="${size}" height="${size}" viewBox="0 0 ${S} ${S}" aria-hidden="true">`
      + `<defs><radialGradient id="${id}" cx="35%" cy="28%" r="80%"><stop offset="0" stop-color="#ffffff" stop-opacity=".85"/><stop offset=".35" stop-color="${color}"/><stop offset="1" stop-color="${darken(color, 0.72)}"/></radialGradient></defs>`
      + `<path d="${d}" fill="url(#${id})"/>`
      + `<g class="eyes" fill="${eye}"><rect x="38" y="34" width="9" height="22" rx="4.5" transform="rotate(-18 42 45)"/><rect x="56" y="30" width="9" height="22" rx="4.5" transform="rotate(-18 60 41)"/></g>`
      + '</svg>';
  }
  window.Faces = { face, SHAPES, count: SHAPES.length };
})();
