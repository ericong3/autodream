import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const out = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/tallyOut.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const T = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const line = (id, date, cents, text = 'DUITNOW TRSF DR', who) => ({ id, date, cents, text, who });
const pay = (id, carId, plate, cents, what = 'Repair', extra = {}) => ({ id, carId, plate, car: 'Car', what, to: 'Shop', cents, date: '2026-06-20', ...extra });
const ans = (id, lineId, kind, bills = [], extra = {}) => ({ id, lineId, kind, bills, adds: [], overCents: 0, group: null, note: null, why: null, by: 'Eric', at: '2026-12-15', ...extra });
const plateMap = { QAB1234: 'c1', QCD5678: 'c2' };
const carOf = (p) => plateMap[p.toUpperCase().replace(/[^A-Z0-9]/g, '')];

test('months from Dec 2025; queue = lines of the month not answered yet, in order', () => {
  assert.deepEqual(T.outMonths('2026-02-03'), ['2025-12', '2026-01', '2026-02']);
  const ls = [line('a', '2026-07-03', 100), line('b', '2026-07-05', 200), line('c', '2026-08-01', 300)];
  assert.deepEqual(T.outQueue(ls, new Set(['a']), '2026-07').map((l) => l.id), ['b']);
});

test('a bill used by one answer has less room for the next', () => {
  const p = pay('p1', 'c1', 'QAB 1234', 98000);
  const used = T.usedCents([ans('x', 'L1', 'car', [{ id: 'p1', cents: 90000 }]), ans('y', 'L2', 'general', [], { group: 'Rent' })]);
  assert.equal(T.roomOf(p, used), 8000);
  // Ticking takes what is left, but not more than the line still needs.
  assert.equal(T.tickCents(p, used, 5000, 0), 5000);
  assert.equal(T.tickCents(p, new Map(), 243000, 120000), 98000);
});

test('adding up: bills + bills to add + to get back must equal the bank line exactly', () => {
  assert.deepEqual(T.carFit(243000, [{ id: 'a', cents: 120000 }, { id: 'b', cents: 78000 }, { id: 'c', cents: 45000 }], []), { sum: 243000, gap: 0, ok: true });
  assert.equal(T.carFit(100000, [{ id: 'a', cents: 78000 }], []).ok, false);
  assert.equal(T.carFit(100000, [{ id: 'a', cents: 78000 }], [], 22000).ok, true, 'paid too much: 220 to get back');
  assert.equal(T.carFit(68000, [], [{ carId: 'c1', what: 'Polish', cents: 68000 }]).ok, true, 'a bill the app never had');
  assert.equal(T.carFit(5000, [], []).ok, false, 'nothing ticked');
});

