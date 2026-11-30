// Werkzeuge, die ohne KI-Anfrage laufen: Einheiten, Währungen, Wetter, QR-Codes, Datum/Uhrzeit, Rechnen.
// ApeX erkennt passende Fragen selbst und antwortet sofort – kostet keine Credits und keine API-Anfrage.
// Dieselben Funktionen stehen dem Agenten als Werkzeuge zur Verfügung.
import QRCode from 'qrcode';
import { calculate } from './agent.js';

const TZ = 'Europe/Berlin';
const fmt = (n, lang = 'de', max = 4) => Number(n).toLocaleString(lang === 'en' ? 'en-US' : 'de-DE', { maximumFractionDigits: Math.abs(n) >= 100 ? 2 : max });
const num = (s) => {
  let v = String(s ?? '').trim().replace(/\s/g, '');
  // 1.234,5 → 1234.5 ; 1,5 → 1.5 ; 1.5 → 1.5
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(',', '.');
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// ── Einheiten ───────────────────────────────────────────────────────
// Faktor zur Basiseinheit der Gruppe (Länge: m, Masse: kg, Volumen: l, Fläche: m², Zeit: s, Tempo: m/s, Daten: Byte)
const UNITS = {
  length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254, nmi: 1852 },
  mass: { kg: 1, g: 0.001, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125, st: 6.35029318 },
  volume: { l: 1, ml: 0.001, cl: 0.01, dl: 0.1, m3: 1000, gal: 3.785411784, qt: 0.946352946, pt: 0.473176473, floz: 0.0295735295625, cup: 0.2365882365 },
  area: { m2: 1, km2: 1e6, cm2: 1e-4, ha: 1e4, a: 100, ft2: 0.09290304, acre: 4046.8564224, mi2: 2589988.110336 },
  time: { s: 1, ms: 0.001, min: 60, h: 3600, d: 86400, wk: 604800, yr: 31557600 },
  speed: { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, kn: 0.514444 },
  data: { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 },
  temp: { C: 1, F: 1, K: 1 },
};
const ALIASES = {
  m: ['m', 'meter', 'metern', 'metre', 'metres', 'meters'], km: ['km', 'kilometer', 'kilometern', 'kilometre', 'kilometres', 'kilometers'],
  cm: ['cm', 'zentimeter', 'centimeter', 'centimetre', 'centimeters'], mm: ['mm', 'millimeter', 'millimetre', 'millimeters'],
  mi: ['mi', 'meile', 'meilen', 'mile', 'miles'], yd: ['yd', 'yard', 'yards'], ft: ['ft', 'fuß', 'fuss', 'foot', 'feet'],
  in: ['in', 'zoll', 'inch', 'inches', '"'], nmi: ['sm', 'seemeile', 'seemeilen', 'nautical mile', 'nautical miles'],
  kg: ['kg', 'kilo', 'kilogramm', 'kilogram', 'kilograms', 'kilos'], g: ['g', 'gramm', 'gram', 'grams'], mg: ['mg', 'milligramm', 'milligram'],
  t: ['t', 'tonne', 'tonnen', 'ton', 'tons'], lb: ['lb', 'lbs', 'pfund', 'pound', 'pounds'], oz: ['oz', 'unze', 'unzen', 'ounce', 'ounces'], st: ['stone'],
  l: ['l', 'liter', 'litre', 'litres', 'liters'], ml: ['ml', 'milliliter', 'millilitre'], cl: ['cl', 'zentiliter'], dl: ['dl', 'deziliter'],
  m3: ['m3', 'm³', 'kubikmeter', 'cubic meter', 'cubic meters'], gal: ['gal', 'gallone', 'gallonen', 'gallon', 'gallons'], qt: ['quart', 'quarts'],
  pt: ['pint', 'pints'], floz: ['fl oz', 'floz', 'fluid ounce', 'fluid ounces'], cup: ['cup', 'cups', 'tasse', 'tassen'],
  m2: ['m2', 'm²', 'quadratmeter', 'qm', 'square meter', 'square meters'], km2: ['km2', 'km²', 'quadratkilometer', 'square kilometer', 'square kilometers'],
  cm2: ['cm2', 'cm²', 'quadratzentimeter'], ha: ['ha', 'hektar', 'hectare', 'hectares'], a: ['ar'], ft2: ['ft2', 'ft²', 'square feet', 'square foot', 'sq ft'],
  acre: ['acre', 'acres', 'morgen'], mi2: ['mi2', 'mi²', 'square mile', 'square miles', 'quadratmeile', 'quadratmeilen'],
  s: ['s', 'sek', 'sekunde', 'sekunden', 'sec', 'second', 'seconds'], ms: ['ms', 'millisekunde', 'millisekunden', 'millisecond', 'milliseconds'],
  min: ['min', 'minute', 'minuten', 'minutes', 'mins'], h: ['h', 'std', 'stunde', 'stunden', 'hour', 'hours'], d: ['tag', 'tage', 'tagen', 'day', 'days'],
  wk: ['woche', 'wochen', 'week', 'weeks'], yr: ['jahr', 'jahre', 'jahren', 'year', 'years'],
  'm/s': ['m/s', 'meter pro sekunde', 'meters per second'], 'km/h': ['km/h', 'kmh', 'stundenkilometer', 'kilometer pro stunde', 'kph'],
  mph: ['mph', 'meilen pro stunde', 'miles per hour'], kn: ['kn', 'knoten', 'knot', 'knots'],
  B: ['b', 'byte', 'bytes'], KB: ['kb', 'kilobyte', 'kilobytes'], MB: ['mb', 'megabyte', 'megabytes'], GB: ['gb', 'gigabyte', 'gigabytes'], TB: ['tb', 'terabyte', 'terabytes'],
  KiB: ['kib', 'kibibyte'], MiB: ['mib', 'mebibyte'], GiB: ['gib', 'gibibyte'], TiB: ['tib', 'tebibyte'],
  C: ['°c', 'c', 'grad celsius', 'celsius', 'grad', '℃'], F: ['°f', 'f', 'fahrenheit', 'grad fahrenheit', '℉'], K: ['k', 'kelvin'],
};
const UNIT_LOOKUP = new Map(Object.entries(ALIASES).flatMap(([u, list]) => list.map((a) => [a.toLowerCase(), u])));
const GROUP_OF = new Map(Object.entries(UNITS).flatMap(([g, map]) => Object.keys(map).map((u) => [u, g])));
const UNIT_LABEL = { m2: 'm²', km2: 'km²', cm2: 'cm²', ft2: 'ft²', mi2: 'mi²', m3: 'm³', C: '°C', F: '°F', K: 'K', floz: 'fl oz', wk: 'Wochen', yr: 'Jahre', d: 'Tage', nmi: 'sm' };
const unitLabel = (u, lang) => (lang === 'en' ? { wk: 'weeks', yr: 'years', d: 'days', nmi: 'nmi' }[u] : null) ?? UNIT_LABEL[u] ?? u;

