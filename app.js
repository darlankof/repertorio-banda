/* Repertório — letras e cifras com rolagem automática.
   Dados: localStorage (funciona offline) + sincronização opcional com GitHub. */
'use strict';

// ============================================================
// Armazenamento local
// ============================================================
const LS = {
  data: 'rep.data',       // músicas e setlists
  prefs: 'rep.prefs',     // ajustes feitos neste aparelho (velocidade, tom, fonte)
  cfg: 'rep.cfg',         // configuração do GitHub (token só neste aparelho)
  dirty: 'rep.dirty',     // há alterações locais ainda não enviadas
  base: 'rep.base',       // carimbo de data da versão remota em que a local se baseia
  palcoSl: 'rep.palcoSl', // setlist escolhido no modo Palco
  bandasAbertas: 'rep.bandasAbertas', // pastas de banda abertas na lista "por banda"
};
const DEFAULTS = { speed: 30, font: 26, transpose: 0 };

const lsGet = (k, def) => {
  try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); }
  catch { return def; }
};
const lsSet = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let data = lsGet(LS.data, null);
let prefs = lsGet(LS.prefs, { songs: {} });
let cfg = lsGet(LS.cfg, { owner: '', repo: '', token: '' });

const emptyData = () => ({ updated: new Date(0).toISOString(), songs: [], setlists: [] });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function isValidData(d) {
  return d && Array.isArray(d.songs) && Array.isArray(d.setlists || []);
}
function normalize(d) {
  d.setlists = d.setlists || [];
  d.updated = d.updated || new Date().toISOString();
  return d;
}
function saveData(markDirty = true) {
  if (markDirty) {
    data.updated = new Date().toISOString();
    lsSet(LS.dirty, true);
  }
  lsSet(LS.data, data);
  updateStatus();
  if (markDirty) agendarEnvio();
}

// Envio automático ao GitHub (só no aparelho que tem o token, ou seja, o notebook)
let envioTimer = null, envioMsg = '';
function agendarEnvio() {
  if (!cfg.token) return;
  clearTimeout(envioTimer);
  envioMsg = '⇪ enviando em instantes…';
  updateStatus();
  envioTimer = setTimeout(() => enviarParaGitHub(true), 2500);
}
const songById = id => data.songs.find(s => s.id === id);

// Ajustes efetivos de uma música: aparelho > padrão da música > padrão geral
function eff(song) {
  const p = prefs.songs[song.id] || {};
  return {
    speed: p.speed ?? song.speed ?? DEFAULTS.speed,
    font: p.font ?? song.font ?? DEFAULTS.font,
    transpose: p.transpose ?? DEFAULTS.transpose,
  };
}
function setPref(song, key, val) {
  prefs.songs[song.id] = { ...(prefs.songs[song.id] || {}), [key]: val };
  lsSet(LS.prefs, prefs);
}