test('Bank check draft becomes the suggestion only when it still adds up', () => {
  const pays = new Map([['p1', pay('p1', 'c1', 'QAB 1234', 90000)], ['p2', pay('p2', 'c1', 'QAB 1234', 98000)], ['buy:c2', pay('buy:c2', 'c2', 'QCD 5678', 4200000, 'Buy car', { buy: true })]]);
  const L = line('L', '2026-01-06', 99000);
  // 900 + part 90 of 980 = 990.
  const p = T.fromDraft(L, { billIds: ['p1', 'p2'], billCents: { p2: 9000 } }, pays, new Map(), carOf);
  assert.deepEqual(p, { kind: 'car', bills: [{ id: 'p1', cents: 90000 }, { id: 'p2', cents: 9000 }], adds: [], overCents: 0, from: 'draft' });
  assert.equal(T.fromDraft(L, { billIds: ['p1'] }, pays, new Map(), carOf), null, 'short: no suggestion');
  assert.equal(T.fromDraft(L, { billIds: ['p1', 'p2'], billCents: { p2: 9000 } }, pays, new Map([['p1', 1]]), carOf), null, 'bill already used elsewhere');
  assert.equal(T.fromDraft(L, { billIds: ['gone'] }, pays, new Map(), carOf), null, 'bill not in the app');
  // A bill the app never had, from the draft.
  assert.deepEqual(T.fromDraft(line('M', '2026-01-15', 31800), { toAdd: [{ plate: 'QAB1234', what: 'trailer', cents: 31800 }] }, pays, new Map(), carOf).adds, [{ carId: 'c1', what: 'trailer', cents: 31800 }]);
  // Car bought: its purchase price.
  assert.deepEqual(T.fromDraft(line('B', '2026-07-05', 4200000), { answer: { kind: 'car_purchase', car: 'QCD5678' } }, pays, new Map(), carOf).bills, [{ id: 'buy:c2', cents: 4200000 }]);
  // Not for a car.
  assert.deepEqual(T.fromDraft(line('R', '2026-04-03', 600000), { answer: { kind: 'office', type: 'Rent' } }, pays, new Map(), carOf), { kind: 'general', group: 'Rent', note: undefined, from: 'draft' });
  assert.equal(T.fromDraft(line('S', '2026-04-03', 2000), { answer: { kind: 'office', type: 'Refreshments' } }, pays, new Map(), carOf).group, 'Entertainment');
  assert.equal(T.fromDraft(line('U', '2026-04-03', 2000), { answer: { kind: 'office', type: 'Uniforms' } }, pays, new Map(), carOf).group, 'Office');
  for (const g of ['Accountant & lawyer', 'Advertising', 'Licence & permits', 'Insurance (company)', 'Entertainment']) assert.ok(T.GROUPS.includes(g), g);
  assert.equal(T.fromDraft(line('D', '2026-01-03', 200000), { answer: { kind: 'salary', month: 'January 2026' } }, pays, new Map(), carOf).group, 'Salary');
  assert.deepEqual(T.fromDraft(line('O', '2026-01-06', 2000), { answer: { kind: 'other', note: "don't know" } }, pays, new Map(), carOf), { kind: 'general', group: 'Other', note: "don't know", from: 'draft' });
  assert.equal(T.fromDraft(L, undefined, pays, new Map(), carOf), null);
  assert.equal(T.fromDraft(L, { answer: { kind: 'bills' } }, pays, new Map(), carOf), null, 'bills answer with nothing ticked');
});

test('the app guesses only ONE bill of the same amount whose car plate is on the line', () => {
  const ps = [pay('p1', 'c1', 'QAB 1234', 185000), pay('p2', 'c2', 'QCD 5678', 185000), pay('p3', 'c1', 'QAB 1234', 5000)];
  assert.deepEqual(T.matchOne(line('L', '2026-07-03', 185000, 'DUITNOW KEDAI TAYAR QAB1234'), ps, new Map()).bills, [{ id: 'p1', cents: 185000 }]);
  assert.equal(T.matchOne(line('L', '2026-07-03', 185000, 'DUITNOW KEDAI TAYAR'), ps, new Map()), null, 'no plate on the line');
  assert.equal(T.matchOne(line('L', '2026-07-03', 185000, 'QAB1234 QCD5678'), ps, new Map()), null, 'two fit: no guess');
  assert.equal(T.matchOne(line('L', '2026-07-03', 185000, 'QAB1234'), ps, new Map([['p1', 100]])), null, 'already partly used');
});

test('find cars by plate or name; general expenses per month and group', () => {
  const cs = [{ id: 'c1', plate: 'QAB 1234', name: 'Honda City 2019' }, { id: 'c2', plate: 'QCD 5678', name: 'Toyota Vios 2020' }];
  assert.deepEqual(T.findCars(cs, 'qab1').map((c) => c.id), ['c1']);
  assert.deepEqual(T.findCars(cs, 'vios').map((c) => c.id), ['c2']);
  assert.equal(T.findCars(cs, '').length, 2);
  const ls = new Map([['a', line('a', '2026-07-10', 350000)], ['b', line('b', '2026-07-12', 50)], ['c', line('c', '2026-06-10', 350000)], ['d', line('d', '2026-07-13', 100)]]);
  const g = T.generalByMonth([ans('1', 'a', 'general', [], { group: 'Rent' }), ans('2', 'b', 'general', [], { group: 'Bank charges' }), ans('3', 'c', 'general', [], { group: 'Rent', note: 'June' }), ans('4', 'd', 'car', [{ id: 'p', cents: 100 }])], ls);
  assert.deepEqual([...g.get('2026-07').keys()], ['Rent', 'Bank charges']);
  assert.equal(g.get('2026-06').get('Rent')[0].note, 'June');
  assert.equal(g.get('2026-07').get('Rent')[0].line.cents, 350000);
});

