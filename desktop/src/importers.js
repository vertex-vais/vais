// Import aus anderen Bot-Programmen (nur lesen, nichts wird verändert).
// Hermes Agent: ~/.hermes mit SOUL.md (Persönlichkeit), memories/MEMORY.md + USER.md, skills/**/SKILL.md.
// Text: eingefügte Anweisungen und Erinnerungen (z. B. aus Grok oder ChatGPT „Über mich“).
const fs = require('node:fs');
const path = require('node:path');

const SECRETISH = /(api[_-]?key|token|secret|passwor|bearer|sk-[a-z0-9]{8,}|xai-[a-z0-9]{8,})/i;
function splitMemories(text) {
  return String(text || '').replace(/\r/g, '').split(/\n\s*§\s*\n|\n/)
    .map((x) => x.replace(/^[-*•]\s*/, '').replace(/^#+\s.*$/, '').replace(/^§$/, '').replace(/\s+/g, ' ').trim())
    .filter((x) => x.length > 2 && !SECRETISH.test(x)).map((x) => x.slice(0, 300)).slice(0, 100);
}
function frontmatter(md) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(String(md || '').replace(/\r/g, ''));
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const k = /^(\w+):\s*(.*)$/.exec(line); if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, ''); }
  return { meta, body: m ? String(md).replace(/\r/g, '').slice(m[0].length) : String(md || '') };
}
function findSkills(dir, out = [], depth = 0) {
  if (depth > 4 || out.length >= 50) return out;
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) findSkills(p, out, depth + 1);
    else if (e.name === 'SKILL.md') out.push(p);
  }
  return out;
}
const read = (p, max = 200_000) => { try { const st = fs.statSync(p); return st.size <= max ? fs.readFileSync(p, 'utf8') : ''; } catch { return ''; } };

function parseHermes(dir) {
  const soul = read(path.join(dir, 'SOUL.md'));
  const mem = read(path.join(dir, 'memories', 'MEMORY.md')) || read(path.join(dir, 'MEMORY.md'));
  const user = read(path.join(dir, 'memories', 'USER.md')) || read(path.join(dir, 'USER.md'));
  const skills = findSkills(path.join(dir, 'skills')).map((p) => {
    const { meta, body } = frontmatter(read(p, 100_000));
    return { title: (meta.name || path.basename(path.dirname(p))).slice(0, 80), steps: `${meta.description ? `${meta.description}\n\n` : ''}${body.trim()}`.slice(0, 4000) };
  }).filter((s) => s.title);
  const memories = [...splitMemories(mem), ...splitMemories(user)].slice(0, 100);
  if (!soul.trim() && !memories.length && !skills.length) return null;
  return { source: 'Hermes Agent', bots: [{ name: 'Hermes', description: 'Aus Hermes Agent übernommen', instructions: soul.trim().slice(0, 8000), memories, skills }] };
}

function parseText({ name, instructions, memories }) {
  const n = String(name || '').trim().slice(0, 60) || 'Importierter Bot';
  return { source: 'Text', bots: [{ name: n, description: 'Aus eingefügtem Text übernommen', instructions: String(instructions || '').trim().slice(0, 8000), memories: splitMemories(memories), skills: [] }] };
}

module.exports = { parseHermes, parseText, splitMemories, frontmatter };
