// Bildschirm-Vorschau: verkleinerte JPEGs über den WS, nur wenn der Nutzer sie auf dem PC einschaltet.
let timer = null;

async function grabJpeg({ smoke = false, quality = 45, maxWidth = 720 } = {}) {
  if (smoke) {
    // 1×1 JPEG, nur damit der Weg in CI feststeht
    return Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//Z', 'base64');
  }
  const { desktopCapturer, screen } = require('electron');
  const { width, height } = screen.getPrimaryDisplay().size;
  const scale = Math.min(1, maxWidth / Math.max(width, 1));
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) },
  });
  const img = sources[0]?.thumbnail;
  if (!img || img.isEmpty()) throw new Error('Kein Bildschirmfoto möglich. Erlaube ApeX die Bildschirmaufnahme in den Systemeinstellungen.');
  return img.toJPEG(quality);
}

function startPreview(sendFrame, opts = {}) {
  stopPreview();
  const tick = async () => {
    try {
      const buf = await grabJpeg(opts);
      if (!buf?.length) return;
      sendFrame({ type: 'preview.frame', mime: 'image/jpeg', base64: buf.toString('base64'), width: opts.maxWidth || 720, height: 0 });
    } catch { /* nächster Tick */ }
  };
  tick();
  timer = setInterval(tick, opts.everyMs || 1500);
}

function stopPreview() {
  clearInterval(timer);
  timer = null;
}

module.exports = { grabJpeg, startPreview, stopPreview };
