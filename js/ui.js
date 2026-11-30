// Wizard de entrada de datos y renderizado de resultados.

import {
  UNITS, UNIT_BY_ID, RANK_BY_ID, RANK_INDEX,
  COMPANY_ORDER, COMPANY_RANKS, PLANA_RANKS,
} from './data.js';
import { allocate, allocateAll, sizeLabel } from './allocate.js';
import { renderDiagram, downloadPNG } from './diagram.js';

const STORAGE_KEY = 'encuadre-v1';

// Nombres compactos para textos y etiquetas.
const SHORT_NAME = { 1: '1ª', 2: '2ª', 3: '3ª', 4: '4ª', MAPO: 'MAPO', SVS: 'SVS', PLANA: 'Plana' };

const $ = (sel) => document.querySelector(sel);

// ── Estado ────────────────────────────────────────────────────────────────

let state = {
  counts: {},   // unidad -> empleo -> número
  forming: [],  // compañías que forman (sin Plana)
  frente: 9,
  fondo: 8,
  mode: 'fixed', // 'fixed' (cuadrar a un tamaño) | 'all' (forma todo el mundo)
  sizes: {},     // compañía -> { frente, fondo } cuando no va al tamaño común
};

const freshState = () => ({ counts: {}, forming: [], frente: 9, fondo: 8, mode: 'fixed', sizes: {} });

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      state = { ...state, ...saved };
    }
  } catch { /* sin almacenamiento: se sigue en memoria */ }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* ignorar */ }
}

const unitTotal = (u) =>
  Object.values(state.counts[u] || {}).reduce((s, n) => s + (Number(n) || 0), 0);

// ── Paso 1: números por unidad ────────────────────────────────────────────

function buildUnitCards() {
  const grid = $('#units-grid');
  grid.textContent = '';
  for (const unit of UNITS) {
    const ranks = unit.id === 'PLANA' ? PLANA_RANKS : COMPANY_RANKS;
    const card = document.createElement('div');
    card.className = 'unit-card';
    const h3 = document.createElement('h3');
    h3.innerHTML = `<span class="dot" style="background:${unit.color}"></span>${unit.name}
      <span class="total-badge" data-total="${unit.id}"></span>`;
    card.appendChild(h3);
    for (const r of ranks) {
      const row = document.createElement('div');
      row.className = 'rank-row';
      const id = `n-${unit.id}-${r}`;
      row.innerHTML = `<label for="${id}">${RANK_BY_ID[r].label}</label>
        <input id="${id}" type="number" inputmode="numeric" min="0" max="500" placeholder="0">`;
      const input = row.querySelector('input');
      const saved = state.counts[unit.id]?.[r];
      if (saved) { input.value = saved; input.classList.add('nonzero'); }
      input.addEventListener('input', () => {
        const n = Math.max(0, Math.floor(Number(input.value) || 0));
        state.counts[unit.id] = state.counts[unit.id] || {};
        state.counts[unit.id][r] = n;
        input.classList.toggle('nonzero', n > 0);
        updateTotals();
        saveState();
      });
      card.appendChild(row);
    }
    grid.appendChild(card);
  }
  updateTotals();
}

function updateTotals() {
  for (const unit of UNITS) {
    const el = document.querySelector(`[data-total="${unit.id}"]`);
    if (el) el.textContent = `${unitTotal(unit.id)} en total`;
  }
}

// ── Paso 2: quién forma ───────────────────────────────────────────────────