// ============================================================
// Utilidades de interface
// ============================================================
const $ = sel => document.querySelector(sel);
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function fmtData(iso) {
  const d = new Date(iso);
  if (!iso || d.getTime() === 0) return '—';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function updateStatus() {
  const dirty = lsGet(LS.dirty, false);
  const el = $('#syncStatus');
  el.textContent = envioMsg || (dirty
    ? (cfg.token ? '● alterações não enviadas (toque aqui para enviar)' : '● alterações só neste aparelho')
    : `✓ Músicas de ${fmtData(data.updated)}`);
  el.classList.toggle('alerta', dirty && !envioMsg.startsWith('⇪'));
}

// ============================================================
// Cifras: detecção de acordes e transposição
// ============================================================
const CHORD_RE = /^[A-G][#b]?(?:maj|min|dim|aug|sus|add|m|M|º|°|\+|-|\d|\(|\)|#|b|\/(?=\d))*(?:\/[A-G][#b]?)?$/;
const SEP_RE = /^(?:\|+|\/+|-+|\.+|%|\(?\d*x\d*\)?|\d+)$/i;

function isChordToken(t) {
  return CHORD_RE.test(t) || (t.length > 2 && t[0] === '(' && t.endsWith(')') && CHORD_RE.test(t.slice(1, -1)));
}
function isChordLine(s) {
  const toks = s.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  let chords = 0;
  for (const t of toks) {
    if (isChordToken(t)) chords++;
    else if (!SEP_RE.test(t)) return false;
  }
  return chords > 0;
}

const NOTE = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5, 'E#': 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm']);

function shiftNote(n, semis, flat) {
  if (!(n in NOTE)) return n;
  const i = ((NOTE[n] + semis) % 12 + 12) % 12;
  return (flat ? FLATS : SHARPS)[i];
}
function transposeChord(tok, semis, flat) {
  if (!semis) return tok;
  return tok
    .replace(/^(\(?)([A-G][#b]?)/, (_, p, n) => p + shiftNote(n, semis, flat))
    .replace(/\/([A-G][#b]?)/, (_, n) => '/' + shiftNote(n, semis, flat));
}
// Tom resultante (ex.: "G" + 2 = "A"; "Em" + 1 = "Fm")
function transposeKey(key, semis) {
  const m = (key || '').trim().match(/^([A-G][#b]?)(.*)$/);
  if (!m) return key || '';
  if (!semis) return key.trim();
  const sharp = shiftNote(m[1], semis, false) + m[2];
  const flat = shiftNote(m[1], semis, true) + m[2];
  return FLAT_KEYS.has(flat) ? flat : sharp;
}
function preferFlat(song, semis) {
  if (song.key) return FLAT_KEYS.has(transposeKey(song.key, semis));
  const t = song.text || '';
  return (t.match(/[A-G]b/g) || []).length > (t.match(/[A-G]#/g) || []).length;
}

// Transpõe uma linha de acordes mantendo o alinhamento com a letra de baixo
function renderChordLine(line, semis, flat) {
  let raw = '', html = '';
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) {
    const tok = m[0];
    if (raw.length < m.index) {
      const pad = ' '.repeat(m.index - raw.length);
      raw += pad; html += pad;
    } else if (raw.length && !raw.endsWith(' ')) {
      raw += ' '; html += ' ';
    }
    if (isChordToken(tok)) {
      const nt = transposeChord(tok, semis, flat);
      raw += nt; html += `<span class="acorde">${esc(nt)}</span>`;
    } else {
      raw += tok; html += esc(tok);
    }
  }
  return html;
}

// ============================================================
// Formatação (negrito, itálico, sublinhado, cor)
// Guardada à parte do texto, por linha: song.fmt = { "3": [[início, fim, "biu", "#cor"]] },
// para não inserir caracteres na letra e não desalinhar os acordes.
// ============================================================
const corValida = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : '');

function hexCor(c) {
  c = (c || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c)) return '#' + [...c.slice(1)].map(x => x + x).join('');
  const m = c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return '#' + m.slice(1, 4).map(n => (+n).toString(16).padStart(2, '0')).join('');
  return '';
}

function envolver(html, flags, cor, modo) {
  cor = corValida(cor);
  if (modo === 'editor') {
    if (cor) html = `<font color="${cor}">${html}</font>`;
    if (flags.includes('u')) html = `<u>${html}</u>`;
    if (flags.includes('i')) html = `<i>${html}</i>`;
    if (flags.includes('b')) html = `<b>${html}</b>`;
    return html;
  }
  const css = (flags.includes('b') ? 'font-weight:700;' : '') +
    (flags.includes('i') ? 'font-style:italic;' : '') +
    (flags.includes('u') ? 'text-decoration:underline;' : '') +
    (cor ? `color:${cor};` : '');
  return css ? `<span style="${css}">${html}</span>` : html;
}

// Desenha um trecho de linha aplicando os intervalos formatados (deslocados por "offset")
function renderEstilizado(text, spans, offset, modo) {
  if (!spans || !spans.length) return esc(text);
  let out = '', pos = 0;
  for (const [s0, e0, flags = '', cor = ''] of [...spans].sort((a, b) => a[0] - b[0])) {
    const s = Math.max(Math.min(s0 - offset, text.length), pos);
    const e = Math.min(e0 - offset, text.length);
    if (e <= s) continue;
    out += esc(text.slice(pos, s)) + envolver(esc(text.slice(s, e)), flags, cor, modo);
    pos = e;
  }
  return out + esc(text.slice(pos));
}

// Conteúdo do editor (HTML) a partir de texto + formatação
function htmlEditor(song) {
  const fmt = song.fmt || {};
  return (song.text || '').replace(/\r/g, '').split('\n')
    .map((l, i) => renderEstilizado(l, fmt[i], 0, 'editor')).join('\n');
}

// Texto + formatação a partir do conteúdo do editor
function lerEditor(root) {
  const linhas = [[]];
  let noInicio = true, quebraPendente = false;
  const quebra = () => { linhas.push([]); noInicio = true; quebraPendente = false; };
  const BLOCO = /^(DIV|P|LI|H[1-6]|PRE|BLOCKQUOTE)$/;
  const ultimo = n => { let x = n.nextSibling; while (x && x.nodeType === 3 && !x.data) x = x.nextSibling; return !x; };

  function estilo(el, st) {
    const s = { ...st }, n = el.nodeName, cs = el.style;
    if (n === 'B' || n === 'STRONG') s.b = true;
    if (n === 'I' || n === 'EM') s.i = true;
    if (n === 'U') s.u = true;
    if (n === 'FONT' && el.getAttribute('color')) s.c = hexCor(el.getAttribute('color'));
    if (cs) {
      if (cs.fontWeight === 'bold' || +cs.fontWeight >= 600) s.b = true;
      if (cs.fontWeight === 'normal') s.b = false;
      if (cs.fontStyle === 'italic') s.i = true;
      if (/underline/.test(cs.textDecorationLine || cs.textDecoration || '')) s.u = true;
      if (cs.color) s.c = hexCor(cs.color);
    }
    return s;
  }

  function percorrer(no, st) {
    for (const ch of no.childNodes) {
      if (ch.nodeType === 3) {
        if (!ch.data) continue;
        if (quebraPendente) quebra();
        ch.data.replace(/\t/g, '    ').replace(/ /g, ' ').split('\n').forEach((p, i) => {
          if (i > 0) quebra();
          if (p) { linhas[linhas.length - 1].push({ t: p, ...st }); noInicio = false; }
        });
      } else if (ch.nodeName === 'BR') {
        if (quebraPendente) quebra();
        if (!ultimo(ch)) quebra(); // <br> final de um bloco é só marcador de linha vazia
      } else if (ch.nodeType === 1) {
        const st2 = estilo(ch, st);
        if (BLOCO.test(ch.nodeName)) {
          if (quebraPendente || !noInicio) quebra();
          percorrer(ch, st2);
          quebraPendente = true;
        } else {
          percorrer(ch, st2);
        }
      }
    }
  }
  percorrer(root, {});

  const textos = linhas.map(r => r.map(x => x.t).join(''));
  while (textos.length > 1 && !textos[textos.length - 1].trim()) { textos.pop(); linhas.pop(); }

  const fmt = {};
  linhas.forEach((runs, i) => {
    let pos = 0;
    const spans = [];
    for (const r of runs) {
      const flags = (r.b ? 'b' : '') + (r.i ? 'i' : '') + (r.u ? 'u' : '');
      const cor = corValida(r.c);
      const fim = pos + r.t.length;
      if (flags || cor) {
        const ant = spans[spans.length - 1];
        if (ant && ant[1] === pos && ant[2] === flags && (ant[3] || '') === cor) ant[1] = fim;
        else spans.push(cor ? [pos, fim, flags, cor] : [pos, fim, flags]);
      }
      pos = fim;
    }
    if (spans.length) fmt[i] = spans;
  });
  return { text: textos.join('\n'), fmt: Object.keys(fmt).length ? fmt : null };
}

function renderSong(song, semis) {
  const flat = preferFlat(song, semis);
  const fmt = song.fmt || {};
  const lines = (song.text || '').replace(/\r/g, '').split('\n');
  return lines.map((line, i) => {
    const sec = line.match(/^(\s*\[[^\]]*\])(.*)$/);
    if (sec) {
      const rest = sec[2];
      const restHtml = isChordLine(rest)
        ? renderChordLine(rest, semis, flat)
        : renderEstilizado(rest, fmt[i], sec[1].length, 'palco');
      return `<span class="secao">${esc(sec[1])}</span>${restHtml}`;
    }
    if (isChordLine(line)) return renderChordLine(line, semis, flat);
    return renderEstilizado(line, fmt[i], 0, 'palco');
  }).join('\n');
}

// ============================================================
// Modo Palco
// ============================================================
let palcoLista = [];   // ids das músicas na ordem atual
let palcoIdx = -1;     // posição da música aberta
let atual = null;      // música aberta

const POR_BANDA = '__banda'; // valor do seletor "Mostrar" para a lista agrupada por banda
const SEM_BANDA = 'Sem banda';
const porTitulo = (a, b) => a.title.localeCompare(b.title, 'pt-BR');
const bandaDe = s => (s.artist || '').trim();

// Grupos [{ banda, songs }] em ordem alfabética de banda; músicas sem banda ficam no fim
function gruposPorBanda() {
  const grupos = new Map();
  for (const s of data.songs) {
    const nome = bandaDe(s);
    const chave = nome.toLocaleLowerCase('pt-BR');
    if (!grupos.has(chave)) grupos.set(chave, { banda: nome || SEM_BANDA, vazio: !nome, songs: [] });
    grupos.get(chave).songs.push(s);
  }
  return [...grupos.values()]
    .sort((a, b) => (a.vazio - b.vazio) || a.banda.localeCompare(b.banda, 'pt-BR'))
    .map(g => ({ ...g, songs: g.songs.sort(porTitulo) }));
}

function listaAtual() {
  const slId = lsGet(LS.palcoSl, '');
  if (slId === POR_BANDA) return gruposPorBanda().flatMap(g => g.songs.map(s => s.id));
  const sl = data.setlists.find(s => s.id === slId);
  if (sl) return sl.songs.filter(id => songById(id));
  return [...data.songs].sort(porTitulo).map(s => s.id);
}

function itemMusica(s, i, comArtista) {
  return `<li data-i="${i}"><span>${esc(s.title)}</span>` +
    (comArtista && s.artist ? `<span class="artista">${esc(s.artist)}</span>` : '') +
    (s.key ? `<span class="tom">${esc(s.key)}</span>` : '') + '</li>';
}

function renderPalcoLista() {
  const sel = $('#palcoSetlist');
  const slId = lsGet(LS.palcoSl, '');
  sel.innerHTML = '<option value="">Todas as músicas (A–Z)</option>' +
    `<option value="${POR_BANDA}">Todas as músicas (por banda)</option>` +
    data.setlists.map(s => `<option value="${s.id}">Lista: ${esc(s.name)}</option>`).join('');
  sel.value = slId === POR_BANDA || data.setlists.some(s => s.id === slId) ? slId : '';

  palcoLista = listaAtual();
  $('#listaMusicas').classList.toggle('por-banda', sel.value === POR_BANDA);
  if (sel.value === POR_BANDA) {
    // Pastas recolhidas: só o nome da banda e a contagem; um toque abre/fecha a pasta
    const abertas = new Set(lsGet(LS.bandasAbertas, []));
    let i = 0;
    $('#listaMusicas').innerHTML = gruposPorBanda().map(g => {
      const chave = g.banda.toLocaleLowerCase('pt-BR');
      const aberta = abertas.has(chave);
      const itens = g.songs.map(s => itemMusica(s, i++, false)).join('');
      return `<li class="banda-titulo${aberta ? ' aberta' : ''}" data-banda="${esc(chave).replace(/"/g, '&quot;')}">` +
        `<span class="seta">▸</span>${esc(g.banda)} <small>(${g.songs.length})</small></li>` +
        (aberta ? itens : '');
    }).join('');
  } else {
    $('#listaMusicas').innerHTML = palcoLista.map((id, i) => itemMusica(songById(id), i, true)).join('');
  }
  $('#listaVazia').classList.toggle('hidden', palcoLista.length > 0);
}

function abrirMusica(i) {
  if (i < 0 || i >= palcoLista.length) return;
  pararRolagem();
  palcoIdx = i;
  atual = songById(palcoLista[i]);
  showView('palcoLeitura');
  $('#leituraTitulo').textContent = atual.title + (atual.artist ? ' — ' + atual.artist : '');
  $('#leituraPos').textContent = `${i + 1} / ${palcoLista.length}`;
  desenharLetra();
  $('#scroller').scrollTop = 0;
  scrollPos = 0;
  pedirTelaAcesa();
}

function desenharLetra() {
  const e = eff(atual);
  $('#letra').style.fontSize = e.font + 'px';
  $('#letra').innerHTML = renderSong(atual, e.transpose);
  $('#velocidade').value = e.speed;
  $('#velInfo').textContent = e.speed;
  const k = transposeKey(atual.key, e.transpose);
  const delta = e.transpose ? ` (${e.transpose > 0 ? '+' : ''}${e.transpose})` : '';
  $('#tomInfo').textContent = (k ? 'Tom ' + k : 'Tom') + delta;
}

// ---------- Rolagem automática ----------
let tocando = false, scrollPos = 0, ultimoT = 0;

function pxPorSegundo() {
  const e = eff(atual);
  // velocidade proporcional ao tamanho da letra, para manter o ritmo de linhas
  return (e.speed * 0.6 + 2) * (e.font / DEFAULTS.font);
}
function passo(t) {
  if (!tocando) return;
  const sc = $('#scroller');
  const dt = Math.min((t - ultimoT) / 1000, 0.1);
  ultimoT = t;
  if (Math.abs(sc.scrollTop - scrollPos) > 3) scrollPos = sc.scrollTop; // arrastou com o dedo
  scrollPos += pxPorSegundo() * dt;
  sc.scrollTop = scrollPos;
  if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1) { pararRolagem(); return; }
  requestAnimationFrame(passo);
}
function iniciarRolagem() {
  if (!atual) return;
  tocando = true;
  scrollPos = $('#scroller').scrollTop;
  ultimoT = performance.now();
  $('#btnPlay').textContent = '⏸';
  $('#btnPlay').classList.add('tocando');
  requestAnimationFrame(passo);
}
function pararRolagem() {
  tocando = false;
  $('#btnPlay').textContent = '▶';
  $('#btnPlay').classList.remove('tocando');
}
const alternarRolagem = () => (tocando ? pararRolagem() : iniciarRolagem());

function pularPagina(dir) {
  const sc = $('#scroller');
  sc.scrollBy({ top: dir * sc.clientHeight * 0.75, behavior: 'smooth' });
}

// ---------- Tela sempre acesa ----------
let wakeLock = null;
async function pedirTelaAcesa() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* sem suporte ou sem HTTPS */ }
}
function liberarTela() {
  if (wakeLock) { wakeLock.release(); wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('#palcoLeitura').classList.contains('hidden')) pedirTelaAcesa();
  if (document.visibilityState === 'hidden') pararRolagem();
});

// ============================================================
// Navegação entre telas
// ============================================================
function showView(id) {
  for (const v of ['palcoLista', 'palcoLeitura', 'editor']) $('#' + v).classList.toggle('hidden', v !== id);
  const modo = id === 'editor' ? 'editor' : 'palco';
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.mode === modo));
  $('#topbar').classList.toggle('hidden', id === 'palcoLeitura');
  if (id !== 'palcoLeitura') { pararRolagem(); liberarTela(); }
}

document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.mode === 'editor') { renderEditor(); showView('editor'); }
  else { renderPalcoLista(); showView('palcoLista'); }
}));

