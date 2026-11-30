// Chat-Titel nach einer Antwort (eine kleine Anfrage; Vorschläge unter Antworten gibt es nicht mehr).
export function titlePrompt({ firstTurn, currentTitle, question, answer }) {
  const rule = firstTurn
    ? '"title": ein kurzer, treffender Titel für diesen Chat (2–5 Wörter, keine Anführungszeichen, kein Punkt).'
    : `"title": Der Chat heißt bisher „${String(currentTitle ?? '').slice(0, 80)}“. NUR wenn diese neue Frage ein klar anderes Thema hat, gib einen neuen kurzen Titel für das neue Thema (2–5 Wörter). Bei Nachfragen, Details oder demselben Thema: leer lassen.`;
  return [
    'Antworte NUR mit JSON, ohne Erklärung, im Format {"title": "..."}.',
    rule,
    'Schreibe in derselben Sprache wie die Frage des Nutzers. Wenn die Sprache unklar ist, schreibe auf Deutsch.',
    'Nenne niemals Modellnamen oder interne Systeme. Die KI heißt ApeX (genau so geschrieben).',
    '',
    `Frage des Nutzers: ${String(question ?? '').slice(0, 1500)}`,
    firstTurn && answer ? `Antwort (Auszug): ${String(answer).slice(0, 600)}` : '',
  ].join('\n');
}