function buildFormingList() {
  const list = $('#forming-list');
  list.textContent = '';
  // Quitar del estado compañías marcadas que se quedaron sin números.
  state.forming = state.forming.filter((u) => unitTotal(u) > 0);
  for (const id of COMPANY_ORDER) {
    const unit = UNIT_BY_ID[id];
    const total = unitTotal(id);
    const row = document.createElement('label');
    row.className = 'forming-row' + (total === 0 ? ' disabled' : '');
    row.innerHTML = `<input type="checkbox" ${total === 0 ? 'disabled' : ''}
        ${state.forming.includes(id) ? 'checked' : ''}>
      <span class="dot" style="background:${unit.color}"></span>${unit.name}
      <span class="count">${total} pax</span>`;
    const cb = row.querySelector('input');
    row.classList.toggle('checked', cb.checked);
    cb.addEventListener('change', () => {
      if (cb.checked) state.forming.push(id);
      else state.forming = state.forming.filter((u) => u !== id);
      row.classList.toggle('checked', cb.checked);
      saveState();
    });
    list.appendChild(row);
  }
  const plana = document.createElement('label');
  plana.className = 'forming-row plana checked';
  plana.innerHTML = `<input type="checkbox" checked disabled>
    <span class="dot" style="background:${UNIT_BY_ID.PLANA.color}"></span>Plana
    <span class="count">forma siempre · ${unitTotal('PLANA')} pax</span>`;
  list.appendChild(plana);
}

// ── Paso 3: tamaño ────────────────────────────────────────────────────────

const clampInt = (v, min, max) => Math.min(max, Math.max(min, Math.floor(Number(v) || 0)));
const formingOrdered = () => COMPANY_ORDER.filter((u) => state.forming.includes(u));
const sizeOf = (u) => state.sizes[u] || { frente: state.frente, fondo: state.fondo };

function renderSizeStep() {
  const section = document.querySelector('.step[data-step="2"]');
  section.classList.toggle('mode-all', state.mode === 'all');
  document.querySelectorAll('input[name="size-mode"]').forEach((r) => { r.checked = r.value === state.mode; });
  $('#size-hint').textContent = state.mode === 'all'
    ? 'Elige el frente: el fondo de cada compañía sale solo para que formen todos los cabos y regulares.'
    : 'Tamaño común para todas (el fondo incluye la fila de jefes de pelotón y la de cabos: 9×8 = caja de 72). Debajo puedes cambiar el de cada compañía.';
  updateSizeSummary();
  if (state.mode === 'all') renderAllPreview();
  else renderPerCompanySizes();
}

function updateSizeSummary() {
  const f = Number($('#frente').value) || 0;
  const d = Number($('#fondo').value) || 0;
  const el = $('#size-summary');
  if (state.mode === 'all') { el.textContent = ''; return; }
  if (f >= 1 && d >= 2) {
    el.textContent = `Caja de ${f * d}: ${f} jefes de pelotón + ${f} cabos + ${f * (d - 2)} regulares (más el capitán y los 3 jefes de sección).`;
  } else {
    el.textContent = 'El fondo mínimo es 2 (fila de jefes de pelotón + fila de cabos).';
  }
}

function renderPerCompanySizes() {
  const wrap = $('#size-per-company');
  wrap.textContent = '';
  const units = formingOrdered();
  if (!units.length) {
    wrap.innerHTML = '<p class="empty-note">Marca en el paso 2 qué compañías forman.</p>';
    return;
  }
  for (const u of units) {
    const unit = UNIT_BY_ID[u];
    const size = sizeOf(u);
    const row = document.createElement('div');
    row.className = 'cia-size' + (state.sizes[u] ? ' custom' : '');
    row.innerHTML = `<span class="name"><span class="dot" style="background:${unit.color}"></span>${unit.name}</span>
      <input type="number" inputmode="numeric" min="1" max="30" aria-label="Frente ${unit.name}" value="${size.frente}">
      <span class="x">×</span>
      <input type="number" inputmode="numeric" min="2" max="30" aria-label="Fondo ${unit.name}" value="${size.fondo}">
      <span class="info"></span>`;
    const [fi, di] = row.querySelectorAll('input');
    const info = row.querySelector('.info');
    const update = () => {
      const f = clampInt(fi.value, 1, 30);
      const d = clampInt(di.value, 2, 30);
      info.textContent = `caja de ${f * d}`;
      if (f === state.frente && d === state.fondo) delete state.sizes[u];
      else state.sizes[u] = { frente: f, fondo: d };
      row.classList.toggle('custom', !!state.sizes[u]);
      saveState();
    };
    info.textContent = `caja de ${size.frente * size.fondo}`;
    fi.addEventListener('change', update);
    di.addEventListener('change', update);
    fi.addEventListener('input', () => { if (Number(fi.value) >= 1) update(); });
    di.addEventListener('input', () => { if (Number(di.value) >= 2) update(); });
    wrap.appendChild(row);
  }
}