test('General: the line words point to a likely group; every group sits in a section once', () => {
  assert.equal(T.guessGroup('B,T,T & K ADV (CLIENT) LAWYER FEE FOR COMPANY SETUP'), 'Accountant & lawyer');
  assert.equal(T.guessGroup('INSIGHT MANAGEMENT S/B ACCOUNTING CHARGES'), 'Accountant & lawyer', 'accounting before charges');
  assert.equal(T.guessGroup('INSIGHT MANAGEMENT ACCOUNTING'), 'Accountant & lawyer');
  assert.equal(T.guessGroup('DUITNOW TRSF DR SEWA KEDAI JUL'), 'Rent');
  assert.equal(T.guessGroup('CHEQ STAMP FEE'), 'Bank charges');
  assert.equal(T.guessGroup('FB ADS NOVEMBER'), 'Advertising');
  assert.equal(T.guessGroup('SESCO BILL'), 'Utilities');
  assert.equal(T.guessGroup('IBG TRSF DR SAMPLE PERSON'), null);
  const all = T.GROUP_SECTIONS.flatMap(([, rows]) => rows.map(([g]) => g));
  assert.deepEqual([...all].sort(), [...T.GROUPS].sort());
});

test('Old Bank check answer "Other" shows the group the line words point to; no match stays Other', () => {
  const carOf = () => null;
  const ln = (text) => ({ id: 'x', date: '2025-12-24', cents: -300000, who: 'INSIGHT MANAGEMENT S/B', text });
  assert.equal(T.fromDraft(ln('TSFR FUND DR-ATM/EFT 100205 ACCOUNTING CHARGES'), { answer: { kind: 'other', note: 'ACCOUNTING CHARGES' } }, new Map(), new Map(), carOf).group, 'Accountant & lawyer');
  assert.equal(T.fromDraft({ ...ln('CHEQ STAMP FEE'), who: 'CHEQ STAMP FEE' }, { answer: { kind: 'other', note: 'Bank Charge Is For Cheque' } }, new Map(), new Map(), carOf).group, 'Bank charges');
  const p = T.fromDraft({ ...ln('IBG TRSF DR 1234'), who: 'SAMPLE PERSON' }, { answer: { kind: 'other', note: 'LAND DEPOSIT' } }, new Map(), new Map(), carOf);
  assert.equal(p.group, 'Other'); assert.equal(p.note, 'LAND DEPOSIT');
});

test('A land deposit paid to a lawyer is never guessed as a fee', () => {
  assert.equal(T.guessGroup('MUSTAFA KUEH & TAMBI ADV TSFR FUND DR-ATM/EFT 958899 LAND FULL DEPOSIT'), null);
  const p = T.fromDraft({ id: 'l', date: '2026-01-03', cents: -2400000, who: 'MUSTAFA KUEH & TAMBI ADV', text: 'TSFR FUND DR-ATM/EFT 958899 LAND FULL DEPOSIT' }, { answer: { kind: 'other', note: 'Remaining Land Deposit' } }, new Map(), new Map(), () => null);
  assert.equal(p.group, 'Other');
});

const inB = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/tallyIn.ts', import.meta.url))], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'silent' });
const I = await import('data:text/javascript;base64,' + Buffer.from(inB.outputFiles[0].text).toString('base64'));

