const pill = document.getElementById('pill');
const emoji = document.getElementById('emoji');
const task = document.getElementById('task');
const spin = document.getElementById('spin');
window.apex.onStatus(({ status, emoji: e, task: text }) => {
  emoji.textContent = e || '';
  task.textContent = text || '';
  const busy = status === 'thinking' || status === 'searching' || status === 'controlling';
  spin.hidden = !busy;
  pill.classList.toggle('control', status === 'controlling');
  pill.style.animation = 'none';
  void pill.offsetWidth;
  pill.style.animation = '';
});