function renderAllPreview() {
  const wrap = $('#size-per-company');
  wrap.textContent = '';
  const frente = Number($('#frente').value);
  if (!state.forming.length || !(frente >= 1)) {
    wrap.innerHTML = '<p class="empty-note">Marca en el paso 2 qué compañías forman y elige un frente.</p>';
    return;
  }
  const r = allocateAll({ counts: state.counts, forming: state.forming, frente });
  for (const c of r.companies) {
    const unit = UNIT_BY_ID[c.unit];
    const row = document.createElement('div');
    row.className = 'cia-size';
    row.innerHTML = `<span class="name"><span class="dot" style="background:${unit.color}"></span>${unit.name}</span>
      <strong>${sizeLabel(c)}</strong>
      <span class="info">${c.frente + c.regsSlots} cabos y regulares</span>`;
    wrap.appendChild(row);
  }
}

// Tamaño común: en modo fijo, cambiarlo pone a todas las compañías a ese tamaño.
function onCommonSizeInput() {
  const f = Number($('#frente').value);
  const d = Number($('#fondo').value);
  if (f >= 1) state.frente = clampInt(f, 1, 30);
  if (d >= 2) state.fondo = clampInt(d, 2, 30);
  if (state.mode === 'fixed') state.sizes = {};
  saveState();
  renderSizeStep();
}

// ── Navegación del wizard ─────────────────────────────────────────────────

let step = 0;
const STEPS = 3;

function showStep(n) {
  step = Math.max(0, Math.min(STEPS - 1, n));
  document.querySelectorAll('.step').forEach((s) =>
    s.classList.toggle('hidden', Number(s.dataset.step) !== step));
  document.querySelectorAll('.step-dot').forEach((d) =>
    d.classList.toggle('active', Number(d.dataset.step) === step));
  $('#btn-back').classList.toggle('hidden', step === 0);
  $('#btn-next').classList.toggle('hidden', step === STEPS - 1);
  $('#btn-go').classList.toggle('hidden', step !== STEPS - 1);
  if (step === 1) buildFormingList();
  if (step === 2) renderSizeStep();
  window.scrollTo({ top: 0 });
}

// ── Resultados ────────────────────────────────────────────────────────────

function unitTag(id) {
  const u = UNIT_BY_ID[id];
  return `<span class="unit-tag"><span class="dot" style="background:${u.color}"></span>${SHORT_NAME[id]}</span>`;
}