test('Other money in: open ties, the one same-amount "passed on", old Bank check answers', () => {
  const outs = [ans('o1', 'O1', 'car', [{ id: 'buy:c1', cents: 4200000 }], { overCents: 150000, overKind: 'customer' }),
    ans('o2', 'O2', 'car', [{ id: 'p1', cents: 78000 }], { overCents: 22000, overKind: 'back' }),
    ans('o3', 'O3', 'car', [{ id: 'p2', cents: 100 }], { overCents: 50 })];
  let ties = I.openTies(outs, []);
  assert.deepEqual(ties.map((t) => [t.id, t.kind, t.openCents]), [['o1', 'customer', 150000], ['o2', 'back', 22000], ['o3', 'back', 50]]);
  const inLine = { id: 'I1', date: '2026-01-13', cents: 150000, text: 'CR' };
  assert.deepEqual(I.tieMatch(inLine, ties), { kind: 'passed_on', tieId: 'o1', from: 'tie' });
  assert.equal(I.tieMatch({ ...inLine, cents: 100 }, ties), null, 'no same amount');
  ties = I.openTies(outs, [{ id: 'i1', lineId: 'I1', kind: 'passed_on', carId: null, tieId: 'o1', cents: 150000 }]);
  assert.equal(ties.some((t) => t.id === 'o1'), false, 'used up');
  assert.equal(I.tieMatch(inLine, ties), null);
  assert.deepEqual(I.inQueue([inLine, { ...inLine, id: 'I2' }, { ...inLine, id: 'I3', date: '2026-02-01' }], new Set(['I1']), '2026-01').map((l) => l.id), ['I2']);
  assert.deepEqual(I.inFromDraft({ kind: 'loan_in', car: 'QAB 1234' }, carOf), { kind: 'loan_payout', carId: 'c1', from: 'draft' });
  assert.equal(I.inFromDraft({ kind: 'loan_in' }, carOf), null, 'loan needs its car');
  assert.deepEqual(I.inFromDraft({ kind: 'director_in' }, carOf), { kind: 'director_in', from: 'draft' });
  assert.deepEqual(I.inFromDraft({ kind: 'garage_money', note: 'card' }, carOf), { kind: 'garage', note: 'card', from: 'draft' });
  assert.equal(I.inFromDraft({ kind: 'ask_slip' }, carOf), null);
  assert.equal(I.inFromDraft({ kind: 'other' }, carOf), null, 'other needs a note');
});

test('Customer money passed on: finds the money in it came from (same amount, near the date, plate wins)', () => {
  const out = line('O1', '2026-01-14', 4350000, 'QS5092N SETTLEMENT', 'ABDUL AZIZ');
  const a = line('I1', '2026-01-13', 150000, 'DUITNOW TRSF CR QS5092N BAL', 'HAZIQ');
  const b = line('I2', '2026-01-10', 150000, 'DUITNOW TRSF CR OTHER', 'SOMEONE');
  const far = line('I3', '2025-11-01', 150000, 'QS5092N', 'OLD');
  assert.equal(T.customerMoneyIn([a, b, far], out, 150000, ['QS5092N']).id, 'I1', 'plate wins');
  assert.equal(T.customerMoneyIn([b], out, 150000, ['QS5092N']).id, 'I2', 'one near line with the same amount');
  assert.equal(T.customerMoneyIn([b, { ...b, id: 'I4' }], out, 150000, ['QS5092N']), null, 'two could be it: say nothing');
  assert.equal(T.customerMoneyIn([far], out, 150000, ['QS5092N']), null, 'too far back');
});

test('a saved answer is flagged when the car price or bill goes below what was paid, or the bill is gone', () => {
  const buy = pay('buy:c1', 'c1', 'QS5092N', 3977005, 'Buy car', { buy: true });
  const rep = pay('r1', 'c2', 'QCD5678', 50000);
  const answers = [
    ans('A', 'L1', 'car', [{ id: 'buy:c1', cents: 4200000 }], { overCents: 150000, overKind: 'customer' }),
    ans('B', 'L2', 'car', [{ id: 'r1', cents: 30000 }]),           // part payment, still fine
    ans('C', 'L3', 'car', [{ id: 'gone', cents: 10000 }]),
    ans('D', 'L4', 'general', [], { group: 'Rent' }),
  ];
  const by = new Map([[buy.id, buy], [rep.id, rep]]);
  const st = T.staleAnswers(answers, by);
  assert.deepEqual([...st.keys()], ['A', 'C']);
  assert.deepEqual(st.get('A'), [{ billId: 'buy:c1', why: 'over', buy: true, paid: 4200000, now: 3977005 }]);
  assert.equal(st.get('C')[0].why, 'gone');
  // Answered again with the new price: nothing flagged.
  const fixed = [ans('A2', 'L1', 'car', [{ id: 'buy:c1', cents: 3977005 }], { overCents: 372995, overKind: 'customer' }), answers[1]];
  assert.equal(T.staleAnswers(fixed, by).size, 0);
  // Two part payments that together pass the new price: both flagged.
  const two = [ans('P1', 'L5', 'car', [{ id: 'r1', cents: 30000 }]), ans('P2', 'L6', 'car', [{ id: 'r1', cents: 30000 }])];
  assert.deepEqual([...T.staleAnswers(two, by).keys()], ['P1', 'P2']);
});

