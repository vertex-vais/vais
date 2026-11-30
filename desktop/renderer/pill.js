// Status-Pille oben in der Mitte: zeigt NUR ein Emoji (🤔 denkt, 🔍 sucht, 🖱️ steuert, ✅ fertig)
const pill = document.getElementById('pill');
const emoji = document.getElementById('emoji');
window.apex.onStatus(({ status, emoji: e }) => {
  emoji.textContent = e || '';
  pill.classList.toggle('control', status === 'controlling');
  pill.style.animation = 'none';
  void pill.offsetWidth;
  pill.style.animation = '';
});
