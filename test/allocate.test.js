import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateAll } from '../js/allocate.js';

// Plana justa: TCol de mando, 3 oficiales y 3 suboficiales propios.
const PLANA_OK = { TCOL: 1, CTE: 1, CAP: 1, TTE: 1, BDA: 1, SGTO1: 1, SGTO: 1 };

// Compañía exacta para una caja 9x8: 1 Cap, 3 Tte, 9 JPn (2 Sgto1 + 7 Sgto), 9 cabos, 54 reg.
const CIA_EXACTA = { CAP: 1, TTE: 3, SGTO1: 2, SGTO: 7, CABO: 9, REG: 54 };

function base(extra = {}) {
  return {
    counts: { PLANA: { ...PLANA_OK }, ...extra },
    forming: Object.keys(extra),
    frente: 9,
    fondo: 8,
  };
}

test('compañía exacta: sin avisos, sin transferencias, caja completa', () => {
  const r = allocate(base({ 1: { ...CIA_EXACTA } }));
  const c = r.companies[0];
  assert.equal(c.mando.rank, 'CAP');
  assert.equal(c.jsec.length, 3);
  assert.deepEqual(c.jsec.map((p) => p.rank), ['TTE', 'TTE', 'TTE']);
  assert.equal(c.jpn.length, 9);
  assert.equal(c.cabos.length, 9);
  assert.equal(c.regs.length, 54);
  assert.equal(c.warnings.length, 0);
  assert.equal(r.transfers.length, 0);
  assert.equal(r.plana.mando.rank, 'TCOL');
  assert.equal(r.plana.oficiales.length, 3);
  assert.equal(r.plana.suboficiales.length, 3);
  assert.equal(r.plana.warnings.length, 0);
});

test('excedente de compañía que forma cubre a otra que forma (ej. del Cabo 1º)', () => {
  // 1ª tiene 10 para JPn (1 Sgto1, 8 Sgto, 1 Cabo1): el Cabo 1º (más moderno) sobra.
  // 2ª tiene solo 8 JPn: recibe al Cabo 1º de la 1ª.
  const r = allocate(base({
    1: { ...CIA_EXACTA, SGTO1: 1, SGTO: 8, CABO1: 1 },
    2: { ...CIA_EXACTA, SGTO1: 1, SGTO: 7 }, // 8 JPn
  }));
  const c1 = r.companies.find((c) => c.unit === '1');
  const c2 = r.companies.find((c) => c.unit === '2');
  assert.equal(c1.jpn.filter((p) => p.rank === 'CABO1').length, 0); // el cabo 1º no forma con la 1ª
  assert.equal(c2.jpn.length, 9);
  assert.deepEqual(
    r.transfers.filter((t) => t.rank === 'CABO1'),
    [{ from: '1', to: '2', rank: 'CABO1', count: 1 }]
  );
});

test('las unidades que no forman dan a los más modernos primero', () => {
  // MAPO no forma: 2 Sgto1 y 2 Sgto. La 1ª necesita 2 JPn: recibe los 2 Sgto.
  const input = base({ 1: { ...CIA_EXACTA, SGTO1: 1, SGTO: 6 } }); // 7 JPn, faltan 2
  input.counts.MAPO = { SGTO1: 2, SGTO: 2 };
  const r2 = allocate(input);
  const c1 = r2.companies[0];
  assert.equal(c1.jpn.length, 9);
  assert.deepEqual(r2.transfers, [{ from: 'MAPO', to: '1', rank: 'SGTO', count: 2 }]);
  assert.deepEqual(r2.leftovers.MAPO, { SGTO1: 2 }); // los antiguos se quedan sin formar
});

test('orden de donantes 1-2-3-4-MAPO-SVS', () => {
  const input = base({ 3: { ...CIA_EXACTA, REG: 50 } }); // faltan 4 regulares
  input.counts['1'] = { REG: 2 };
  input.counts.SVS = { REG: 10 };
  const r = allocate(input);
  assert.deepEqual(r.transfers, [
    { from: '1', to: '3', rank: 'REG', count: 2 },
    { from: 'SVS', to: '3', rank: 'REG', count: 2 },
  ]);
  assert.deepEqual(r.leftovers.SVS, { REG: 8 });
});

