// Emoji-Reaktionen: das Modell darf [[react:❤️]] schreiben; wir machen daraus
// eine Reaktion auf die Nutzer-Nachricht und entfernen das Zeichen aus dem Text.
export const REACTIONS = ['👍', '❤️', '😂', '😮', '🎉', '🔥', '👀', '✅', '🙏', '💯', '🤔', '👏', '👋'];

const norm = (s) => String(s ?? '').replace(/\uFE0F/g, '');

export function allowedReaction(raw) {
  const n = norm(raw);
  return REACTIONS.find((r) => norm(r) === n) ?? null;
}

// Vollständige Markierung irgendwo im Text
export const REACT_TOKEN = /\[\[\s*react\s*:\s*([^\]\s]{1,8})\s*\]\]/gi;
// Nur am Anfang (ältere Tests / isEmptyAnswer)
export const REACT_TAG = /^\s*\[\[\s*react\s*:\s*([^\]\s]{1,8})\s*\]\]\s*/i;

export function hasReactToken(text) {
  return /\[\[\s*react\s*:/i.test(String(text ?? ''));
}

function stripCompleteTokens(text) {
  const found = [];
  const cleaned = String(text ?? '').replace(REACT_TOKEN, (_, emoji) => {
    const ok = allowedReaction(emoji);
    if (ok) found.push(ok);
    return '';
  });
  return { reactions: found, text: cleaned };
}

export function splitReaction(text) {
  const { reactions, text: cleaned } = stripCompleteTokens(text);
  return { reaction: reactions[0] ?? null, text: cleaned.replace(/^[ \t]+|[ \t]+$/g, '') };
}

// Suffix, das noch zu [[react:…]] werden könnte (während des Streamings)
export function isPartialReactToken(tail) {
  const str = String(tail ?? '');
  if (str === '[') return true;
  const m = str.match(/^\[\[(\s*)(.*)$/i);
  if (!m) return false;
  const rest = m[2];
  if (rest.includes(']')) return false;
  if (!rest || /^r(?:e(?:a(?:c(?:t)?)?)?)?$/i.test(rest)) return true;
  const em = rest.match(/^react(\s*)(.*)$/i);
  if (!em) return false;
  if (!em[2]) return true;
  if (em[2][0] !== ':') return false;
  const emoji = em[2].slice(1);
  return emoji.length <= 8 && !emoji.includes(']');
}

export function partialReactTail(text) {
  const str = String(text ?? '');
  const max = Math.min(str.length, 32);
  for (let i = max; i >= 1; i--) {
    if (isPartialReactToken(str.slice(-i))) return str.slice(-i);
  }
  return '';
}

export function consumeReactStream(buf) {
  const { reactions, text } = stripCompleteTokens(buf);
  const hold = partialReactTail(text);
  const flush = hold ? text.slice(0, text.length - hold.length) : text;
  return { flush, hold, reaction: reactions[0] ?? null, reactions };
}

export function fallbackReactText(emoji, de = true) {
  const map = {
    '❤️': ['Freut mich!', 'Glad to hear that!'],
    '👍': ['Alles klar.', 'Got it.'],
    '😂': ['Haha!', 'Haha!'],
    '👋': ['Bis dann!', 'See you!'],
    '🔥': ['Stark!', 'Nice!'],
    '🎉': ['Glückwunsch!', 'Congrats!'],
    '😮': ['Oh!', 'Oh!'],
    '👀': ['Ich schau mal.', 'I am looking.'],
    '✅': ['Erledigt.', 'Done.'],
    '🙏': ['Gern geschehen!', 'You are welcome!'],
    '💯': ['Stark!', 'Nice!'],
    '🤔': ['Ich überlege kurz.', 'Let me think.'],
    '👏': ['Glückwunsch!', 'Well done!'],
  };
  const pair = map[emoji] ?? ['Alles klar.', 'Got it.'];
  return de ? pair[0] : pair[1];
}
