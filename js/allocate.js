// Motor de encuadre. Funciones puras, sin DOM: se testea con node --test.
//
// Reglas:
//  - La gente propia siempre forma con su compañía; los agregados se suman.
//  - Dentro de la compañía que forma, los puestos se cubren por antigüedad
//    (empleo más alto primero); el excedente más moderno pasa al pool.
//  - Los donantes dan a los más modernos primero.
//  - Orden para dar y para recibir: 1 → 2 → 3 → 4 → MAPO → SVS.
//  - Cubrir la Plana (mando + 3 oficiales + 3 suboficiales) es la primera
//    prioridad del reparto de agregados. En la fila de oficiales de la Plana
//    van Cte y Cap (propios y luego sobrantes de otras unidades) antes que
//    ningún Tte: los tenientes se guardan para jefes de sección.
//  - Jefes de sección: tenientes siempre que los haya en alguna parte
//    (también los que sobren de la Plana).
//  - Cada compañía forma primero con su gente: sus regulares sobrantes van a
//    su fila de cabos antes que ningún cabo agregado.
//  - El mando de una compañía es siempre propio (Cap; si no, sube un Tte).
//  - El fondo incluye la fila de jefes de pelotón y la de cabos:
//    caja = frente × fondo = JPn (frente) + cabos (frente) + regulares ((fondo-2)·frente).
//  - Cada compañía puede tener su propio frente × fondo, más un "pico" de
//    regulares en una fila final incompleta. Las filas completas se llenan
//    antes que ningún pico, y solo con gente de las compañías; el pico es lo
//    que sobra, y la Plana entra la última.
//  - Huecos de regulares que sigan vacíos tras poner a todos los regulares:
//    se cubren con cabos sobrantes (primero los propios, luego los del pool)
//    y, por último, con los regulares y cabos sobrantes de la Plana.

import { COMPANY_ORDER, RANKS, RANK_INDEX } from './data.js';

const ALL_UNITS = [...COMPANY_ORDER, 'PLANA'];

const modernFirst = (ranks) => [...ranks].sort((a, b) => RANK_INDEX[b] - RANK_INDEX[a]);

function normSize(s, frente, fondo) {
  const f = Math.max(1, Math.floor(Number(s?.frente ?? frente) || 1));
  const d = Math.max(2, Math.floor(Number(s?.fondo ?? fondo) || 2));
  const pico = Math.max(0, Math.floor(Number(s?.pico) || 0));
  // Modo "forma todo el mundo": filas de regulares que se llenan primero
  // (las demás, fila extra y pico, después) y plazas del final para la Plana.
  const boxRows = Math.min(d - 2, Math.max(0, Math.floor(Number(s?.boxRows ?? d - 2))));
  const picoPlana = Math.min((d - 2) * f + pico, Math.max(0, Math.floor(Number(s?.picoPlana) || 0)));
  return { frente: f, fondo: d, pico, boxRows, picoPlana };
}

export const sizeLabel = ({ frente, fondo, pico }) =>
  `${frente}×${fondo}` + (pico ? ` +${pico}` : '');