test('los jefes de sección son tenientes siempre que los haya', () => {
  // La 1ª cubre sus JSec con 1 Tte, 1 Bda y 1 Sgto 1º propios, pero MAPO
  // (no forma) tiene un Tte: el Sgto 1º le cede el puesto y baja a JPn.
  const input = base({ 1: { ...CIA_EXACTA, TTE: 1, BDA: 1, SGTO1: 2, SGTO: 7 } });
  input.counts.MAPO = { TTE: 1 };
  const r = allocate(input);
  const c = r.companies[0];
  assert.deepEqual(c.jsec.map((p) => p.rank).sort(), ['BDA', 'TTE', 'TTE']);
  assert.ok(c.jsec.some((p) => p.rank === 'TTE' && p.origin === 'MAPO'));
  assert.ok(!c.jsec.some((p) => p.rank === 'SGTO1'));
  assert.equal(c.jpn.filter((p) => p.rank === 'SGTO1').length, 2); // el liberado vuelve a JPn
});

test('para JSec se prefiere un Bda agregado antes que un Sgto 1º agregado', () => {
  const input = base({ 1: { ...CIA_EXACTA, TTE: 1, SGTO1: 0, SGTO: 9 } }); // faltan 2 JSec
  input.counts['2'] = { SGTO1: 2 }; // donante anterior en el orden, pero más moderno
  input.counts.MAPO = { BDA: 2 };
  const r = allocate(input);
  const c = r.companies[0];
  assert.deepEqual(c.jsec.map((p) => p.rank).sort(), ['BDA', 'BDA', 'TTE']);
  assert.ok(c.jsec.every((p) => p.rank !== 'SGTO1'));
});

test('sin capitán propio: sube el teniente; nunca se agrega un capitán', () => {
  const input = base({ 1: { ...CIA_EXACTA, CAP: 0, TTE: 4 } });
  input.counts.MAPO = { CAP: 3 }; // capitanes disponibles fuera, pero no valen para mandar
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.mando.rank, 'TTE');
  assert.equal(c.mando.promoted, true);
  assert.equal(c.mando.origin, '1');
  assert.ok(!r.transfers.some((t) => t.rank === 'CAP' && t.to === '1'));
});

test('sin capitán ni teniente: mando vacante con aviso', () => {
  const input = base({ 1: { ...CIA_EXACTA, CAP: 0, TTE: 0, BDA: 3 } });
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.mando, null);
  assert.ok(c.warnings.some((w) => w.includes('vacante')));
  assert.equal(c.jsec.length, 3); // los brigadas cubren las secciones
});

test('subidas en cascada: sargento a jefe de sección y cabo a jefe de pelotón', () => {
  // Sin Tte/Bda/Sgto1 en ninguna parte: suben sargentos propios a JSec,
  // y los huecos de JPn los cubren cabos propios subidos.
  const input = {
    counts: {
      PLANA: { ...PLANA_OK },
      1: { CAP: 1, SGTO: 9, CABO: 12, REG: 60 },
    },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.jsec.length, 3);
  assert.ok(c.jsec.every((p) => p.rank === 'SGTO' && p.promoted && p.origin === '1'));
  assert.equal(c.jpn.length, 9); // 6 sgto + 3 cabos subidos
  assert.equal(c.jpn.filter((p) => p.rank === 'CABO' && p.promoted).length, 3);
  assert.equal(c.cabos.length, 9); // 9 cabos quedan tras subir 3... quedan 9 de 12
});

test('la fila de cabos se completa con regulares por la izquierda', () => {
  const input = base({ 1: { ...CIA_EXACTA, CABO: 4, REG: 60 } });
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.cabos.length, 9);
  assert.deepEqual(c.cabos.slice(0, 5).map((p) => p.rank), ['REG', 'REG', 'REG', 'REG', 'REG']);
  assert.deepEqual(c.cabos.slice(5).map((p) => p.rank), ['CABO', 'CABO', 'CABO', 'CABO']);
  assert.equal(c.regs.length, 54); // la caja sigue completa (60 - 5 adelantados - 1 sobrante)
});