// ============================================================
// Eventos do modo Palco
// ============================================================
$('#palcoSetlist').addEventListener('change', e => { lsSet(LS.palcoSl, e.target.value); renderPalcoLista(); });
$('#listaMusicas').addEventListener('click', e => {
  const banda = e.target.closest('li[data-banda]');
  if (banda) {
    const abertas = new Set(lsGet(LS.bandasAbertas, []));
    const chave = banda.dataset.banda;
    if (abertas.has(chave)) abertas.delete(chave); else abertas.add(chave);
    lsSet(LS.bandasAbertas, [...abertas]);
    const rolagem = $('#palcoLista').scrollTop;
    renderPalcoLista();
    $('#palcoLista').scrollTop = rolagem;
    return;
  }
  const li = e.target.closest('li[data-i]');
  if (li) abrirMusica(+li.dataset.i);
});
$('#btnVoltar').addEventListener('click', () => { renderPalcoLista(); showView('palcoLista'); });
$('#btnAnterior').addEventListener('click', () => abrirMusica(palcoIdx - 1));
$('#btnProxima').addEventListener('click', () => abrirMusica(palcoIdx + 1));
$('#btnPlay').addEventListener('click', alternarRolagem);
$('#scroller').addEventListener('click', alternarRolagem);

$('#btnFonteMais').addEventListener('click', () => { setPref(atual, 'font', Math.min(eff(atual).font + 2, 80)); desenharLetra(); });
$('#btnFonteMenos').addEventListener('click', () => { setPref(atual, 'font', Math.max(eff(atual).font - 2, 12)); desenharLetra(); });
$('#btnTomMais').addEventListener('click', () => { setPref(atual, 'transpose', (eff(atual).transpose + 1) % 12); desenharLetra(); });
$('#btnTomMenos').addEventListener('click', () => { setPref(atual, 'transpose', (eff(atual).transpose - 1) % 12); desenharLetra(); });
$('#velocidade').addEventListener('input', e => {
  setPref(atual, 'speed', +e.target.value);
  $('#velInfo').textContent = e.target.value;
});

