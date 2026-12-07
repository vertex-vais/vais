'use strict';
// WebRTC-Seite des PCs: Bildschirm als Video, Eingaben über den Datenkanal „input“ (der Hauptprozess prüft sie).
let pc = null;
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

async function setup() {
  if (pc) return pc;
  const id = await window.apexRtc.source();
  if (!id) throw new Error('no source');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 24 } },
  });
  pc = new RTCPeerConnection({ iceServers: ICE });
  for (const t of stream.getTracks()) { t.contentHint = 'detail'; pc.addTrack(t, stream); }
  pc.onicecandidate = (e) => { if (e.candidate) window.apexRtc.signal({ type: 'ice', candidate: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => window.apexRtc.mode(pc.connectionState === 'connected' ? 'rtc' : 'relay');
  pc.ondatachannel = (e) => {
    const dc = e.channel;
    if (dc.label !== 'input') return;
    dc.onmessage = (m) => {
      try { const j = JSON.parse(String(m.data)); if (Array.isArray(j.events)) window.apexRtc.input(j.events.slice(0, 60)); } catch { /* ungültig */ }
    };
  };
  return pc;
}

window.apexRtc.onSignal(async (d) => {
  try {
    if (d?.type === 'offer' && typeof d.sdp === 'string') {
      const p = await setup();
      await p.setRemoteDescription({ type: 'offer', sdp: d.sdp });
      const ans = await p.createAnswer();
      await p.setLocalDescription(ans);
      window.apexRtc.signal({ type: 'answer', sdp: ans.sdp });
    } else if (d?.type === 'ice' && d.candidate && pc) {
      await pc.addIceCandidate(d.candidate).catch(() => {});
    }
  } catch {
    window.apexRtc.mode('relay');
  }
});