test('a top up made of two money in lines shows each line; the plate wins; part found shows what is left', () => {
  const out = line('O1', '2026-01-14', 372995, 'DUITNOW TRSF DR QS5092N SETTLEMENT', 'ABDUL AZIZ BIN BRAHIM');
  const a = line('I1', '2026-01-13', 150000, 'DUITNOW TRSF CR QS5092N BAL', 'ABDUL AZIZ');
  const b = line('I2', '2026-01-16', 222995, 'DUITNOW TRSF CR TRADE IN', 'ABDUL AZIZ');
  const noise = line('I3', '2026-01-10', 99999, 'DUITNOW TRSF CR OTHER', 'SOMEONE');
  assert.deepEqual(T.topUpSources([b, noise, a], out, 372995, ['QS5092N']).lines.map((x) => x.id), ['I1', 'I2']);
  // Two pairs fit, neither names the car: no guess, nothing found.
  const c = line('I4', '2026-01-11', 150000, 'X', 'P'), d = line('I5', '2026-01-12', 222995, 'Y', 'Q');
  const e = line('I6', '2026-01-12', 150000, 'Z', 'R'), f = line('I7', '2026-01-12', 222995, 'W', 'S');
  assert.deepEqual(T.topUpSources([c, d, e, f], out, 372995, ['QS5092N']), { lines: [], left: 372995 });
  // Only the plate line is clear: show it and the rest left.
  const r = T.topUpSources([a, noise], out, 372995, ['QS5092N']);
  assert.deepEqual([r.lines.map((x) => x.id), r.left], [['I1'], 222995]);
  // One line with the same amount still wins.
  assert.deepEqual(T.topUpSources([line('I8', '2026-01-13', 372995, 'QS5092N', 'A')], out, 372995, ['QS5092N']).lines.map((x) => x.id), ['I8']);
});

test('car costs with no bill can be linked: misc costs and finished repairs; billed, loan-paid and unfinished ones are left out', () => {
  const cars = [{ id: 'c1', miscCosts: [
    { id: 'm1', description: 'KM Transport', amount: 318, createdAt: '2026-04-28T02:00:00Z' },
    { id: 'm2', description: 'Petrol', amount: 107.5, createdAt: '2026-04-28T02:00:00Z' },
    { id: 'm3', description: 'Loan fee', amount: 200, createdAt: '2026-04-28T02:00:00Z', loanDeduction: true },
    { id: 'm4', description: 'Petrol', amount: 95.71, createdAt: '2026-12-17T02:00:00Z', paidOn: '2026-01-20', merchant: 'Shell' }] }];
  const repairs = [{ id: 'r1', carId: 'c1', status: 'done', typeOfRepair: 'Aircon', location: 'Bengkel', totalCost: 500, createdAt: '2026-03-01' },
    { id: 'r2', carId: 'c1', status: 'in_progress', typeOfRepair: 'Paint', totalCost: 900, createdAt: '2026-03-01' },
    { id: 'r3', carId: 'c1', status: 'done', typeOfRepair: 'Tyres', totalCost: 400, createdAt: '2026-03-01' }];
  const got = T.noBillCosts(cars, repairs, [{ miscCostId: 'm2' }, { repairJobId: 'r3' }]);
  assert.deepEqual(got.map((x) => [x.id, x.cents, x.date, x.to]), [['cost:m1', 31800, '2026-04-28', ''], ['cost:m4', 9571, '2026-01-20', 'Shell'], ['rep:r1', 50000, '2026-03-01', 'Bengkel']]);
});