// Teclado e pedal Bluetooth
document.addEventListener('keydown', e => {
  if ($('#palcoLeitura').classList.contains('hidden')) return;
  switch (e.key) {
    case ' ': case 'Enter': alternarRolagem(); break;
    case 'PageDown': case 'ArrowDown': case 'ArrowRight': pularPagina(1); break;
    case 'PageUp': case 'ArrowUp': case 'ArrowLeft': pularPagina(-1); break;
    case 'n': case 'N': abrirMusica(palcoIdx + 1); break;
    case 'p': case 'P': abrirMusica(palcoIdx - 1); break;
    case 'Escape': renderPalcoLista(); showView('palcoLista'); break;
    default: return;
  }
  e.preventDefault();
});

$('#btnAtualizar').addEventListener('click', () => baixarDoGitHub(false));

// ============================================================
// Modo Editor — músicas
// ============================================================
let edSelId = null;

function renderEdLista() {
  const q = $('#edBusca').value.trim().toLocaleLowerCase('pt-BR');
  const songs = [...data.songs]
    .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
    .filter(s => !q || (s.title + ' ' + (s.artist || '')).toLocaleLowerCase('pt-BR').includes(q));
  $('#edLista').innerHTML = songs.map(s =>
    `<li data-id="${s.id}" class="${s.id === edSelId ? 'sel' : ''}">${esc(s.title)}` +
    `<small>${esc(s.artist || '')}${s.key ? ' · ' + esc(s.key) : ''}</small></li>`).join('');
}