// "7 Sgto · 2 Sgto (MAPO) · 1 Cabo↑" — agrupa por empleo/origen/subida.
function fmtPeople(people, ownUnit) {
  const groups = new Map();
  for (const p of people) {
    if (!p) continue;
    const key = `${p.rank}|${p.origin}|${p.promoted ? 1 : 0}`;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const parts = [...groups.entries()]
    .map(([key, n]) => {
      const [rank, origin, promoted] = key.split('|');
      return { rank, origin, promoted: promoted === '1', n };
    })
    .sort((a, b) =>
      RANK_INDEX[a.rank] - RANK_INDEX[b.rank] ||
      (a.origin === ownUnit ? -1 : 1) - (b.origin === ownUnit ? -1 : 1));
  if (!parts.length) return '<span class="empty-note">— nadie —</span>';
  return parts
    .map((g) => {
      let s = `${g.n} ${RANK_BY_ID[g.rank].short}`;
      if (g.promoted) s += '↑';
      if (g.origin !== ownUnit) s += ` <span class="agg">(${SHORT_NAME[g.origin]})</span>`;
      return s;
    })
    .join(' · ');
}

function posRow(name, detailHTML) {
  return `<div class="pos-row"><span class="pos-name">${name}:</span>
    <span class="pos-detail">${detailHTML}</span></div>`;
}

function warnList(warnings) {
  if (!warnings.length) return '';
  return `<ul class="warn-list">${warnings.map((w) => `<li>${w}</li>`).join('')}</ul>`;
}

function renderCompanyCards(result) {
  const wrap = $('#forming-results');
  wrap.textContent = '';

  // Plana primero.
  const p = result.plana;
  const planaTotal = [p.mando, ...p.oficiales, ...p.suboficiales].filter(Boolean).length;
  const planaCard = document.createElement('div');
  planaCard.className = 'result-card';
  planaCard.style.borderTopColor = UNIT_BY_ID.PLANA.color;
  planaCard.innerHTML = `
    <h3><span class="dot" style="background:${UNIT_BY_ID.PLANA.color}"></span>Plana
      <span class="total-badge">${planaTotal} formando</span></h3>
    ${posRow('Mando', p.mando ? fmtPeople([p.mando], 'PLANA') : '<span class="empty-note">vacante</span>')}
    ${posRow('Guion', 'guion del Tabor + acompañante <span class="empty-note">(aparte de los números)</span>')}
    ${posRow('Oficiales (3)', fmtPeople(p.oficiales, 'PLANA'))}
    ${posRow('Suboficiales (3)', fmtPeople(p.suboficiales, 'PLANA'))}
    ${warnList(p.warnings)}`;
  wrap.appendChild(planaCard);

  for (const c of result.companies) {
    const u = UNIT_BY_ID[c.unit];
    const all = [c.mando, ...c.jsec, ...c.jpn, ...c.cabos, ...c.regs].filter(Boolean);
    const agg = all.filter((x) => x.origin !== c.unit).length;
    const card = document.createElement('div');
    card.className = 'result-card';
    card.style.borderTopColor = u.color;
    card.innerHTML = `
      <h3><span class="dot" style="background:${u.color}"></span>${u.name}
        <span class="total-badge">${all.length} formando${agg ? ` · ${agg} agreg.` : ''}</span></h3>
      ${posRow('Mando', c.mando ? fmtPeople([c.mando], c.unit) : '<span class="empty-note">vacante</span>')}
      ${posRow('Banderín', `de la propia compañía <span class="empty-note">(aparte de los números)</span>`)}
      ${posRow('Jefes de Sección (3)', fmtPeople(c.jsec, c.unit))}
      ${posRow('Tamaño', `<strong>${sizeLabel(c)}</strong>${c.pico ? ` <span class="empty-note">(${c.pico} de pico en la última fila)</span>` : ''}`)}
      ${posRow(`Jefes de Pelotón (${c.frente})`, fmtPeople(c.jpn, c.unit))}
      ${posRow(`Fila de cabos (${c.frente})`, fmtPeople(c.cabos, c.unit))}
      ${posRow(`Regulares (${c.regsSlots})`, fmtPeople(c.regs, c.unit))}
      ${warnList(c.warnings)}`;
    wrap.appendChild(card);
  }
}

function renderTransfers(result) {
  const wrap = $('#transfers-results');
  if (!result.transfers.length) {
    wrap.innerHTML = '<p class="empty-note">Nadie tiene que dar gente: todas las compañías se cubren solas.</p>';
    return;
  }
  const order = [...COMPANY_ORDER, 'PLANA'];
  const rows = [...result.transfers].sort((a, b) =>
    order.indexOf(a.from) - order.indexOf(b.from) ||
    order.indexOf(a.to) - order.indexOf(b.to) ||
    RANK_INDEX[a.rank] - RANK_INDEX[b.rank]);
  wrap.innerHTML = `<table class="simple">
    <thead><tr><th>Da</th><th>Empleo</th><th>Nº</th><th>Recibe</th></tr></thead>
    <tbody>${rows.map((t) => `<tr>
      <td>${unitTag(t.from)}</td>
      <td>${RANK_BY_ID[t.rank].label}</td>
      <td><strong>${t.count}</strong></td>
      <td>${unitTag(t.to)}</td>
    </tr>`).join('')}</tbody></table>`;
}

function renderLeftovers(result) {
  const wrap = $('#leftovers-results');
  const order = [...COMPANY_ORDER, 'PLANA'];
  const entries = order.filter((u) => result.leftovers[u]);
  if (!entries.length) {
    wrap.innerHTML = '<p class="empty-note">Todo el mundo forma.</p>';
    return;
  }
  wrap.innerHTML = `<table class="simple">
    <thead><tr><th>Unidad</th><th>Sin formar</th><th>Situación</th></tr></thead>
    <tbody>${entries.map((u) => {
      const detail = Object.entries(result.leftovers[u])
        .sort((a, b) => RANK_INDEX[a[0]] - RANK_INDEX[b[0]])
        .map(([r, n]) => `${n} ${RANK_BY_ID[r].short}`)
        .join(' · ');
      const forming = u === 'PLANA' || result.companies.some((c) => c.unit === u);
      return `<tr>
        <td>${unitTag(u)}</td>
        <td>${detail}</td>
        <td class="empty-note">${forming ? 'forma (excedente)' : 'no forma'}</td>
      </tr>`;
    }).join('')}</tbody></table>`;
}

function renderLegend() {
  const legend = $('#legend');
  legend.innerHTML =
    UNITS.map((u) =>
      `<span class="item"><span class="dot" style="background:${u.color}"></span>${u.name}</span>`
    ).join('') +
    `<span class="item"><span class="ring"></span>sube de puesto</span>
     <span class="item"><span class="hole"></span>hueco sin cubrir</span>`;
}

// ── Hoja de impresión: dibujo arriba y resumen compacto por unidad ────────

function psCard(unitId, badge, rows) {
  const u = UNIT_BY_ID[unitId];
  return `<div class="ps-card">
    <h4><span class="dot" style="background:${u.color}"></span>${u.name}
      <span class="muted">${badge}</span></h4>
    ${rows.map(([k, v]) => `<div class="ps-row"><b>${k}:</b> ${v}</div>`).join('')}
  </div>`;
}

// "9×8" si todas iguales; si no, "1ª 9×9 · 2ª 9×8 ...".
function headSize(result) {
  const labels = result.companies.map(sizeLabel);
  if (!labels.length) return '';
  if (labels.every((l) => l === labels[0])) return labels[0];
  return result.companies.map((c) => `${SHORT_NAME[c.unit]} ${sizeLabel(c)}`).join(' · ');
}

function buildPrintSheet(result) {
  const givesByUnit = {};
  for (const t of result.transfers) (givesByUnit[t.from] = givesByUnit[t.from] || []).push(t);
  const fmtGives = (u) => (givesByUnit[u] || [])
    .sort((a, b) => RANK_INDEX[a.rank] - RANK_INDEX[b.rank])
    .map((t) => `${t.count} ${RANK_BY_ID[t.rank].short} → ${SHORT_NAME[t.to]}`)
    .join(' · ');
  const fmtLeft = (u) => Object.entries(result.leftovers[u] || {})
    .sort((a, b) => RANK_INDEX[a[0]] - RANK_INDEX[b[0]])
    .map(([r, n]) => `${n} ${RANK_BY_ID[r].short}`)
    .join(' · ');
  const extraRows = (u) => {
    const rows = [];
    if (givesByUnit[u]) rows.push(['Da', fmtGives(u)]);
    if (result.leftovers[u]) rows.push(['Sin formar', fmtLeft(u)]);
    return rows;
  };

  const cards = [];
  const p = result.plana;
  const pTotal = [p.mando, ...p.oficiales, ...p.suboficiales].filter(Boolean).length;
  cards.push(psCard('PLANA', `${pTotal} formando`, [
    ['Mando', p.mando ? fmtPeople([p.mando], 'PLANA') : 'vacante'],
    ['Oficiales', fmtPeople(p.oficiales, 'PLANA')],
    ['Subof.', fmtPeople(p.suboficiales, 'PLANA')],
    ...extraRows('PLANA'),
  ]));
  for (const c of result.companies) {
    const all = [c.mando, ...c.jsec, ...c.jpn, ...c.cabos, ...c.regs].filter(Boolean);
    const agg = all.filter((x) => x.origin !== c.unit).length;
    cards.push(psCard(c.unit, `${sizeLabel(c)} · ${all.length} formando${agg ? ` · ${agg} agr.` : ''}`, [
      ['Mando', c.mando ? fmtPeople([c.mando], c.unit) : 'vacante'],
      ['JSec', fmtPeople(c.jsec, c.unit)],
      ['JPn', fmtPeople(c.jpn, c.unit)],
      ['Cabos', fmtPeople(c.cabos, c.unit)],
      ['Reg', fmtPeople(c.regs, c.unit)],
      ...extraRows(c.unit),
    ]));
  }
  for (const u of COMPANY_ORDER) {
    if (result.companies.some((c) => c.unit === u)) continue;
    const rows = extraRows(u);
    if (rows.length) cards.push(psCard(u, 'no forma', rows));
  }

  const sheet = $('#print-sheet');
  sheet.innerHTML = `
    <div class="ps-head">
      <span>FORMACIÓN ${headSize(result)}</span>
      <span class="date">${fileStamp()}</span>
    </div>
    <div class="ps-diagram"></div>
    <div class="ps-grid">${cards.join('')}</div>`;
  const svgClone = $('#diagram').cloneNode(true);
  svgClone.removeAttribute('id');
  svgClone.removeAttribute('width');
  svgClone.removeAttribute('height');
  sheet.querySelector('.ps-diagram').appendChild(svgClone);
}

function runAllocation() {
  if (!state.forming.length) {
    alert('Marca al menos una compañía que forme (paso 2).');
    showStep(1);
    return;
  }
  const frente = Math.floor(Number($('#frente').value));
  const fondo = Math.floor(Number($('#fondo').value));
  if (!(frente >= 1) || (state.mode === 'fixed' && !(fondo >= 2))) {
    alert('Revisa el frente (mínimo 1) y el fondo (mínimo 2).');
    return;
  }
  state.frente = frente;
  if (fondo >= 2) state.fondo = fondo;
  saveState();

  const result = state.mode === 'all'
    ? allocateAll({ counts: state.counts, forming: state.forming, frente })
    : allocate({
      counts: state.counts,
      forming: state.forming,
      frente,
      fondo: state.fondo,
      sizes: Object.fromEntries(state.forming.map((u) => [u, sizeOf(u)])),
    });

  $('#global-warnings').innerHTML = warnList(result.plana.warnings.length || result.companies.some((c) => c.warnings.length)
    ? ['Revisa los avisos marcados en cada compañía.']
    : []);
  renderCompanyCards(result);
  renderTransfers(result);
  renderLeftovers(result);
  renderLegend();
  renderDiagram($('#diagram'), result);
  buildPrintSheet(result);

  $('#wizard').classList.add('hidden');
  $('#results').classList.remove('hidden');
  window.scrollTo({ top: 0 });
}

// ── Arranque ──────────────────────────────────────────────────────────────

loadState();
buildUnitCards();
$('#frente').value = state.frente;
$('#fondo').value = state.fondo;

$('#btn-next').addEventListener('click', () => showStep(step + 1));
$('#btn-back').addEventListener('click', () => showStep(step - 1));
$('#btn-go').addEventListener('click', runAllocation);
document.querySelectorAll('.step-dot').forEach((d) =>
  d.addEventListener('click', () => showStep(Number(d.dataset.step))));
$('#frente').addEventListener('input', onCommonSizeInput);
$('#fondo').addEventListener('input', onCommonSizeInput);
document.querySelectorAll('input[name="size-mode"]').forEach((r) =>
  r.addEventListener('change', () => {
    if (!r.checked) return;
    state.mode = r.value;
    saveState();
    renderSizeStep();
  }));

$('#btn-edit').addEventListener('click', () => {
  $('#results').classList.add('hidden');
  $('#wizard').classList.remove('hidden');
  window.scrollTo({ top: 0 });
});
// "Formacion 23-10-2026": nombre del PDF al imprimir y del PNG descargado.
function fileStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}
$('#btn-png').addEventListener('click', () =>
  downloadPNG($('#diagram'), `Formacion ${fileStamp()}.png`));