test('an old Bank check "to add" that is already on the car is linked instead (never counted twice)', () => {
  const km = pay('cost:m1', 'c1', 'QAB 1234', 31800, 'KM Transport', { noBill: true });
  const payables = new Map([[km.id, km]]);
  const l = line('L', '2026-01-20', 31800, 'QAB1234 TRAILER');
  const p = T.fromDraft(l, { toAdd: [{ plate: 'QAB1234', what: 'Trailer Fee', cents: 31800 }] }, payables, new Map(), carOf);
  assert.deepEqual([p.bills, p.adds, p.known], [[{ id: 'cost:m1', cents: 31800 }], [], ['cost:m1']]);
  // Already used by another bank line: really missing, so it is a cost to add.
  const q = T.fromDraft(l, { toAdd: [{ plate: 'QAB1234', what: 'Trailer Fee', cents: 31800 }] }, payables, new Map([['cost:m1', 31800]]), carOf);
  assert.deepEqual([q.bills, q.adds.map((a) => [a.carId, a.what, a.cents]), q.known], [[], [['c1', 'Trailer Fee', 31800]], undefined]);
  // Another amount on the car does not count.
  const r = T.fromDraft(line('L2', '2026-01-20', 9571), { toAdd: [{ plate: 'QAB1234', what: 'Petrol', cents: 9571 }] }, payables, new Map(), carOf);
  assert.equal(r.adds.length, 1);
});

test('a saved "to add" answer whose cost is already on the car gets the red warning', () => {
  const km = pay('cost:m1', 'c1', 'QAB 1234', 31800, 'KM Transport', { noBill: true });
  const a = ans('a1', 'L', 'car', [], { adds: [{ carId: 'c1', what: 'Trailer Fee', cents: 31800 }] });
  assert.deepEqual(T.staleAnswers([a], new Map([[km.id, km]])).get('a1'), [{ billId: 'cost:m1', why: 'dup', buy: false, paid: 31800, now: 31800 }]);
  // Once that cost is linked to another line, it is not a double.
  const b = ans('b1', 'L2', 'car', [{ id: 'cost:m1', cents: 31800 }]);
  assert.equal(T.staleAnswers([a, b], new Map([[km.id, km]])).has('a1'), false);
});

test('Deposit back: a money-out Deposit waits until the money comes back, then owes 0', () => {
  const dep = { ...ans('d1', 'O9', 'general', []), group: 'Deposit' }, rent = { ...ans('r1', 'O8', 'general', []), group: 'Rent' };
  const cents = (id) => ({ O9: 500000, O8: 100000 })[id];
  let ties = I.openTies([dep, rent], [], cents);
  assert.deepEqual(ties.map((t) => [t.id, t.kind, t.openCents]), [['d1', 'deposit', 500000]], 'only the Deposit waits');
  assert.equal(I.tieKind('deposit_back'), 'deposit');
  const back = [{ id: 'i1', lineId: 'I9', kind: 'deposit_back', carId: null, tieId: 'd1', cents: 200000 }];
  ties = I.openTies([dep], back, cents);
  assert.equal(ties[0].openCents, 300000, 'part back');
  assert.equal(I.depositBack('d1', back), 200000);
  ties = I.openTies([dep], [...back, { ...back[0], id: 'i2', cents: 300000 }], cents);
  assert.equal(ties.length, 0, 'all back: owes 0');
  const car = { ...ans('cd1', 'O7', 'general', []), group: 'Car deposit' };
  assert.deepEqual(I.openTies([car], [], () => 400000).map((t) => [t.id, t.kind]), [['cd1', 'deposit']], 'car deposit waits too');
});

test('Deposit held / Deposit given back are choices', () => {
  assert.ok(T.GROUPS.includes('Deposit given back'));
  assert.ok(T.GROUP_SECTIONS.find(([n]) => n === 'Money moved')[1].some(([g]) => g === 'Deposit given back'));
  assert.equal(I.IN_LABEL.held, 'Deposit held');
  assert.ok(I.IN_SECTIONS.flatMap(([, r]) => r).some(([k]) => k === 'held'));
});