export function findUnit(word) {
  const w = String(word ?? '').trim().toLowerCase().replace(/\.$/, '');
  return UNIT_LOOKUP.get(w) ?? null;
}

export function convertUnits(value, from, to) {
  const f = findUnit(from) ?? (GROUP_OF.has(from) ? from : null);
  const t = findUnit(to) ?? (GROUP_OF.has(to) ? to : null);
  const v = typeof value === 'number' ? value : num(value);
  if (!f || !t || v === null) throw new Error('Unbekannte Einheit oder Zahl.');
  const g = GROUP_OF.get(f);
  if (g !== GROUP_OF.get(t)) throw new Error('Diese Einheiten passen nicht zusammen.');
  let result;
  if (g === 'temp') {
    const c = f === 'C' ? v : f === 'F' ? (v - 32) * 5 / 9 : v - 273.15;
    result = t === 'C' ? c : t === 'F' ? c * 9 / 5 + 32 : c + 273.15;
  } else result = (v * UNITS[g][f]) / UNITS[g][t];
  return { value: v, from: f, to: t, result: Number(result.toPrecision(12)) };
}

// ── Währungen (Referenzkurse der EZB, kostenlos, ohne Schlüssel) ─────
const CURRENCY = {
  EUR: ['eur', 'euro', 'euros', '€'], USD: ['usd', 'dollar', 'us-dollar', 'us dollar', 'dollars', '$'], GBP: ['gbp', 'pfund sterling', 'britische pfund', 'britisches pfund', 'pound sterling', 'pounds sterling', '£'],
  CHF: ['chf', 'franken', 'schweizer franken', 'swiss franc', 'swiss francs'], JPY: ['jpy', 'yen', '¥'], CNY: ['cny', 'yuan', 'renminbi'],
  TRY: ['try', 'lira', 'türkische lira', 'turkish lira'], PLN: ['pln', 'zloty', 'złoty'], CZK: ['czk', 'tschechische kronen', 'czech koruna'],
  SEK: ['sek', 'schwedische kronen', 'swedish krona'], NOK: ['nok', 'norwegische kronen', 'norwegian krone'], DKK: ['dkk', 'dänische kronen', 'danish krone'],
  CAD: ['cad', 'kanadische dollar', 'canadian dollar', 'canadian dollars'], AUD: ['aud', 'australische dollar', 'australian dollar', 'australian dollars'],
  INR: ['inr', 'rupie', 'rupien', 'rupee', 'rupees'], BRL: ['brl', 'real', 'reais'], MXN: ['mxn', 'mexikanische peso', 'mexican peso'],
  HUF: ['huf', 'forint'], KRW: ['krw', 'won'], ZAR: ['zar', 'rand'], RON: ['ron', 'lei', 'leu'], ISK: ['isk'], HKD: ['hkd'], SGD: ['sgd'], NZD: ['nzd'], THB: ['thb', 'baht'],
};
const CUR_LOOKUP = new Map(Object.entries(CURRENCY).flatMap(([c, list]) => list.map((a) => [a, c])));
export const findCurrency = (word) => CUR_LOOKUP.get(String(word ?? '').trim().toLowerCase()) ?? null;
let rates = { at: 0, base: 'EUR', date: null, map: null };
async function eurRates(fetchImpl = fetch) {
  if (rates.map && Date.now() - rates.at < 3600_000) return rates;
  const res = await fetchImpl('https://api.frankfurter.dev/v1/latest?base=EUR', { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('Kurse gerade nicht erreichbar.');
  const data = await res.json();
  if (!data?.rates) throw new Error('Kurse gerade nicht erreichbar.');
  rates = { at: Date.now(), base: 'EUR', date: data.date ?? null, map: { ...data.rates, EUR: 1 } };
  return rates;
}
export const resetRates = () => { rates = { at: 0, base: 'EUR', date: null, map: null }; };
export async function convertCurrency(amount, from, to, { fetchImpl } = {}) {
  const f = findCurrency(from) ?? String(from ?? '').toUpperCase();
  const t = findCurrency(to) ?? String(to ?? '').toUpperCase();
  const v = typeof amount === 'number' ? amount : num(amount);
  if (v === null) throw new Error('Unbekannter Betrag.');
  const r = await eurRates(fetchImpl);
  if (!r.map[f] || !r.map[t]) throw new Error('Diese Währung kenne ich nicht.');
  return { amount: v, from: f, to: t, result: Math.round((v / r.map[f]) * r.map[t] * 100) / 100, rate: r.map[t] / r.map[f], date: r.date };
}

// ── Wetter (kostenlos, ohne Schlüssel) ──────────────────────────────
const WMO = {
  0: ['☀️', 'klar', 'clear'], 1: ['🌤️', 'überwiegend klar', 'mostly clear'], 2: ['⛅', 'teils bewölkt', 'partly cloudy'], 3: ['☁️', 'bedeckt', 'overcast'],
  45: ['🌫️', 'Nebel', 'fog'], 48: ['🌫️', 'Reifnebel', 'freezing fog'], 51: ['🌦️', 'leichter Nieselregen', 'light drizzle'], 53: ['🌦️', 'Nieselregen', 'drizzle'],
  55: ['🌧️', 'starker Nieselregen', 'heavy drizzle'], 56: ['🌧️', 'gefrierender Niesel', 'freezing drizzle'], 57: ['🌧️', 'gefrierender Niesel', 'freezing drizzle'],
  61: ['🌦️', 'leichter Regen', 'light rain'], 63: ['🌧️', 'Regen', 'rain'], 65: ['🌧️', 'starker Regen', 'heavy rain'], 66: ['🌧️', 'gefrierender Regen', 'freezing rain'],
  67: ['🌧️', 'gefrierender Regen', 'freezing rain'], 71: ['🌨️', 'leichter Schnee', 'light snow'], 73: ['🌨️', 'Schnee', 'snow'], 75: ['❄️', 'starker Schnee', 'heavy snow'],
  77: ['🌨️', 'Schneegriesel', 'snow grains'], 80: ['🌦️', 'Regenschauer', 'rain showers'], 81: ['🌧️', 'Regenschauer', 'rain showers'], 82: ['⛈️', 'heftige Schauer', 'violent showers'],
  85: ['🌨️', 'Schneeschauer', 'snow showers'], 86: ['🌨️', 'Schneeschauer', 'snow showers'], 95: ['⛈️', 'Gewitter', 'thunderstorm'], 96: ['⛈️', 'Gewitter mit Hagel', 'thunderstorm with hail'], 99: ['⛈️', 'Gewitter mit Hagel', 'thunderstorm with hail'],
};
const wmo = (code, lang) => { const w = WMO[code] ?? ['🌡️', 'wechselhaft', 'changeable']; return { icon: w[0], text: lang === 'en' ? w[2] : w[1] }; };
export async function weather(place, { day = 0, lang = 'de', fetchImpl = fetch } = {}) {
  const name = String(place ?? '').trim().slice(0, 80);
  if (!name) throw new Error('Kein Ort angegeben.');
  const geo = await (await fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=${lang === 'en' ? 'en' : 'de'}&format=json`, { signal: AbortSignal.timeout(6000) })).json();
  const loc = geo?.results?.[0];
  if (!loc) throw new Error(`Ort „${name}“ nicht gefunden.`);
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7`;
  const data = await (await fetchImpl(url, { signal: AbortSignal.timeout(6000) })).json();
  if (!data?.daily) throw new Error('Wetterdienst gerade nicht erreichbar.');
  const d = Math.max(0, Math.min(6, Number(day) || 0));
  const daily = (i) => ({
    date: data.daily.time?.[i], code: data.daily.weather_code?.[i], max: data.daily.temperature_2m_max?.[i], min: data.daily.temperature_2m_min?.[i], rain: data.daily.precipitation_probability_max?.[i],
  });
  return {
    place: [loc.name, loc.admin1 && !loc.admin1.includes(loc.name) ? loc.admin1 : null, loc.country].filter(Boolean).join(', '),
    current: data.current ? { temp: data.current.temperature_2m, feels: data.current.apparent_temperature, code: data.current.weather_code, wind: data.current.wind_speed_10m, humidity: data.current.relative_humidity_2m } : null,
    day: d,
    forecast: daily(d),
    week: (data.daily.time ?? []).map((_, i) => daily(i)),
  };
}
const r0 = (n) => Math.round(Number(n));
export function weatherText(w, lang = 'de') {
  const en = lang === 'en';
  const f = w.forecast;
  const fw = wmo(f.code, lang);
  const dayName = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(en ? 'en-US' : 'de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  const lines = [];
  if (w.day === 0 && w.current) {
    const c = wmo(w.current.code, lang);
    lines.push(en
      ? `${c.icon} **${w.place}** right now: **${r0(w.current.temp)} °C**, ${c.text} (feels like ${r0(w.current.feels)} °C, wind ${r0(w.current.wind)} km/h).`
      : `${c.icon} **${w.place}** gerade: **${r0(w.current.temp)} °C**, ${c.text} (gefühlt ${r0(w.current.feels)} °C, Wind ${r0(w.current.wind)} km/h).`);
    lines.push(en ? `Today: ${r0(f.min)} to ${r0(f.max)} °C, rain chance ${f.rain ?? 0} %.` : `Heute: ${r0(f.min)} bis ${r0(f.max)} °C, Regenrisiko ${f.rain ?? 0} %.`);
  } else {
    lines.push(en
      ? `${fw.icon} **${w.place}**, ${dayName(f.date)}: ${fw.text}, **${r0(f.min)} to ${r0(f.max)} °C**, rain chance ${f.rain ?? 0} %.`
      : `${fw.icon} **${w.place}**, ${dayName(f.date)}: ${fw.text}, **${r0(f.min)} bis ${r0(f.max)} °C**, Regenrisiko ${f.rain ?? 0} %.`);
  }
  const next = w.week.slice(w.day + 1, w.day + 4).map((x) => `${wmo(x.code, lang).icon} ${new Date(`${x.date}T12:00:00`).toLocaleDateString(en ? 'en-US' : 'de-DE', { weekday: 'short' })} ${r0(x.min)}–${r0(x.max)} °C`);
  if (next.length) lines.push(`\n${en ? 'Next days' : 'Nächste Tage'}: ${next.join(' · ')}`);
  return lines.join('\n');
}

// ── QR-Code ─────────────────────────────────────────────────────────
export async function qrDataUrl(text) {
  const s = String(text ?? '').trim();
  if (!s) throw new Error('Kein Inhalt für den QR-Code.');
  if (s.length > 1200) throw new Error('Der Inhalt ist zu lang für einen QR-Code.');
  return QRCode.toDataURL(s, { errorCorrectionLevel: 'M', margin: 2, width: 512, color: { dark: '#000000', light: '#ffffff' } });
}

// ── Datum und Uhrzeit ───────────────────────────────────────────────
const berlinParts = (date = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
};
const dayNumber = ({ y, m, d }) => Math.round(Date.UTC(y, m - 1, d) / 86400000);
const HOLIDAYS = {
  weihnachten: [12, 24], heiligabend: [12, 24], christmas: [12, 25], 'christmas eve': [12, 24], silvester: [12, 31], 'new year': [1, 1], neujahr: [1, 1],
  halloween: [10, 31], valentinstag: [2, 14], "valentine's day": [2, 14], valentinsday: [2, 14], nikolaus: [12, 6], 'tag der deutschen einheit': [10, 3],
};
function easter(y) { // Gauß
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}
export function daysUntil(target, now = new Date()) {
  const today = berlinParts(now);
  let md = null;
  const key = String(target ?? '').trim().toLowerCase().replace(/^(zu |bis )/, '');
  if (HOLIDAYS[key]) md = HOLIDAYS[key];
  else if (/^ostern|easter$/.test(key)) md = 'easter';
  else {
    const m = key.match(/^(\d{1,2})\.\s?(\d{1,2})\.?(\d{2,4})?$/);
    if (m) md = [Number(m[2]), Number(m[1]), m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null];
  }
  if (!md) return null;
  const pick = (y) => (md === 'easter' ? { y, m: easter(y)[0], d: easter(y)[1] } : { y: md[2] ?? y, m: md[0], d: md[1] });
  if (md !== 'easter' && (md[0] < 1 || md[0] > 12 || md[1] < 1 || md[1] > 31)) return null;
  let t = pick(today.y);
  if (dayNumber(t) < dayNumber(today) && !(md !== 'easter' && md[2])) t = pick(today.y + 1);
  return { days: dayNumber(t) - dayNumber(today), date: t };
}

// ── Erkennung: Fragen, die ApeX ohne KI beantworten kann ────────────
const UNIT_WORD = '[a-zA-Zäöüß°²³℃℉"/][a-zA-Zäöüß°²³℃℉"/ .]{0,24}?';
const UNIT_RE = new RegExp(`^(?:wie ?viele?|was|how many|how much|what)?\\s*(?:sind|ist|are|is)?\\s*([-+]?\\d[\\d.,]*)\\s*(${UNIT_WORD})\\s+(?:in|zu|nach|to|into|=|als)\\s+(${UNIT_WORD})\\s*(?:um(?:rechnen|gerechnet)?|sind|convert(?:ed)?)?\\s*[?.!]*$`, 'i');
const CALC_PREFIX = /^(?:was|wie ?viel)\s+(?:ist|sind|ergibt|gibt)\s+|^(?:rechne|berechne|calculate|compute)\s*:?\s+|^(?:what(?:'s| is)|how much is)\s+/i;
const CALC_BODY = /^[\d\s.,+\-*/×÷^%()=]+$|^[\d\s.,+\-*/×÷^%()]*(?:sqrt|wurzel)\s*\(?[\d\s.,+\-*/^%()]+\)?[\d\s.,+\-*/×÷^%()]*$/i;
const PERCENT_RE = /^(?:was sind |wie ?viel sind |what is |what's )?(\d[\d.,]*)\s*(?:%|prozent|percent)\s+(?:von|vom|of)\s+(\d[\d.,]*)\s*(?:€|euro|eur|\$)?\s*[?.!=]*$/i;
const TIME_Q = /^(?:wie spät ist es|wie viel uhr ist es|wieviel uhr ist es|uhrzeit|what time is it|what's the time|what is the time)(?:\s+(?:gerade|jetzt|now|bei dir|in deutschland|in germany))?\s*[?.!]*$/i;
const DATE_Q = /^(?:welcher tag ist heute|welches datum (?:ist|haben wir) heute|was für ein tag ist heute|welchen tag haben wir(?: heute)?|der wievielte ist heute|datum heute|heutiges datum|what day is (?:it )?today|what(?:'s| is) (?:the date|today's date)(?: today)?|what is today)\s*[?.!]*$/i;
const UNTIL_Q = /^(?:wie ?viele tage (?:noch )?(?:sind es )?bis(?: zu)?|wann ist|how many days (?:are )?(?:left )?(?:until|till|to))\s+(.+?)\s*(?:noch)?\s*[?.!]*$/i;
const WEATHER_Q = /^(?:wie (?:ist|wird) (?:das|der) )?(?:wetter|weather)(?:bericht|vorhersage)?\s+(?:(heute|morgen|übermorgen|today|tomorrow)\s+)?(?:in|für|fuer|for|bei)?\s*([\p{L}][\p{L} .'-]{1,60}?)\s*(heute|morgen|übermorgen|today|tomorrow)?\s*[?.!]*$/iu;
const WEATHER_Q2 = /^(?:wie (?:ist|wird) (?:das|der) )?(?:wetter|weather)\s+(?:in|für|fuer|for|bei)\s+([\p{L}][\p{L} .'-]{1,60}?)\s+(heute|morgen|übermorgen|today|tomorrow)\s*[?.!]*$/iu;
const QR_Q = /^(?:(?:bitte\s+)?(?:mach|mache|erstell|erstelle|generier|generiere|create|make|generate)\s+(?:mir\s+)?(?:bitte\s+)?(?:einen?\s+|a\s+)?)?qr[- ]?code\s*(?:für|fuer|for|zu|von|mit|aus|:)\s*(.+)$/is;
const CUR_WORD = '([a-zA-Zäöüß€$£¥ -]{1,24}?)';
const CUR_RE = new RegExp(`^(?:wie ?viel(?:e)?\\s+(?:sind|ist)\\s+|how much (?:is|are)\\s+|was sind\\s+)?(?:([€$£¥])\\s*)?(\\d[\\d.,]*)\\s*${CUR_WORD}\\s+(?:in|zu|nach|to|into|=|als)\\s+${CUR_WORD}\\s*[?.!]*$`, 'i');
const UNIT_RE2 = new RegExp(`^(?:wie ?viele?|how many)\\s+(${UNIT_WORD})\\s+(?:sind|ist|are|is|hat|haben|in)\\s+([-+]?\\d[\\d.,]*)\\s*(${UNIT_WORD})\\s*[?.!]*$`, 'i');
const PLACE_OK = (p) => p.split(/\s+/).length <= 4 && !/\b(und|and|oder|or|was|wie|soll|ich|du|mit|anziehen|wear|machen|aus|ob)\b/i.test(p);
const DAY_OFFSET = { heute: 0, today: 0, morgen: 1, tomorrow: 1, übermorgen: 2 };

export function detectInstant(text) {
  const s = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (!s || s.length > 300) return null;
  let m;
  if ((m = s.match(QR_Q)) && m[1].trim()) return { tool: 'qr', content: m[1].trim().replace(/^["„“']|["“”']$/g, '') };
  if (TIME_Q.test(s)) return { tool: 'time' };
  if (DATE_Q.test(s)) return { tool: 'date' };
  if ((m = s.match(UNTIL_Q)) && daysUntil(m[1])) return { tool: 'until', target: m[1] };
  if ((m = s.match(WEATHER_Q2)) && PLACE_OK(m[1].trim())) return { tool: 'weather', place: m[1].trim(), day: DAY_OFFSET[m[2].toLowerCase()] ?? 0 };
  if ((m = s.match(WEATHER_Q)) && m[2] && PLACE_OK(m[2].trim()) && !/^(heute|morgen|übermorgen|today|tomorrow|aktuell|gerade|jetzt)$/i.test(m[2].trim())) {
    return { tool: 'weather', place: m[2].trim(), day: DAY_OFFSET[(m[1] || m[3] || '').toLowerCase()] ?? 0 };
  }
  if ((m = s.match(PERCENT_RE))) return { tool: 'percent', p: num(m[1]), of: num(m[2]) };
  if ((m = s.match(CUR_RE))) {
    const from = findCurrency(m[1] || m[3]);
    const to = findCurrency(m[4]);
    if (from && to && from !== to && num(m[2]) !== null) return { tool: 'currency', amount: num(m[2]), from, to };
  }
  if ((m = s.match(UNIT_RE))) {
    const from = findUnit(m[2]);
    const to = findUnit(m[3]);
    if (from && to && from !== to && GROUP_OF.get(from) === GROUP_OF.get(to)) return { tool: 'units', value: num(m[1]), from, to };
  }
  if ((m = s.match(UNIT_RE2))) {
    const to = findUnit(m[1]);
    const from = findUnit(m[3]);
    if (from && to && from !== to && GROUP_OF.get(from) === GROUP_OF.get(to)) return { tool: 'units', value: num(m[2]), from, to };
  }
  const body = s.replace(CALC_PREFIX, '').replace(/[?!]+$/, '').replace(/=\s*$/, '').replace(/wurzel/gi, 'sqrt').trim();
  if (CALC_BODY.test(body) && /\d\s*[-+*/×÷^%]\s*[\d(s]|sqrt/i.test(body) && !/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(body) && !/^\+?\d[\d\s-]{6,}$/.test(body)) {
    try { const v = calculate(body.replace(/(\d)\.(\d{3})(?!\d)/g, (x, a, b) => (/,/.test(body) ? `${a}${b}` : x))); return { tool: 'calc', expr: body, value: v }; } catch { return null; }
  }
  return null;
}

// Antwort ohne KI. Gibt null zurück, wenn es nicht klappt (dann antwortet ApeX normal).
export async function instantAnswer(text, lang = 'de', { fetchImpl = fetch, now = new Date() } = {}) {
  const hit = detectInstant(text);
  if (!hit) return null;
  const en = lang === 'en';
  try {
    switch (hit.tool) {
      case 'calc':
        return { tool: 'calc', answer: `${hit.expr.replace(/\*/g, '×').replace(/\//g, '÷')} = **${fmt(hit.value, lang, 10)}**` };
      case 'percent': {
        const v = (hit.p / 100) * hit.of;
        return { tool: 'calc', answer: en ? `${fmt(hit.p, lang)} % of ${fmt(hit.of, lang)} is **${fmt(v, lang)}**.` : `${fmt(hit.p, lang)} % von ${fmt(hit.of, lang)} sind **${fmt(v, lang)}**.` };
      }
      case 'units': {
        const r = convertUnits(hit.value, hit.from, hit.to);
        return { tool: 'units', answer: `${fmt(r.value, lang)} ${unitLabel(r.from, lang)} = **${fmt(r.result, lang)} ${unitLabel(r.to, lang)}**` };
      }
      case 'currency': {
        const r = await convertCurrency(hit.amount, hit.from, hit.to, { fetchImpl });
        const day = r.date ? new Date(`${r.date}T12:00:00`).toLocaleDateString(en ? 'en-US' : 'de-DE') : '';
        return {
          tool: 'currency',
          answer: `${fmt(r.amount, lang, 2)} ${r.from} = **${fmt(r.result, lang, 2)} ${r.to}**\n\n${en ? `Rate: 1 ${r.from} = ${fmt(r.rate, lang, 4)} ${r.to} (ECB reference rate${day ? ` from ${day}` : ''}).` : `Kurs: 1 ${r.from} = ${fmt(r.rate, lang, 4)} ${r.to} (EZB-Referenzkurs${day ? ` vom ${day}` : ''}).`}`,
          sources: [{ url: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html', title: en ? 'ECB reference rates' : 'EZB-Referenzkurse' }],
        };
      }
      case 'weather': {
        const w = await weather(hit.place, { day: hit.day, lang, fetchImpl });
        return { tool: 'weather', answer: weatherText(w, lang), sources: [{ url: 'https://open-meteo.com/', title: 'Open-Meteo' }] };
      }
      case 'qr': {
        const url = await qrDataUrl(hit.content);
        const short = hit.content.length > 80 ? `${hit.content.slice(0, 77)}…` : hit.content;
        return { tool: 'qr', image: url, answer: en ? `Here is your QR code for: ${short}` : `Hier ist dein QR-Code für: ${short}` };
      }
      case 'time': {
        const time = now.toLocaleTimeString(en ? 'en-GB' : 'de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
        return { tool: 'time', answer: en ? `It's **${time}** (German time).` : `Es ist **${time} Uhr** (deutsche Zeit).` };
      }
      case 'date': {
        const day = now.toLocaleDateString(en ? 'en-US' : 'de-DE', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        return { tool: 'time', answer: en ? `Today is **${day}**.` : `Heute ist **${day}**.` };
      }
      case 'until': {
        const r = daysUntil(hit.target, now);
        if (!r) return null;
        const when = new Date(Date.UTC(r.date.y, r.date.m - 1, r.date.d, 12)).toLocaleDateString(en ? 'en-US' : 'de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
        if (r.days === 0) return { tool: 'time', answer: en ? `That's **today** (${when})! 🎉` : `Das ist **heute** (${when})! 🎉` };
        return { tool: 'time', answer: en ? `**${r.days} ${r.days === 1 ? 'day' : 'days'}** until ${when}.` : `Noch **${r.days} ${r.days === 1 ? 'Tag' : 'Tage'}** bis ${when}.` };
      }
      default: return null;
    }
  } catch {
    return null; // Dienst nicht erreichbar oder Ort unbekannt → ApeX antwortet normal
  }
}