$('#btn-print').addEventListener('click', () => {
  const dateEl = document.querySelector('#print-sheet .date');
  if (dateEl) dateEl.textContent = fileStamp();
  const prev = document.title;
  document.title = `Formacion ${fileStamp()}`;
  window.print();
  document.title = prev;
});
function applyStateToForm() {
  buildUnitCards();
  $('#frente').value = state.frente;
  $('#fondo').value = state.fondo;
  $('#results').classList.add('hidden');
  $('#wizard').classList.remove('hidden');
  showStep(0);
}

function resetAll() {
  state = freshState();
  saveState();
  applyStateToForm();
  setFileStatus('');
}

// ── Guardar / abrir archivo con los números ───────────────────────────────

function setFileStatus(msg, isError = false) {
  const el = $('#file-status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

async function saveToFile() {
  const data = {
    app: 'encuadre',
    version: 2,
    savedAt: new Date().toISOString(),
    counts: state.counts,
    forming: state.forming,
    frente: state.frente,
    fondo: state.fondo,
    mode: state.mode,
    sizes: state.sizes,
  };
  const text = JSON.stringify(data, null, 2);
  const name = `Encuadre ${fileStamp()}.json`;
  // Chrome/Edge: diálogo para elegir dónde guardar. Resto: descarga normal.
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'Números de encuadre', accept: { 'application/json': ['.json'] } }],
      });
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      setFileStatus(`Guardado en «${handle.name}».`);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      // si falla, se cae a la descarga normal
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setFileStatus(`Descargado como «${name}».`);
}