function renderEdForm() {
  const s = edSelId && songById(edSelId);
  $('#edNada').classList.toggle('hidden', !!s);
  $('#edForm').classList.toggle('hidden', !s);
  if (!s) return;
  $('#fTitulo').value = s.title || '';
  $('#fArtista').value = s.artist || '';
  $('#fTom').value = s.key || '';
  $('#fVel').value = s.speed ?? DEFAULTS.speed;
  $('#fFonte').value = s.font ?? DEFAULTS.font;
  $('#fTexto').innerHTML = htmlEditor(s);
}

// ---------- Barra de formatação ----------
let selecaoSalva = null;
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (sel.rangeCount && $('#fTexto').contains(sel.anchorNode)) selecaoSalva = sel.getRangeAt(0).cloneRange();
});
function aplicarFormato(cmd, valor) {
  const ed = $('#fTexto');
  const sel = getSelection();
  const dentro = sel.rangeCount && ed.contains(sel.anchorNode) && !sel.isCollapsed;
  ed.focus();
  // só restaura a seleção guardada se ela se perdeu (ex.: ao abrir o seletor de cor)
  if (!dentro && selecaoSalva) { sel.removeAllRanges(); sel.addRange(selecaoSalva); }
  document.execCommand('styleWithCSS', false, false);
  document.execCommand(cmd, false, valor);
}
$('#fmtBarra').addEventListener('mousedown', e => {
  if (e.target.closest('button')) e.preventDefault(); // mantém a seleção no texto
});
$('#fmtBarra').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.cmd) aplicarFormato(b.dataset.cmd);
  else if (b.dataset.cor) aplicarFormato('foreColor', b.dataset.cor);
});
$('#corLivre').addEventListener('change', e => aplicarFormato('foreColor', e.target.value));
// Colar sempre como texto puro (a formatação de sites como o Cifra Club é descartada)
$('#fTexto').addEventListener('paste', e => {
  e.preventDefault();
  const t = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\t/g, '    ');
  document.execCommand('insertText', false, t);
});

function renderEditor() {
  renderEdLista();
  renderEdForm();
  renderSetlists();
  $('#ghOwner').value = cfg.owner || ghPadrao().owner;
  $('#ghRepo').value = cfg.repo || ghPadrao().repo;
  $('#ghToken').value = cfg.token || '';
}

function edSelecionar(id) {
  edSelId = id;
  mostrarSub('musica');
  renderEdLista();
  renderEdForm();
}

$('#edBusca').addEventListener('input', renderEdLista);
$('#edLista').addEventListener('click', e => {
  const li = e.target.closest('li');
  if (li) edSelecionar(li.dataset.id);
});

$('#btnNova').addEventListener('click', () => {
  const s = { id: uid(), title: 'Nova música', artist: '', key: '', speed: DEFAULTS.speed, font: DEFAULTS.font, text: '' };
  data.songs.push(s);
  saveData();
  edSelecionar(s.id);
  $('#fTitulo').select();
});