test('shop name on the line + bills that add up (no plate): suggested, never more than the line', () => {
  const v = (id, carId, plate, cents, date, extra = {}) => pay(id, carId, plate, cents, 'Shipping', { to: 'Ventura Trans And Services', date, ...extra });
  const L = line('L', '2026-07-03', 2835495, 'DUITNOW TRSF DR 552972 CAR SHIPMENT IV-26-2072', 'VENTURA TRANS AND SERVICES');
  const ps = [v('a', 'c1', 'QAB1234', 1000000, '2026-06-28'), v('b', 'c2', 'QCD5678', 1335495, '2026-06-29'), v('c', 'c3', 'QEF9', 500000, '2026-06-30'),
    v('x', 'c4', 'QGH1', 400000, '2026-06-30'), pay('o', 'c5', 'QIJ1', 2835495, 'Repair', { to: 'Other Shop' })];
  const p = T.matchShop(L, ps, new Map());
  assert.equal(p.kind, 'car'); assert.equal(p.shop, true); assert.equal(p.more, false);
  assert.deepEqual(p.bills.map((b) => b.id).sort(), ['a', 'b', 'c']);
  assert.equal(p.bills.reduce((s, b) => s + b.cents, 0), 2835495);
  // Another shop with the same amount is never picked; a shop not on the line gives nothing.
  assert.equal(T.matchShop(line('L', '2026-07-03', 2835495, 'DUITNOW', 'SOMEONE ELSE'), ps, new Map()), null);
  // Nothing adds up: no guess.
  assert.equal(T.matchShop({ ...L, cents: 123 }, ps, new Map()), null);
  // Already paid part of a bill: only what is left counts.
  assert.equal(T.matchShop(L, ps, new Map([['c', 100000]])), null);
  // Bills keyed in long after the payment (bank date wins) still count.
  assert.equal(T.matchShop(L, ps.map((x) => ({ ...x, date: '2026-12-22' })), new Map()).bills.length, 3);
  // Two sets fit: still a suggestion, marked "check".
  const two = T.matchShop({ ...L, cents: 1000000 }, [...ps, v('y', 'c6', 'QKL1', 600000, '2026-06-30')], new Map());
  assert.equal(two.more, true);
  // Common words ("SERVICES", "TRANS") alone are not a match.
  assert.equal(T.sameShop('Trans Services', L), false);
  assert.equal(T.sameShop('VENTURA', L), true);
});

test('search by shop: open bills of every car, linked ones not counted', () => {
  const v = (id, carId, cents) => pay(id, carId, 'P' + id, cents, 'Freight', { to: 'Ventura Trans And Services' });
  const ps = [v('a', 'c1', 179433), v('b', 'c2', 200433), pay('o', 'c3', 'X', 5000, 'Repair', { to: 'Sam Hin Auto' }), { ...v('k', 'c4', 0), buy: true, to: '' }];
  const s = T.findShops(ps, new Map([['b', 200433]]), 'ventura');
  assert.deepEqual(s, [{ name: 'Ventura Trans And Services', open: 1, cents: 179433 }]);
  assert.deepEqual(T.findShops(ps, new Map(), 'v'), [], 'one letter: no search');
  assert.deepEqual(T.shopBills(ps, 'VENTURA TRANS AND SERVICES').map((p) => p.id), ['a', 'b']);
});

test('General part of a car answer shows in General expenses with only its part', () => {
  const lines = new Map([['L', line('L', '2026-07-03', 2835495, 'CAR SHIPMENT', 'VENTURA')], ['R', line('R', '2026-07-05', 50000, 'RENT')]]);
  const by = T.generalByMonth([
    ans('a', 'L', 'car', [{ id: 'f1', cents: 2715495 }], { overCents: 120000, overKind: 'general', group: 'Other', note: 'Cancellation charge' }),
    ans('b', 'R', 'general', [], { group: 'Rent' }),
    ans('c', 'L', 'car', [{ id: 'f1', cents: 100 }], { overCents: 50, overKind: 'back' }),
  ], lines).get('2026-07');
  assert.equal(by.get('Other')[0].cents, 120000);
  assert.equal(by.get('Rent')[0].cents, 50000);
  assert.equal(by.size, 2, 'to get back is not General');
});
