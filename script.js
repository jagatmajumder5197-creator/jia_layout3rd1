'use strict';

/* ===== CONFIG ===== */
const BASE = 'https://script.google.com/macros/s/';
const TERMS = {
  t1: { label: '1st Term', url: BASE + 'AKfycbyNApf1tq6L7JMKt37bp_XrRl6PHBrJFSraFzYpK2zHQgIfNmPeSVZACzKG5XfUQE2Pkg/exec' },
  t2: { label: '2nd Term', url: BASE + 'AKfycbyiDr4VgkHxsAOw-sOIE-soh471fH8tY8hZXPGHtVz6U2KAgglLog6wfviNgspOXCuE/exec' },
  t3: { label: '3rd Term', url: BASE + 'AKfycbyOnxQqelRC93Xmx61AHsmX3XsB6u3qKK_LtY0miKigHQGwH2fz75Ho1hxy8YoYYsYWQQ/exec' }
};
const YEAR = '2026';
/* Class teachers, keyed by normalised class (NURSERY, LKG, UKG, 1, 2 … or LKGA with section).
   Example: LKG: { name: 'Teacher name', sign: 'signs/lkg.png' }
   If a class is not listed, the sheet's CLASS TEACHER column is used. */
const TEACHERS = {};
/* Subjects per class: [name, written FM, oral FM, ...other column names]. Add the other classes here. */
const WO = names => names.map(n => [n, 90, 10]);
const CLASSES = {
  UKG: [['BENGALI', 90, 10], ['ENGLISH', 90, 10], ['HINDI', 45, 5], ['MATHS', 90, 10, 'MATH', 'MATHEMATICS'], ['GK', 0, 50], ['COMPUTER', 0, 50]],
  X: [...WO(['BENGALI', 'ENGLISH']), ['MATHEMATICS', 90, 10, 'MATHS', 'MATH'], ...WO(['LSC', 'PSC', 'HISTORY', 'GEOGRAPHY'])]
};

/* ===== HELPERS ===== */
const $ = id => document.getElementById(id);
const cache = {};
let mode = 't2';
let student = null; // identity of the student now shown

// keeps letters and numbers of any script, so Bengali headers and names survive
const key = s => String(s).normalize('NFC').toUpperCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const digits = s => String(s ?? '').replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function normClass(v) {
  let c = key(digits(v).replace(/\(.*?\)/g, '')).replace(/^(CLASS|STD)/, '').replace(/^(\d+)(ST|ND|RD|TH)/, '$1');
  const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9 };
  return String(roman[c] || c);
}
const normRoll = v => key(digits(v).trim().replace(/\.0+$/, '')).replace(/^0+(?=\d)/, '');

const FIELDS = {
  guardian: ['GUARDIANNAME', 'GUARDIANSNAME', 'GUARDIAN', 'FATHERNAME', 'FATHERSNAME', 'FATHER'],
  art: ['ART', 'ARTGRADE'],
  attendance: ['ATTENDANCE'],
  cls: ['CLASS', 'CLASSNAME', 'STD'],
  sec: ['SECTION', 'SEC'],
  roll: ['ROLL', 'ROLLNO', 'ROLLNUMBER'],
  id: ['ID', 'STUDENTID', 'UID'],
  name: ['NAME', 'STUDENTNAME', 'STUDENTSNAME'],
  father: ['FATHERNAME', 'FATHERSNAME', 'FATHER'],
  mother: ['MOTHERNAME', 'MOTHERSNAME', 'MOTHER'],
  total: ['TOTAL', 'TOTALMARKS', 'GRANDTOTAL', 'OBTAINEDMARKS'],
  full: ['FULLMARKS', 'MAXMARKS', 'OUTOF', 'TOTALFM', 'FM', 'TOTALFULLMARKS'],
  percent: ['PERCENTAGE', 'PERCENT'],
  grade: ['GRADE'],
  rank: ['RANK', 'POSITION'],
  result: ['RESULT', 'REMARKS'],
  teacher: ['CLASSTEACHER', 'TEACHER', 'TEACHERNAME']
};
// Columns that are never subjects
const IGNORE = new Set(['SL', 'SLNO', 'SERIAL', 'SERIALNO', 'TIMESTAMP', 'DATE', 'DOB', 'DATEOFBIRTH', 'PHONE', 'MOBILE', 'MOBILENO', 'PHONENO', 'ADDRESS', 'GENDER', 'SEX', 'AADHAAR', 'AADHAR', 'YEAR', 'SESSION', 'TERM', 'PHOTO']);
const META = new Set([...Object.values(FIELDS).flat(), ...IGNORE]);