$('#edForm').addEventListener('submit', e => {
  e.preventDefault();
  const s = songById(edSelId);
  if (!s) return;
  s.title = $('#fTitulo').value.trim() || 'Sem título';
  s.artist = $('#fArtista').value.trim();
  s.key = $('#fTom').value.trim();
  s.speed = Math.min(Math.max(+$('#fVel').value || DEFAULTS.speed, 1), 100);
  s.font = Math.min(Math.max(+$('#fFonte').value || DEFAULTS.font, 12), 80);
  const lido = lerEditor($('#fTexto'));
  s.text = lido.text;
  if (lido.fmt) s.fmt = lido.fmt; else delete s.fmt;
  // os padrões da música passam a valer neste aparelho
  const p = prefs.songs[s.id];
  if (p) { delete p.speed; delete p.font; lsSet(LS.prefs, prefs); }
  saveData();
  renderEdLista();
  renderSetlists();
  toast('Música salva');
});

$('#btnExcluir').addEventListener('click', () => {
  const s = songById(edSelId);
  if (!s || !confirm(`Excluir “${s.title}”? Ela também sai de todos os setlists.`)) return;
  data.songs = data.songs.filter(x => x.id !== s.id);
  data.setlists.forEach(sl => { sl.songs = sl.songs.filter(id => id !== s.id); });
  delete prefs.songs[s.id];
  lsSet(LS.prefs, prefs);
  saveData();
  edSelId = null;
  renderEditor();
  toast('Música excluída');
});

$('#btnPreview').addEventListener('click', () => {
  $('#edForm').requestSubmit();
  lsSet(LS.palcoSl, '');
  renderPalcoLista();
  abrirMusica(palcoLista.indexOf(edSelId));
});

// Abas internas do editor
function mostrarSub(nome) {
  document.querySelectorAll('.subtab').forEach(b => b.classList.toggle('active', b.dataset.sub === nome));
  $('#subMusica').classList.toggle('hidden', nome !== 'musica');
  $('#subSetlists').classList.toggle('hidden', nome !== 'setlists');
  $('#subSinc').classList.toggle('hidden', nome !== 'sinc');
}
document.querySelectorAll('.subtab').forEach(b => b.addEventListener('click', () => mostrarSub(b.dataset.sub)));

// ============================================================
// Modo Editor — setlists
// ============================================================
let slSelId = null;

function renderSetlists() {
  if (!data.setlists.some(s => s.id === slSelId)) slSelId = data.setlists[0]?.id || null;
  $('#slSelect').innerHTML = data.setlists.length
    ? data.setlists.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')
    : '<option value="">(nenhuma lista)</option>';
  $('#slSelect').value = slSelId || '';
  const sl = data.setlists.find(s => s.id === slSelId);
  ['#btnSlRenomear', '#btnSlPalco', '#btnSlExcluir'].forEach(b => { $(b).disabled = !sl; });

  if (sl) sl.songs = sl.songs.filter(id => songById(id)); // descarta músicas já excluídas
  const usados = new Set(sl ? sl.songs : []);
  $('#slContagem').textContent = sl ? `(${sl.songs.length} música${sl.songs.length === 1 ? '' : 's'})` : '';
  $('#slMusicas').innerHTML = sl ? sl.songs.map((id, i) => {
    const s = songById(id);
    return `<li><span>${esc(s.title)}${s.artist ? ` <small>${esc(s.artist)}</small>` : ''}</span>` +
      `<button class="btn" data-acao="sobe" data-i="${i}" title="Subir">↑</button>` +
      `<button class="btn" data-acao="desce" data-i="${i}" title="Descer">↓</button>` +
      `<button class="btn danger" data-acao="tira" data-i="${i}" title="Tirar da lista">✕</button></li>`;
  }).join('') : '';
  $('#slVazio').classList.toggle('hidden', !sl || sl.songs.length > 0);

  if (!sl) {
    $('#slDisponiveis').innerHTML = '<li><span class="hint">Crie uma lista primeiro (“+ Nova lista”).</span></li>';
    return;
  }
  // Todas as músicas do repertório, por banda, com caixa de marcação
  const q = $('#slBusca').value.trim().toLocaleLowerCase('pt-BR');
  const casa = s => !q || (s.title + ' ' + (s.artist || '')).toLocaleLowerCase('pt-BR').includes(q);
  const html = gruposPorBanda().map(g => {
    const itens = g.songs.filter(casa);
    if (!itens.length) return '';
    return `<li class="banda-titulo">${esc(g.banda)}</li>` + itens.map(s =>
      `<li><label class="marcar"><input type="checkbox" data-marca="${s.id}"${usados.has(s.id) ? ' checked' : ''}>` +
      `<span>${esc(s.title)}</span></label></li>`).join('');
  }).join('');
  $('#slDisponiveis').innerHTML = html || '<li><span class="hint">Nenhuma música encontrada.</span></li>';
}