// Valida y limpia lo leído del archivo; lanza si no es un archivo de encuadre.
function parseSaved(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || typeof d.counts !== 'object' || d.counts === null)
    throw new Error('no es un archivo de encuadre');
  const next = freshState();
  for (const unit of UNITS) {
    const ranks = unit.id === 'PLANA' ? PLANA_RANKS : COMPANY_RANKS;
    const src = d.counts[unit.id];
    if (!src || typeof src !== 'object') continue;
    for (const r of ranks) {
      const n = clampInt(src[r], 0, 500);
      if (n > 0) (next.counts[unit.id] = next.counts[unit.id] || {})[r] = n;
    }
  }
  if (Array.isArray(d.forming)) next.forming = d.forming.filter((u) => COMPANY_ORDER.includes(u));
  if (Number(d.frente) >= 1) next.frente = clampInt(d.frente, 1, 30);
  if (Number(d.fondo) >= 2) next.fondo = clampInt(d.fondo, 2, 30);
  if (d.mode === 'all' || d.mode === 'fixed') next.mode = d.mode;
  if (d.sizes && typeof d.sizes === 'object') {
    for (const u of COMPANY_ORDER) {
      const s = d.sizes[u];
      if (s && Number(s.frente) >= 1 && Number(s.fondo) >= 2)
        next.sizes[u] = { frente: clampInt(s.frente, 1, 30), fondo: clampInt(s.fondo, 2, 30) };
    }
  }
  return next;
}

async function openFile(file) {
  try {
    state = parseSaved(await file.text());
    saveState();
    applyStateToForm();
    setFileStatus(`Cargado «${file.name}».`);
  } catch {
    setFileStatus(`No se ha podido abrir «${file.name}»: no es un archivo de encuadre válido.`, true);
  }
}

$('#btn-save').addEventListener('click', saveToFile);
$('#btn-save-results').addEventListener('click', saveToFile);
$('#btn-open').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) openFile(file);
  e.target.value = '';
});
$('#btn-reset').addEventListener('click', () => {
  if (confirm('¿Borrar todos los números metidos?')) resetAll();
});
$('#btn-finish').addEventListener('click', () => {
  if (confirm('¿Finalizar? Se borrarán todos los datos metidos.')) resetAll();
});

showStep(0);