function parse(row) {
  const byKey = {};
  Object.entries(row).forEach(([k, v]) => { byKey[key(k)] = v; });
  const s = { raw: byKey };
  for (const [f, names] of Object.entries(FIELDS)) {
    const hit = names.find(n => byKey[n] !== undefined && byKey[n] !== '');
    s[f] = hit ? String(byKey[hit]).trim() : '';
  }
  s.classKey = normClass(s.cls);
  const sec = key(s.sec);
  if (sec && !s.classKey.endsWith(sec)) s.classKey += sec;
  s.rollKey = normRoll(s.roll);
  s.idKey = key(s.id);
  // A subject is any other column holding a number or "AB"
  s.subjects = Object.entries(row)
    .filter(([k, v]) => key(k) && !META.has(key(k)) && !/TOTAL|PERCENT|AVERAGE|GRADE|RANK|FULLMARK|FM$/.test(key(k)) && /^(\d+(\.\d+)?|AB|ABSENT)$/i.test(digits(v).trim()))
    .map(([k, v]) => ({ name: k.replace(/_/g, ' '), mark: digits(v).trim() }));
  return s;
}

/* ===== DATA ===== */
function toRows(json) {
  if (json && json.error) throw new Error('Apps Script error: ' + json.error);
  let rows = Array.isArray(json) ? json : json?.data ?? json?.students ?? json?.rows;
  if (!Array.isArray(rows)) throw new Error('No array, data, students or rows found. Keys received: ' + Object.keys(json || {}).join(', '));
  if (Array.isArray(rows[0])) { // header row + value rows
    const [head, ...body] = rows;
    rows = body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  return rows;
}

async function load(t) {
  if (cache[t]) return cache[t];
  const res = await fetch(`${TERMS[t].url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); }
  catch { throw new Error('Response is not JSON. In Apps Script, check doGet() and deploy with access "Anyone". Start of response: ' + text.slice(0, 120)); }
  const list = toRows(json).map(parse).filter(s => s.name || s.rollKey || s.idKey);
  if (!list.length) throw new Error('The sheet returned no student rows.');
  if (!list.some(s => s.classKey && s.rollKey)) throw new Error('CLASS and ROLL columns were not found.');
  cache[t] = list;
  return list;
}

// CLASS + ROLL first, I_D only as fallback
function find(list, q) {
  let hits = q.classKey && q.rollKey ? list.filter(s => s.classKey === q.classKey && s.rollKey === q.rollKey) : [];
  if (!hits.length && q.idKey) hits = list.filter(s => s.idKey === q.idKey);
  if (hits.length > 1) throw new Error('More than one row matches this Class and Roll / ID. Please correct the sheet.');
  return hits[0];
}

/* ===== VIEW ===== */
function showError(msg) { $('errorBox').textContent = msg; $('errorBox').hidden = !msg; }
function busy(on) {
  $('status').textContent = on ? 'Loading…' : '';
  document.querySelectorAll('#mode, #searchBtn').forEach(b => { b.disabled = on; });
}

function fillClasses(list) {
  const old = $('classSelect').value;
  const classes = new Map(list.filter(s => s.classKey).map(s => [s.classKey, s.cls + (s.sec ? ' - ' + s.sec : '')]));
  $('classSelect').innerHTML = '<option value="">Select class</option>' +
    [...classes].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))
      .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  if (classes.has(old)) $('classSelect').value = old;
}

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0); // AB counts as 0
const fmt = v => (Number.isFinite(v) ? v.toFixed(2) : '-');
const trim2 = v => String(Math.round(v * 100) / 100);
const grade = p => !Number.isFinite(p) ? '-' : p >= 90 ? 'AA' : p >= 80 ? 'A+' : p >= 60 ? 'A' : p >= 45 ? 'B+' : p >= 35 ? 'B' : p >= 25 ? 'C' : 'D';
const has = v => v !== undefined && String(v).trim() !== '';
const pick = (s, names) => { const k = names.map(key).find(n => has(s.raw[n])); return k ? digits(s.raw[k]).trim() : ''; };

function subjectsFor(records) {
  const k = records[0].classKey;
  const set = CLASSES[k] || CLASSES[k.replace(/[A-D]$/, '')];
  if (set) return set;
  const names = records.flatMap(s => s.subjects.map(x => x.name.replace(/[\s-]*(WRITTEN|ORAL|\bW|\bO)$/i, '').trim().toUpperCase()));
  return [...new Set(names)].map(n => [n, null, null]); // unknown class: full marks not known
}

// marks of one term; undefined record = term not available
function evaluate(s, subs) {
  const rows = subs.map(([name, wf, of, ...alias]) => {
    const names = [name, ...alias], col = ends => names.flatMap(n => ends.map(e => n + e));
    const w = s ? pick(s, col(['W', 'WR', 'WRITTEN'])) : '';
    const o = s ? pick(s, col(['O', 'OR', 'ORAL'])) : '';
    const t = s ? pick(s, col(['', 'TOTAL'])) : '';
    const found = has(w) || has(o) || has(t);
    const total = !found ? NaN : has(w) || has(o) ? num(w) + num(o) : num(t);
    const fm = wf === null ? NaN : wf + of;
    return { name, wf, of, fm, w, o, total, pct: total / fm * 100, found };
  });
  const found = rows.filter(r => r.found);
  const obt = found.length ? found.reduce((a, r) => a + r.total, 0) : NaN;
  const fm = rows.every(r => Number.isFinite(r.fm)) ? rows.reduce((a, r) => a + r.fm, 0) : num(s?.full) || NaN;
  return { s, rows, obt, fm: found.length ? fm : NaN, pct: found.length ? obt / fm * 100 : NaN, complete: found.length === rows.length };
}

const show = v => (has(v) ? esc(v) : '-');
const n = v => (Number.isFinite(v) ? trim2(v) : '-');
const table = (head, rows, cls = '') => `<table class="${cls}"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
const tr = (cells, tag = 'td') => `<tr>${cells.map(c => `<${tag}>${c}</${tag}>`).join('')}</tr>`;

function mainTable(e) {
  return table(`<tr><th rowspan="2">Compulsory<br>Subject</th><th colspan="3">Full Marks</th><th colspan="5" class="split">Obt. Marks</th></tr>
    <tr><th>Written</th><th>Oral</th><th>Total</th><th class="split">Written</th><th>Oral</th><th>Total</th><th>%</th><th>Grade</th></tr>`,
    e.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.wf || '-'}</td><td>${r.of ?? '-'}</td><td><b>${n(r.fm)}</b></td>
      <td class="split v">${show(r.w)}</td><td class="v">${show(r.o)}</td><td class="v">${n(r.total)}</td>
      <td class="v">${Number.isFinite(r.pct) ? trim2(r.pct) + '%' : '-'}</td><td class="v">${grade(r.pct)}</td></tr>`).join(''));
}

function summaryTable(e) {
  const s = e.s || {};
  const result = s.result || (!e.complete || !Number.isFinite(e.pct) ? '-' : e.rows.some(r => r.pct < 25) ? 'SUPPL.' : 'PASS');
  const extra = s.attendance ? ['Attendance'] : [];
  return table(tr(['Art', ...extra, 'FM', 'Obt. Marks', '%', 'Result', 'Grade', 'Rank'], 'th'),
    tr([show(s.art), ...extra.map(() => esc(s.attendance)), n(e.fm), n(e.obt), Number.isFinite(e.pct) ? fmt(e.pct) + '%' : '-',
      esc(result), grade(e.pct), e.obt > 0 ? show(s.rank) : '-']), 'vals');
}

function termTable(label, e) {
  return `<div><h4>${label} Summative Evaluation</h4>${table(tr(['Subject', 'Written', 'Oral', 'Total'], 'th'),
    e.rows.map(r => tr([esc(r.name), show(r.w), show(r.o), n(r.total)])).join(''), 'small')}</div>`;
}

function annualTable(es) {
  const done = es.filter(e => Number.isFinite(e.obt) && Number.isFinite(e.fm));
  const fm = done.length ? done.reduce((a, e) => a + e.fm, 0) : NaN;
  const obt = done.length ? done.reduce((a, e) => a + e.obt, 0) : NaN;
  const all = [...es, { fm, obt, pct: obt / fm * 100 }];
  return `<h4>Annual Report - ${YEAR}</h4>` + table(
    `<tr>${['1st Summative', '2nd Summative', '3rd Summative', 'Overall'].map(t => `<th colspan="3">${t}</th>`).join('')}</tr>` +
    tr(all.flatMap(() => ['FM', 'Obt.', '%']), 'th'),
    tr(all.flatMap(e => [n(e.fm), n(e.obt), fmt(e.pct)])), 'small vals');
}

function sheet(title, s, body, note) {
  const teacher = TEACHERS[s.classKey] || {};
  const info = [["Student's Name", s.name], ["Guardian's Name", s.guardian], ['Class & Section', [s.cls, s.sec].filter(Boolean).join(' - ')], ['Roll Number', s.roll]];
  const scale = [['90-100', 'AA'], ['80-89', 'A+'], ['60-79', 'A'], ['45-59', 'B+'], ['35-44', 'B'], ['25-34', 'C'], ['Below 25', 'D']];
  const sign = (src, label) => `<div><img src="${esc(src)}" alt=""><b>${label}</b></div>`;
  $('marksheet').innerHTML = `
    <header class="head"><img src="assets/logo.png" alt=""><div>
      <h2>Shripur Kindergarten School</h2><h3>${title} - ${YEAR}</h3><span>PROGRESS REPORT</span>
    </div><img src="assets/qr.png" alt=""></header>
    <div class="top-row">
      ${table('', info.map(([l, v]) => `<tr><th>${l}</th><td class="v">${show(v)}</td></tr>`).join(''), 'info')}
      ${table('<tr><th colspan="2">LETTER GRADING</th></tr><tr><th>Range</th><th>Grade</th></tr>', scale.map(r => tr(r)).join(''), 'scale')}
    </div>
    <h4 class="area">🏆 Assessment of Academic Areas 🏆</h4>
    ${body}
    <p class="verified">${note ? esc(note) : '✅ Verified by- SHRIPUR KINDERGARTEN SCHOOL'}</p>
    <div class="signs">
      ${sign(teacher.sign || 'assets/sign-teacher.png', 'Class Teacher')}
      ${sign('assets/sign-teacher.png', 'Jagat Infrastructure &amp; Algorithm')}
      ${sign('assets/sign-principal.png', 'Principal')}
    </div>`;
  $('resultArea').hidden = false;
  $('searchForm').hidden = true;
}

function renderTerm(rec) {
  const e = evaluate(rec, subjectsFor([rec]));
  if (!Number.isFinite(e.obt)) throw new Error('No subject marks matched. Sheet columns: ' + Object.keys(rec.raw).join(', '));
  sheet('2<sup>nd</sup> Summative Evaluation', rec, mainTable(e) + summaryTable(e), e.complete ? '' : 'Some marks are not entered');
}

function renderAnnual(rec) { // [1st, 2nd, 3rd]
  const have = rec.filter(Boolean), latest = have[have.length - 1];
  const subs = subjectsFor([latest, ...have]);
  const es = rec.map(s => evaluate(s, subs));
  if (es.every(e => !Number.isFinite(e.obt))) throw new Error('No subject marks matched. Sheet columns: ' + Object.keys(latest.raw).join(', '));
  const missing = ['1st', '2nd', '3rd'].filter((t, i) => !es[i].complete);
  sheet('Annual Summative Evaluation', latest,
    mainTable(es[2]) + summaryTable(es[2]) + `<div class="pair">${termTable('1st', es[0])}${termTable('2nd', es[1])}</div>` + annualTable(es),
    missing.length ? 'Marks incomplete or not available: ' + missing.join(', ') + ' term' : '');
}

// Two URLs serving identical marks means the later sheet is a copy, not a new term
const signature = list => JSON.stringify(list.map(s => [s.classKey, s.rollKey, s.subjects.map(x => [key(x.name), x.mark])]).sort());

/* ===== ACTIONS ===== */
let request = 0;
async function run(query) {
  const mine = ++request;
  mode = $('mode').value;
  const terms = mode === 'annual' ? ['t1', 't2', 't3'] : ['t2'];
  showError('');
  $('resultArea').hidden = true; // never leave an old marksheet on screen
  busy(true);
  try {
    const settled = await Promise.allSettled(terms.map(load));
    if (mine !== request) return;
    const warnings = settled.map((r, i) => r.status === 'rejected' ? `${TERMS[terms[i]].label}: ${r.reason.message}` : '').filter(Boolean);
    const lists = settled.map(r => r.value || []);
    if (lists.every(l => !l.length)) throw new Error(warnings.join('\n'));
    for (let i = 1; i < lists.length; i++) {
      if (lists[i].length && lists.slice(0, i).some(l => l.length && signature(l) === signature(lists[i]))) {
        warnings.push(`${TERMS[terms[i]].label}: this URL returns the same marks as an earlier term, so it is shown as "-". Check its Apps Script sheet tab.`);
        lists[i] = [];
      }
    }
    fillClasses(lists.flat());
    showError(warnings.join('\n'));
    if (!query) { $('searchForm').hidden = false; return; }

    // resolve the student once, then match every term by that CLASS + ROLL
    const first = lists.map(l => find(l, query)).find(Boolean);
    if (!first) throw new Error(['No record found. Check Class, Roll or ID.', ...warnings].join('\n'));
    const q = { classKey: first.classKey, rollKey: first.rollKey, idKey: first.idKey };
    const rec = lists.map(l => find(l, q));
    const found = rec.filter(Boolean);
    if (new Set(found.map(s => key(s.name))).size > 1) {
      throw new Error('Same Class and Roll but different names. Correct the sheets:\n' + found.map(s => s.name).join('\n'));
    }
    student = q;
    mode === 'annual' ? renderAnnual(rec) : renderTerm(rec[0] || (() => { throw new Error('No 2nd Term record for this student.'); })());
  } catch (e) {
    if (mine !== request) return;
    $('searchForm').hidden = false;
    showError(e.message);
  } finally {
    if (mine === request) busy(false);
  }
}

$('mode').addEventListener('change', () => run(student));

$('searchForm').addEventListener('submit', e => {
  e.preventDefault();
  const q = { classKey: $('classSelect').value, rollKey: normRoll($('rollInput').value), idKey: key($('idInput').value) };
  if (!(q.classKey && q.rollKey) && !q.idKey) return showError('Select Class and enter Roll, or enter Student ID.');
  run(q);
});

$('againBtn').addEventListener('click', () => {
  student = null;
  $('searchForm').reset();
  $('resultArea').hidden = true;
  $('searchForm').hidden = false;
  showError('');
});

$('printBtn').addEventListener('click', () => window.print());

$('pdfBtn').addEventListener('click', async () => {
  if (!window.html2pdf) return showError('PDF library did not load. Check the internet, or use Print and choose "Save as PDF".');
  $('pdfBtn').disabled = true;
  const el = $('marksheet');
  try {
    el.classList.add('exporting');
    await document.fonts.ready;
    await html2pdf().set({
      margin: 10,
      filename: `${student.classKey}_Roll${student.rollKey}_${mode === 'annual' ? 'Annual' : '2nd_Term'}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    }).from(el).save();
  } catch (e) {
    showError('PDF failed: ' + e.message);
  } finally {
    el.classList.remove('exporting');
    $('pdfBtn').disabled = false;
  }
});

run(null);