test('cubrir la Plana es prioritario sobre las compañías', () => {
  // La Plana no tiene suboficiales; MAPO (no forma) tiene 1 único Sgto,
  // que también haría falta a la 1ª como JPn. Se lo lleva la Plana.
  const input = {
    counts: {
      PLANA: { TCOL: 1, CTE: 1, CAP: 1, TTE: 1, BDA: 1, SGTO1: 1 }, // falta 1 suboficial
      1: { ...CIA_EXACTA, SGTO: 6 }, // faltan JPn
      MAPO: { SGTO: 1 },
    },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  assert.equal(r.plana.suboficiales.length, 3);
  assert.ok(r.transfers.some((t) => t.from === 'MAPO' && t.to === 'PLANA' && t.rank === 'SGTO'));
  // La 1ª no recibe al sargento de MAPO: acaba subiendo un cabo propio a JPn.
  const c1 = r.companies[0];
  assert.ok(!r.transfers.some((t) => t.to === '1' && t.rank === 'SGTO'));
  assert.ok(c1.jpn.some((p) => p.rank === 'CABO' && p.promoted));
  assert.ok(c1.missing > 0); // y se queda corta en la caja
});

test('la Plana se cubre con compañías cuando su gente no llega', () => {
  const input = {
    counts: {
      PLANA: { CTE: 1 }, // solo el mando
      1: { ...CIA_EXACTA, TTE: 6, BDA: 2, SGTO1: 4, SGTO: 7 },
    },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  assert.equal(r.plana.mando.rank, 'CTE');
  assert.equal(r.plana.oficiales.length, 3);
  assert.ok(r.plana.oficiales.every((p) => p.origin === '1' && p.rank === 'TTE'));
  assert.equal(r.plana.suboficiales.length, 3);
});

test('caja incompleta: aviso con cuántos faltan', () => {
  const input = {
    counts: { PLANA: { ...PLANA_OK }, 1: { ...CIA_EXACTA, REG: 40 } },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.missing, 14);
  assert.ok(c.warnings.some((w) => w.includes('Faltan 14')));
});

test('el fondo incluye las filas de JPn y cabos (9x8 = caja de 72)', () => {
  const r = allocate(base({ 1: { ...CIA_EXACTA } }));
  const c = r.companies[0];
  assert.equal(c.jpn.length + c.cabos.length + c.regs.length, 72);
});

test('cabos sobrantes propios cubren huecos de regulares en su compañía', () => {
  // 1ª: 11 cabos (sobran 2) y 52 regulares (faltan 2).
  const r = allocate(base({ 1: { ...CIA_EXACTA, CABO: 11, REG: 52 } }));
  const c = r.companies[0];
  assert.equal(c.regs.length, 54);
  assert.equal(c.regs.filter((p) => p.rank === 'CABO' && p.origin === '1').length, 2);
  assert.equal(c.missing, 0);
  assert.equal(r.leftovers['1'], undefined);
});

test('cabos de otra unidad cubren huecos de regulares solo tras agotar regulares', () => {
  // 1ª: faltan 5 regulares. MAPO (no forma) tiene 2 regulares y 4 cabos.
  const input = base({ 1: { ...CIA_EXACTA, REG: 49 } });
  input.counts.MAPO = { CABO: 4, REG: 2 };
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.regs.length, 54);
  assert.equal(c.regs.filter((p) => p.origin === 'MAPO' && p.rank === 'REG').length, 2);
  assert.equal(c.regs.filter((p) => p.origin === 'MAPO' && p.rank === 'CABO').length, 3);
  assert.deepEqual(r.leftovers.MAPO, { CABO: 1 });
});

test('cabos sobrantes de una compañía que forma pasan a otra con huecos', () => {
  const r = allocate(base({
    1: { ...CIA_EXACTA, CABO: 12 },        // sobran 3 cabos
    2: { ...CIA_EXACTA, REG: 52 },         // faltan 2 regulares
  }));
  const c1 = r.companies.find((c) => c.unit === '1');
  const c2 = r.companies.find((c) => c.unit === '2');
  assert.equal(c1.missing, 0);
  assert.equal(c2.missing, 0);
  assert.equal(c2.regs.filter((p) => p.rank === 'CABO' && p.origin === '1').length, 2);
  assert.deepEqual(r.leftovers['1'], { CABO: 1 });
});

test('regulares y luego cabos de la Plana cubren los huecos que queden', () => {
  const input = base({ 1: { ...CIA_EXACTA, REG: 50 } }); // faltan 4
  input.counts.PLANA = { ...PLANA_OK, REG: 2, CABO: 5 };
  const r = allocate(input);
  const c = r.companies[0];
  assert.equal(c.missing, 0);
  assert.deepEqual(
    r.transfers.filter((t) => t.from === 'PLANA'),
    [{ from: 'PLANA', to: '1', rank: 'REG', count: 2 }, { from: 'PLANA', to: '1', rank: 'CABO', count: 2 }]
  );
  assert.deepEqual(r.leftovers.PLANA, { CABO: 3 });
});

test('tamaño distinto por compañía', () => {
  const r = allocate({
    counts: { PLANA: { ...PLANA_OK }, 1: { ...CIA_EXACTA }, 2: { ...CIA_EXACTA } },
    forming: ['1', '2'],
    sizes: { 1: { frente: 9, fondo: 9 }, 2: { frente: 9, fondo: 8 } },
  });
  const [c1, c2] = r.companies;
  assert.equal(c1.fondo, 9);
  assert.equal(c1.regsSlots, 63);
  assert.equal(c1.regs.length, 54 + 9 - 9); // tira de lo que haya: 54 regs
  assert.equal(c2.regsSlots, 54);
  assert.equal(c2.regs.length, 54);
});

test('forma todo el mundo: reparto equitativo con pico a las primeras', () => {
  // 4 compañías exactas a 9x8 (63 cabos+regs cada una) + 6 regulares de MAPO.
  const input = {
    counts: {
      PLANA: { ...PLANA_OK },
      1: { ...CIA_EXACTA }, 2: { ...CIA_EXACTA }, 3: { ...CIA_EXACTA }, 4: { ...CIA_EXACTA },
      MAPO: { REG: 6 },
    },
    forming: ['1', '2', '3', '4'],
    frente: 9,
  };
  const r = allocateAll(input);
  assert.deepEqual(r.companies.map((c) => [c.fondo, c.pico]), [[8, 2], [8, 2], [8, 1], [8, 1]]);
  assert.ok(r.companies.every((c) => c.missing === 0));
  assert.equal(r.leftovers.MAPO, undefined);
});

test('forma todo el mundo: sube o baja el fondo según la gente', () => {
  const input = {
    counts: {
      PLANA: { ...PLANA_OK, REG: 3 },
      1: { ...CIA_EXACTA, REG: 70 }, 2: { ...CIA_EXACTA, REG: 30 },
    },
    forming: ['1', '2'],
    frente: 9,
  };
  // 121 en total → 9×7 (54) cada una; sobran 13: 1 fila más a la 1ª y 4 de pico a la 2ª.
  const r = allocateAll(input);
  assert.deepEqual(r.companies.map((c) => [c.fondo, c.pico]), [[8, 0], [7, 4]]);
  assert.ok(r.companies.every((c) => c.missing === 0));
  assert.deepEqual(r.leftovers, {});
});

test('forma todo el mundo: filas completas con gente de compañías, la Plana en el pico', () => {
  // Compañías: 4×63 = 252 justos para 9×8. La Plana tiene 6 regulares.
  // La 4ª va corta (60 reg) y MAPO aporta 3: todos los cuadros completos con compañías.
  const input = {
    counts: {
      PLANA: { ...PLANA_OK, REG: 6 },
      1: { ...CIA_EXACTA }, 2: { ...CIA_EXACTA }, 3: { ...CIA_EXACTA },
      4: { ...CIA_EXACTA, REG: 51 },
      MAPO: { REG: 3 },
    },
    forming: ['1', '2', '3', '4'],
    frente: 9,
  };
  const r = allocateAll(input);
  assert.deepEqual(r.companies.map((c) => [c.fondo, c.pico]), [[8, 2], [8, 2], [8, 1], [8, 1]]);
  for (const c of r.companies) {
    assert.equal(c.missing, 0);
    assert.ok(c.regs.slice(0, c.boxSlots).every((p) => p.origin !== 'PLANA'), `${c.unit}: Plana dentro del cuadro`);
    assert.ok(c.regs.slice(c.boxSlots).every((p) => p.origin === 'PLANA'));
  }
  assert.deepEqual(r.leftovers, {});
});

test('picos: lo que sobra de las compañías va al final, tras llenar todos los cuadros', () => {
  // 1ª tiene 5 regulares de más; la 2ª, 3 de menos. Tamaño 9×8 +1 cada una.
  const r = allocate({
    counts: { PLANA: { ...PLANA_OK }, 1: { ...CIA_EXACTA, REG: 59 }, 2: { ...CIA_EXACTA, REG: 51 } },
    forming: ['1', '2'],
    sizes: { 1: { frente: 9, fondo: 8, pico: 1 }, 2: { frente: 9, fondo: 8, pico: 1 } },
  });
  const [c1, c2] = r.companies;
  assert.equal(c2.regs.slice(0, 54).filter((p) => p.origin === '1').length, 3); // cuadro de la 2ª completo
  assert.equal(c1.regs.length, 55);
  assert.equal(c2.regs.length, 55);
  assert.equal(c1.missing + c2.missing, 0);
});

test('forma todo el mundo: la fila extra se llena tras los cuadros, la Plana al final', () => {
  // Compañías: 3×63 justos (9×8) + 4 regulares de la 4ª, que no forma. Plana: 5 regulares.
  // 4 + 5 = 9: una fila más para la 1ª, con los de la 4ª y detrás los de la Plana.
  const input = {
    counts: {
      PLANA: { ...PLANA_OK, REG: 5 },
      1: { ...CIA_EXACTA }, 2: { ...CIA_EXACTA }, 3: { ...CIA_EXACTA },
      4: { REG: 4 },
    },
    forming: ['1', '2', '3'],
    frente: 9,
  };
  const r = allocateAll(input);
  const pico = (c) => c.regs.slice(c.boxSlots).map((p) => p.origin);
  assert.deepEqual(r.companies.map((c) => [c.fondo, c.pico]), [[9, 0], [8, 0], [8, 0]]);
  assert.deepEqual(r.companies[0].regs.slice(54).map((p) => p.origin),
    ['4', '4', '4', '4', 'PLANA', 'PLANA', 'PLANA', 'PLANA', 'PLANA']);
  for (const c of r.companies) {
    assert.equal(c.missing, 0);
    assert.ok(c.regs.slice(0, 54).every((p) => p.origin !== 'PLANA'));
  }
  assert.deepEqual(r.leftovers, {});
});

test('oficiales de la Plana: capitanes sobrantes antes que tenientes; el Tte va a JSec', () => {
  // Plana: TCol de mando y 2 Cap. La 4ª (no forma) tiene 1 Cap y 1 Tte.
  // La 1ª tiene 2 Tte: le falta un JSec y SVS tiene un Sgto 1º.
  const input = {
    counts: {
      PLANA: { TCOL: 1, CAP: 2, BDA: 1, SGTO1: 1, SGTO: 1 },
      1: { ...CIA_EXACTA, TTE: 2 },
      4: { CAP: 1, TTE: 1 },
      SVS: { SGTO1: 1 },
    },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  assert.deepEqual(r.plana.oficiales.map((p) => `${p.rank}-${p.origin}`).sort(), ['CAP-4', 'CAP-PLANA', 'CAP-PLANA']);
  const c = r.companies[0];
  assert.deepEqual(c.jsec.map((p) => `${p.rank}-${p.origin}`).sort(), ['TTE-1', 'TTE-1', 'TTE-4']);
  assert.deepEqual(r.leftovers.SVS, { SGTO1: 1 });
});

test('los tenientes que sobran en la Plana pasan a jefes de sección', () => {
  const input = {
    counts: {
      PLANA: { ...PLANA_OK, TTE: 2 }, // oficiales: Cte, Cap y un Tte; sobra 1 Tte
      1: { ...CIA_EXACTA, TTE: 2, SGTO1: 3 }, // el Sgto 1º de JSec cede el puesto
    },
    forming: ['1'],
    frente: 9,
    fondo: 8,
  };
  const r = allocate(input);
  const c = r.companies[0];
  assert.deepEqual(c.jsec.map((p) => `${p.rank}-${p.origin}`).sort(), ['TTE-1', 'TTE-1', 'TTE-PLANA']);
});

test('una compañía forma con su gente: su regular sobrante va a su fila de cabos antes que cabos agregados', () => {
  // 3ª: 55 regulares (sobra 1) y solo 5 cabos. SVS (no forma) tiene 4 cabos.
  const input = base({ 1: { ...CIA_EXACTA, REG: 53 }, 3: { ...CIA_EXACTA, CABO: 5, REG: 55 } });
  input.counts.SVS = { CABO: 4 };
  const r = allocate(input);
  const c3 = r.companies.find((c) => c.unit === '3');
  const c1 = r.companies.find((c) => c.unit === '1');
  assert.equal(c3.cabos.length, 9);
  assert.equal(c3.cabos.filter((p) => p.origin === '3').length, 6); // 5 cabos + 1 regular propio
  assert.equal(c3.cabos[0].rank, 'REG');
  assert.equal(c3.cabos.filter((p) => p.origin === 'SVS').length, 3);
  assert.ok(!c1.regs.some((p) => p.origin === '3')); // el regular de la 3ª no se va a la 1ª
});

test('forma todo el mundo: lo que sobra hace filas completas en orden y el resto va de pico al resto', () => {
  // Compañías: 4×63 (9×8) + 22 regulares de MAPO (no forma): 2 filas más (1ª y 2ª)
  // y 4 de pico repartidos entre la 3ª y la 4ª.
  const input = {
    counts: {
      PLANA: { ...PLANA_OK },
      1: { ...CIA_EXACTA }, 2: { ...CIA_EXACTA }, 3: { ...CIA_EXACTA }, 4: { ...CIA_EXACTA },
      MAPO: { REG: 22 },
    },
    forming: ['1', '2', '3', '4'],
    frente: 9,
  };
  const r = allocateAll(input);
  assert.deepEqual(r.companies.map((c) => [c.fondo, c.pico]), [[9, 0], [9, 0], [8, 2], [8, 2]]);
  assert.ok(r.companies.every((c) => c.missing === 0));
  assert.deepEqual(r.leftovers, {});
});