// sizes: { unidad: { frente, fondo, pico? } } opcional; si falta, frente × fondo comunes.
export function allocate({ counts, forming, frente = 9, fondo = 8, sizes = {} }) {
  frente = Math.max(1, Math.floor(frente));
  fondo = Math.max(2, Math.floor(fondo));
  const formingOrdered = COMPANY_ORDER.filter((u) => forming.includes(u));

  // Disponibles por unidad y empleo.
  const avail = {};
  for (const u of ALL_UNITS) {
    avail[u] = {};
    for (const r of RANKS) {
      const n = counts[u] && counts[u][r.id];
      avail[u][r.id] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
  }

  const transfers = []; // {from, to, rank, count}
  function recordTransfer(from, to, rank) {
    const t = transfers.find((t) => t.from === from && t.to === to && t.rank === rank);
    if (t) t.count++;
    else transfers.push({ from, to, rank, count: 1 });
  }

  function takeOwn(unit, rank) {
    if (avail[unit][rank] > 0) {
      avail[unit][rank]--;
      return { rank, origin: unit };
    }
    return null;
  }

  // Cubre con gente propia por orden de antigüedad (prefs de más antiguo a más moderno).
  function fillOwn(unit, out, slots, prefs) {
    for (const rank of prefs) {
      while (out.length < slots) {
        const p = takeOwn(unit, rank);
        if (!p) break;
        out.push(p);
      }
    }
  }

  // Toma 1 persona del pool: donantes en orden 1-2-3-4-MAPO-SVS,
  // y dentro de cada donante los más modernos primero.
  function takePool(toUnit, eligible, donors = COMPANY_ORDER) {
    const ranks = modernFirst(eligible);
    for (const donor of donors) {
      if (donor === toUnit) continue;
      for (const rank of ranks) {
        if (avail[donor][rank] > 0) {
          avail[donor][rank]--;
          recordTransfer(donor, toUnit, rank);
          return { rank, origin: donor };
        }
      }
    }
    return null;
  }

  function fillFromPool(toUnit, out, slots, eligible) {
    while (out.length < slots) {
      const p = takePool(toUnit, eligible);
      if (!p) break;
      out.push(p);
    }
  }

  // Como fillFromPool, pero respetando la preferencia del puesto: se agota
  // cada empleo (en el orden dado) en todos los donantes antes de pasar al
  // siguiente. Para jefes de sección: todos los Tte disponibles antes que
  // ningún Bda, y estos antes que ningún Sgto 1º.
  function fillFromPoolByPreference(toUnit, out, slots, eligible, donorsFor = () => COMPANY_ORDER) {
    for (const rank of eligible) {
      for (const donor of donorsFor(rank)) {
        if (donor === toUnit) continue;
        while (out.length < slots && avail[donor][rank] > 0) {
          avail[donor][rank]--;
          recordTransfer(donor, toUnit, rank);
          out.push({ rank, origin: donor });
        }
      }
    }
  }

  // ── Plana: cubrir con gente propia ─────────────────────────────────────
  const plana = { unit: 'PLANA', mando: null, oficiales: [], suboficiales: [], warnings: [] };
  plana.mando = takeOwn('PLANA', 'TCOL') || takeOwn('PLANA', 'CTE');
  if (!plana.mando) plana.warnings.push('La Plana no tiene TCol ni Cte: el mando queda vacante.');
  fillOwn('PLANA', plana.oficiales, 3, ['CTE', 'CAP']); // los Tte, solo si no hay Cap
  fillOwn('PLANA', plana.suboficiales, 3, ['BDA', 'SGTO1', 'SGTO']);

  // ── Compañías que forman: cubrir con gente propia ──────────────────────
  const companies = formingOrdered.map((u) => {
    const size = normSize(sizes[u], frente, fondo);
    const c = {
      unit: u, ...size,
      boxSlots: size.boxRows * size.frente,                     // filas que se llenan primero
      regsSlots: (size.fondo - 2) * size.frente + size.pico,    // + pico
      compSlots: (size.fondo - 2) * size.frente + size.pico - size.picoPlana, // sin la parte de la Plana
      mando: null, jsec: [], jpn: [], cabos: [], regs: [], warnings: [], missing: 0,
    };
    c.mando = takeOwn(u, 'CAP');
    if (!c.mando) {
      const t = takeOwn(u, 'TTE');
      if (t) {
        t.promoted = true;
        c.mando = t;
        c.warnings.push('Sin capitán propio: manda un teniente de la compañía.');
      } else {
        c.warnings.push('Sin capitán ni teniente propios: el mando queda vacante (no se agregan capitanes a las compañías).');
      }
    }
    fillOwn(u, c.jsec, 3, ['TTE', 'BDA', 'SGTO1']);
    fillOwn(u, c.jpn, c.frente, ['SGTO1', 'SGTO', 'CABO1']);
    fillOwn(u, c.cabos, c.frente, ['CABO']);
    fillOwn(u, c.regs, c.boxSlots, ['REG']);
    fillOwn(u, c.cabos, c.frente, ['REG']); // sus regulares sobrantes, a su fila de cabos
    return c;
  });

  // ── Reparto del pool: la Plana primero ─────────────────────────────────
  fillFromPoolByPreference('PLANA', plana.oficiales, 3, ['CTE', 'CAP']);
  fillOwn('PLANA', plana.oficiales, 3, ['TTE']);
  fillFromPool('PLANA', plana.oficiales, 3, ['TTE']);
  fillFromPool('PLANA', plana.suboficiales, 3, ['BDA', 'SGTO1', 'SGTO']);
  if (plana.oficiales.length < 3)
    plana.warnings.push(`Faltan ${3 - plana.oficiales.length} oficial(es) para la fila de oficiales de la Plana.`);
  if (plana.suboficiales.length < 3)
    plana.warnings.push(`Faltan ${3 - plana.suboficiales.length} suboficial(es) para la fila de suboficiales de la Plana.`);

  // Después, las compañías por orden de recepción. Para jefes de sección
  // también valen los tenientes que le sobren a la Plana.
  const TTE_DONORS = [...COMPANY_ORDER, 'PLANA'];
  const jsecDonors = (rank) => (rank === 'TTE' ? TTE_DONORS : COMPANY_ORDER);
  for (const c of companies) {
    // Jefes de sección: siempre que haya tenientes, son ellos. Un Sgto 1º
    // propio solo se queda de JSec si no quedan tenientes en ninguna parte;
    // si llega un Tte agregado, el Sgto 1º baja (a JPn propio si hay hueco).
    while (true) {
      const i = c.jsec.findIndex((p) => p.rank === 'SGTO1');
      if (i < 0) break;
      const tte = takePool(c.unit, ['TTE'], TTE_DONORS);
      if (!tte) break;
      const out = c.jsec.splice(i, 1, tte)[0];
      avail[out.origin][out.rank]++;
    }
    fillFromPoolByPreference(c.unit, c.jsec, 3, ['TTE', 'BDA', 'SGTO1'], jsecDonors);
    // Recolocar en JPn al Sgto 1º propio que haya podido quedar liberado.
    fillOwn(c.unit, c.jpn, c.frente, ['SGTO1', 'SGTO', 'CABO1']);
    fillFromPool(c.unit, c.jpn, c.frente, ['SGTO1', 'SGTO', 'CABO1']);
    fillFromPool(c.unit, c.cabos, c.frente, ['CABO']);
    fillFromPool(c.unit, c.regs, c.boxSlots, ['REG']);
  }

  // ── Subidas de empleo cuando ni el pool llega ──────────────────────────
  for (const c of companies) {
    const frente = c.frente;
    // Jefes de sección: sube un sargento propio.
    while (c.jsec.length < 3) {
      let p = takeOwn(c.unit, 'SGTO');
      if (!p) {
        const i = c.jpn.findIndex((x) => x.origin === c.unit && x.rank === 'SGTO');
        if (i >= 0) p = c.jpn.splice(i, 1)[0];
      }
      if (!p) break;
      p.promoted = true;
      c.jsec.push(p);
      c.warnings.push('Un sargento propio sube a jefe de sección.');
    }
    if (c.jsec.length < 3) c.warnings.push(`Faltan ${3 - c.jsec.length} jefe(s) de sección.`);

    // Jefes de pelotón: sube un cabo propio.
    while (c.jpn.length < frente) {
      let p = takeOwn(c.unit, 'CABO');
      if (!p) {
        const i = c.cabos.findIndex((x) => x.origin === c.unit && x.rank === 'CABO');
        if (i >= 0) p = c.cabos.splice(i, 1)[0];
      }
      if (!p) break;
      p.promoted = true;
      c.jpn.push(p);
      c.warnings.push('Un cabo propio sube a jefe de pelotón.');
    }
    if (c.jpn.length < frente) c.warnings.push(`Faltan ${frente - c.jpn.length} jefe(s) de pelotón.`);

    // Fila de cabos: los huecos los ocupan regulares, en las posiciones más a la izquierda.
    const regFill = [];
    while (c.cabos.length + regFill.length < frente) {
      let p = takeOwn(c.unit, 'REG') || takePool(c.unit, ['REG']);
      if (!p && c.regs.length > 0) p = c.regs.pop(); // se adelanta un regular de la caja
      if (!p) break;
      regFill.push(p);
    }
    c.cabos = [...regFill, ...c.cabos];

    // Rellenar la caja de regulares con lo que quede en el pool.
    fillFromPool(c.unit, c.regs, c.boxSlots, ['REG']);
  }

  // ── Huecos de regulares que siguen vacíos: cabos sobrantes ─────────────
  // Ya no quedan regulares en ninguna compañía. Primero los cabos sobrantes
  // de la propia compañía; después los del pool (1-2-3-4-MAPO-SVS).
  for (const c of companies) fillOwn(c.unit, c.regs, c.boxSlots, ['CABO']);
  for (const c of companies) fillFromPool(c.unit, c.regs, c.boxSlots, ['CABO']);

  // ── Picos: lo que sobra de las compañías, cuando las filas completas ya
  // están llenas (regulares antes que cabos, propios antes que del pool).
  for (const c of companies) fillOwn(c.unit, c.regs, c.compSlots, ['REG']);
  for (const c of companies) fillFromPool(c.unit, c.regs, c.compSlots, ['REG']);
  for (const c of companies) fillOwn(c.unit, c.regs, c.compSlots, ['CABO']);
  for (const c of companies) fillFromPool(c.unit, c.regs, c.compSlots, ['CABO']);

  // ── Por último, regulares y cabos sobrantes de la Plana ────────────────
  function takePlana(toUnit) {
    for (const rank of ['REG', 'CABO']) {
      if (avail.PLANA[rank] > 0) {
        avail.PLANA[rank]--;
        recordTransfer('PLANA', toUnit, rank);
        return { rank, origin: 'PLANA' };
      }
    }
    return null;
  }
  for (const c of companies) {
    while (c.cabos.length < c.frente) {
      const p = takePlana(c.unit);
      if (!p) break;
      if (p.rank === 'REG') c.cabos.unshift(p); // los regulares, por la izquierda
      else c.cabos.push(p);
    }
    while (c.regs.length < c.regsSlots) {
      const p = takePlana(c.unit);
      if (!p) break;
      c.regs.push(p);
    }
  }

  for (const c of companies) {
    // Fila de cabos: los regulares, por la izquierda.
    c.cabos.sort((a, b) => (a.rank === 'REG' ? 0 : 1) - (b.rank === 'REG' ? 0 : 1));
    c.missing =
      (c.frente - c.jpn.length) + (c.frente - c.cabos.length) + (c.regsSlots - c.regs.length);
    if (c.missing > 0)
      c.warnings.push(`Faltan ${c.missing} persona(s) para completar la caja de ${sizeLabel(c)}.`);
  }

  // ── Sin formar: lo que queda disponible en cada unidad ─────────────────
  const leftovers = {};
  for (const u of ALL_UNITS) {
    const rest = {};
    for (const r of RANKS) if (avail[u][r.id] > 0) rest[r.id] = avail[u][r.id];
    if (Object.keys(rest).length) leftovers[u] = rest;
  }

  return { plana, companies, transfers, leftovers, frente, fondo };
}

// Modo "forma todo el mundo": todos los cabos y regulares forman, repartidos
// a partes iguales entre las compañías que forman, con el frente dado. El
// fondo sale de contar a todos: todas las compañías al mínimo que da; con lo
// que sobra, una fila completa más a las compañías en orden (1ª, 2ª...)
// mientras dé; lo que no llega a fila completa va de pico repartido entre las
// compañías sin fila extra. La gente de compañías llena primero los cuadros
// mínimos; la fila extra y los picos se llenan después, y la Plana la última
// (primero en los picos, luego al final de las filas extra).
export function allocateAll({ counts, forming, frente = 9 }) {
  frente = Math.max(1, Math.floor(frente));
  const formingOrdered = COMPANY_ORDER.filter((u) => forming.includes(u));
  const n = formingOrdered.length;
  if (!n) return allocate({ counts, forming, frente, fondo: 2 });

  // 1ª pasada con cajas enormes: cuántos cabos + regulares acaban formando
  // en filas de cabos y regulares (descontados los cabos que suben a JPn).
  let total = 0;
  for (const u of ALL_UNITS)
    for (const r of ['CABO', 'REG']) total += Math.max(0, Math.floor(Number(counts[u]?.[r]) || 0));
  const huge = 2 + Math.ceil(total / frente) + 1;
  const probe = allocate({ counts, forming, frente, fondo: huge });
  const people = probe.companies.flatMap((c) => [...c.cabos, ...c.regs]);
  const placed = people.length;
  const fromCompanies = people.filter((p) => p.origin !== 'PLANA').length;

  // 2ª pasada con el tamaño justo de cada compañía.
  const rows = Math.floor(placed / (n * frente));  // fila de cabos + filas de regulares
  const fromPlana = placed - fromCompanies;
  const share = (total, i, k = n) => (k > 0 ? Math.floor(total / k) + (i < total % k ? 1 : 0) : 0);
  const left = placed - n * rows * frente;           // < n·frente
  const extraRows = Math.floor(left / frente);       // compañías con una fila más
  const rest = left - extraRows * frente;            // pico
  const planaInPico = Math.min(fromPlana, rest);
  const planaInExtra = Math.min(fromPlana - planaInPico, extraRows * frente);
  const sizes = {};
  formingOrdered.forEach((u, i) => {
    if (rows < 1) {
      sizes[u] = { frente, fondo: 2, pico: 0 };
      return;
    }
    if (i < extraRows) {
      sizes[u] = {
        frente, fondo: 2 + rows, pico: 0,
        boxRows: rows - 1,                             // la fila extra se llena después
        picoPlana: share(planaInExtra, i, extraRows),
      };
    } else {
      const j = i - extraRows;
      sizes[u] = {
        frente, fondo: 1 + rows, pico: share(rest, j, n - extraRows),
        picoPlana: share(planaInPico, j, n - extraRows),
      };
    }
  });
  return { ...allocate({ counts, forming, frente, fondo: 2, sizes }), mode: 'all' };
}

// Resumen empleo × origen de una compañía encuadrada (incluye mando y jefes).
export function companyComposition(c) {
  const people = [c.mando, ...c.jsec, ...c.jpn, ...c.cabos, ...c.regs].filter(Boolean);
  const byRank = {}; // rank -> origin -> count
  for (const p of people) {
    byRank[p.rank] = byRank[p.rank] || {};
    byRank[p.rank][p.origin] = (byRank[p.rank][p.origin] || 0) + 1;
  }
  return { byRank, total: people.length };
}

export function planaComposition(p) {
  const people = [p.mando, ...p.oficiales, ...p.suboficiales].filter(Boolean);
  const byRank = {};
  for (const x of people) {
    byRank[x.rank] = byRank[x.rank] || {};
    byRank[x.rank][x.origin] = (byRank[x.rank][x.origin] || 0) + 1;
  }
  return { byRank, total: people.length };
}