$('#slSelect').addEventListener('change', e => { slSelId = e.target.value; renderSetlists(); });
$('#slBusca').addEventListener('input', renderSetlists);
$('#btnSlPalco').addEventListener('click', () => {
  if (!slSelId) return;
  lsSet(LS.palcoSl, slSelId);
  renderPalcoLista();
  showView('palcoLista');
});
$('#btnSlNovo').addEventListener('click', () => {
  const nome = prompt('Nome da lista (ex.: Festa da turma, Ensaio Grunge):');
  if (!nome || !nome.trim()) return;
  const sl = { id: uid(), name: nome.trim(), songs: [] };
  data.setlists.push(sl);
  slSelId = sl.id;
  $('#slBusca').value = '';
  saveData();
  renderSetlists();
  toast('Lista criada. Agora marque as músicas.');
});
$('#btnSlRenomear').addEventListener('click', () => {
  const sl = data.setlists.find(s => s.id === slSelId);
  if (!sl) return;
  const nome = prompt('Novo nome da lista:', sl.name);
  if (!nome || !nome.trim()) return;
  sl.name = nome.trim();
  saveData();
  renderSetlists();
});
$('#btnSlExcluir').addEventListener('click', () => {
  const sl = data.setlists.find(s => s.id === slSelId);
  if (!sl || !confirm(`Excluir a lista “${sl.name}”? As músicas continuam cadastradas no repertório.`)) return;
  data.setlists = data.setlists.filter(s => s.id !== sl.id);
  saveData();
  renderSetlists();
});
$('#slMusicas').addEventListener('click', e => {
  const b = e.target.closest('button');
  const sl = data.setlists.find(s => s.id === slSelId);
  if (!b || !sl) return;
  const i = +b.dataset.i, arr = sl.songs;
  if (b.dataset.acao === 'sobe' && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
  else if (b.dataset.acao === 'desce' && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
  else if (b.dataset.acao === 'tira') arr.splice(i, 1);
  else return;
  saveData();
  renderSetlists();
});
$('#slDisponiveis').addEventListener('change', e => {
  const cb = e.target.closest('input[data-marca]');
  const sl = data.setlists.find(s => s.id === slSelId);
  if (!cb || !sl) return;
  const id = cb.dataset.marca;
  if (cb.checked) { if (!sl.songs.includes(id)) sl.songs.push(id); }
  else sl.songs = sl.songs.filter(x => x !== id);
  saveData();
  const rolagem = $('#slDisponiveis').scrollTop;
  renderSetlists();
  $('#slDisponiveis').scrollTop = rolagem;
});

// ============================================================
// Sincronização com GitHub
// ============================================================
// No GitHub Pages (usuario.github.io/repositorio) o usuário e o repositório são deduzidos do endereço
function ghPadrao() {
  const h = location.hostname;
  if (h.endsWith('.github.io')) {
    const owner = h.split('.')[0];
    const repo = location.pathname.split('/').filter(Boolean)[0] || h;
    return { owner, repo };
  }
  return { owner: '', repo: '' };
}
function ghAlvo() {
  const p = ghPadrao();
  return { owner: cfg.owner || p.owner, repo: cfg.repo || p.repo };
}
function ghHeaders(extra = {}) {
  const h = { Accept: 'application/vnd.github+json', ...extra };
  if (cfg.token) h.Authorization = 'Bearer ' + cfg.token;
  return h;
}
function ghUrl() {
  const { owner, repo } = ghAlvo();
  if (!owner || !repo) return null;
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/songs.json`;
}
function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

// Lê songs.json do GitHub; devolve { data, sha } ou null se não existir
async function lerRemoto() {
  const url = ghUrl();
  if (url) {
    const r = await fetch(url + '?t=' + Date.now(), { headers: ghHeaders(), cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub respondeu ${r.status}`);
    const j = await r.json();
    return { data: JSON.parse(b64ToUtf8(j.content)), sha: j.sha };
  }
  // fora do GitHub Pages e sem configuração: usa o songs.json publicado junto do app
  const r = await fetch('songs.json?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) return null;
  return { data: await r.json(), sha: null };
}

async function baixarDoGitHub(silencioso) {
  const msg = t => { if (!silencioso) { toast(t, 6000); $('#ghMsg').textContent = t; } };
  if (!navigator.onLine) { msg('Sem internet. Usando as músicas já salvas neste aparelho.'); return; }
  try {
    if (!silencioso) toast('Buscando músicas…');
    const remoto = await lerRemoto();
    if (!remoto || !isValidData(remoto.data)) { msg('Nenhuma lista de músicas encontrada no GitHub.'); return; }
    const rd = normalize(remoto.data);
    if (rd.updated === data.updated) {
      msg(`Nada de novo no GitHub (${rd.songs.length} música(s), versão de ${fmtData(rd.updated)}). ` +
        'Se você alterou músicas no notebook, confira lá se o aviso no alto da tela mostra “✓ Músicas de…”.');
      return;
    }
    if (lsGet(LS.dirty, false)) {
      if (silencioso) return; // não sobrescreve edições locais automaticamente
      if (!confirm('Este aparelho tem alterações que ainda não foram enviadas ao GitHub. Substituí-las pela versão do GitHub?')) return;
    }
    data = rd;
    lsSet(LS.base, data.updated);
    lsSet(LS.dirty, false);
    saveData(false);
    refreshTudo();
    if (!silencioso) msg(`Músicas atualizadas (${data.songs.length} músicas, versão de ${fmtData(data.updated)}).`);
    else toast('Músicas atualizadas');
  } catch (err) {
    msg('Não foi possível atualizar: ' + err.message);
  }
}

let enviando = false;
async function enviarParaGitHub(automatico = false) {
  const msg = t => {
    $('#ghMsg').textContent = t;
    if (!automatico) toast(t);
  };
  const status = t => { envioMsg = t; updateStatus(); };
  if (!cfg.token) { msg('Informe o token de acesso e clique em “Salvar configuração” antes de enviar.'); return; }
  if (!ghUrl()) { msg('Informe o usuário e o repositório do GitHub.'); return; }
  if (!navigator.onLine) { status(''); msg('Sem internet: as músicas serão enviadas quando houver conexão.'); return; }
  if (enviando) { agendarEnvio(); return; }
  enviando = true;
  const versao = data.updated;
  try {
    status('⇪ enviando ao GitHub…');
    msg('Enviando…');
    let sha;
    const remoto = await lerRemoto();
    if (remoto) {
      sha = remoto.sha;
      const base = lsGet(LS.base, null);
      const ru = remoto.data && remoto.data.updated;
      if (ru && ru !== base && ru !== data.updated) {
        const aviso = `A versão no GitHub (${fmtData(ru)}) foi alterada em outro aparelho depois da última sincronização.`;
        if (automatico || !confirm(aviso + ' Sobrescrever mesmo assim?')) {
          status('');
          msg(aviso + ' Envio automático suspenso: resolva em Editor → Sincronização.');
          return;
        }
      }
    }
    const body = {
      message: `Atualiza repertório (${data.songs.length} músicas)`,
      content: utf8ToB64(JSON.stringify(data, null, 2)),
    };
    if (sha) body.sha = sha;
    const r = await fetch(ghUrl(), {
      method: 'PUT',
      headers: ghHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const t = await r.text();
      throw new Error(`GitHub respondeu ${r.status}${r.status === 401 ? ' (token inválido)' : r.status === 403 || r.status === 404 ? ' (token sem permissão de escrita neste repositório)' : ''}: ${t.slice(0, 120)}`);
    }
    lsSet(LS.base, versao);
    if (data.updated === versao) lsSet(LS.dirty, false); // se editou durante o envio, continua pendente
    status('');
    msg(`Enviado! ${data.songs.length} músicas no GitHub. No tablet, toque em “Atualizar músicas”.`);
    if (automatico) toast('✓ Músicas enviadas ao GitHub');
    if (lsGet(LS.dirty, false)) agendarEnvio();
  } catch (err) {
    status('');
    msg('Falha no envio: ' + err.message);
    toast('Falha ao enviar ao GitHub: ' + err.message, 6000);
  } finally {
    enviando = false;
  }
}
$('#syncStatus').addEventListener('click', () => {
  if (lsGet(LS.dirty, false) && cfg.token) enviarParaGitHub(false);
});

$('#btnGhSalvarCfg').addEventListener('click', () => {
  cfg = { owner: $('#ghOwner').value.trim(), repo: $('#ghRepo').value.trim(), token: $('#ghToken').value.trim() };
  lsSet(LS.cfg, cfg);
  $('#ghMsg').textContent = cfg.token
    ? 'Configuração salva. A partir de agora, cada música salva neste aparelho é enviada automaticamente ao GitHub.'
    : 'Configuração salva, mas sem token: as músicas ficam só neste aparelho.';
  updateStatus();
  if (lsGet(LS.dirty, false)) agendarEnvio();
});
$('#btnGhEnviar').addEventListener('click', () => enviarParaGitHub(false));
$('#btnGhBaixar').addEventListener('click', () => baixarDoGitHub(false));

// ---------- Exportar / importar arquivo ----------
$('#btnExportar').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `repertorio-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('#inImportar').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!isValidData(d)) throw new Error('arquivo não é um repertório válido');
    if (!confirm(`Substituir as músicas deste aparelho pelas ${d.songs.length} músicas do arquivo?`)) return;
    data = normalize(d);
    saveData(true);
    refreshTudo();
    toast('Arquivo importado');
  } catch (err) {
    toast('Erro ao importar: ' + err.message, 4000);
  }
});

// ============================================================
// Inicialização
// ============================================================
function refreshTudo() {
  if (edSelId && !songById(edSelId)) edSelId = null;
  renderPalcoLista();
  if (!$('#editor').classList.contains('hidden')) renderEditor();
  updateStatus();
}

async function iniciar() {
  if (!isValidData(data)) {
    data = emptyData();
    try {
      const r = await fetch('songs.json', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (isValidData(d)) { data = normalize(d); lsSet(LS.base, data.updated); }
      }
    } catch { /* offline na primeira abertura */ }
    saveData(false);
  }
  refreshTudo();
  showView('palcoLista');
  if (lsGet(LS.dirty, false)) agendarEnvio(); // pendências de antes: envia agora (só com token)
  else if (navigator.onLine) baixarDoGitHub(true);
}
window.addEventListener('online', () => { if (lsGet(LS.dirty, false)) agendarEnvio(); });

// ---------- Instalação como aplicativo ----------
let pedidoInstalacao = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  pedidoInstalacao = e;
  $('#btnInstalar').classList.remove('hidden');
});
window.addEventListener('appinstalled', () => {
  $('#btnInstalar').classList.add('hidden');
  toast('App instalado! Abra pelo ícone “Repertório” na tela inicial.', 5000);
});
$('#btnInstalar').addEventListener('click', async () => {
  if (!pedidoInstalacao) return;
  pedidoInstalacao.prompt();
  await pedidoInstalacao.userChoice;
  pedidoInstalacao = null;
  $('#btnInstalar').classList.add('hidden');
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
iniciar();
