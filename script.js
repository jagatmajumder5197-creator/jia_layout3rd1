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
/* Full marks per subject, per term. 0 = unknown (percentage is then taken from the sheet only). */
const FULL_MARKS = { t1: 0, t2: 0, t3: 0 };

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
  let c = key(digits(v)).replace(/^(CLASS|STD)/, '').replace(/^(\d+)(ST|ND|RD|TH)/, '$1');
  const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };
  return String(roman[c] || c);
}
const normRoll = v => key(digits(v).trim().replace(/\.0+$/, '')).replace(/^0+(?=\d)/, '');

const FIELDS = {
  cls: ['CLASS', 'CLASSNAME', 'STD'],
  sec: ['SECTION', 'SEC'],
  roll: ['ROLL', 'ROLLNO', 'ROLLNUMBER'],
  id: ['ID', 'STUDENTID', 'UID'],
  name: ['NAME', 'STUDENTNAME', 'STUDENTSNAME'],
  father: ['FATHERNAME', 'FATHERSNAME', 'FATHER'],
  mother: ['MOTHERNAME', 'MOTHERSNAME', 'MOTHER'],
  total: ['TOTAL', 'TOTALMARKS', 'GRANDTOTAL', 'OBTAINEDMARKS'],
  full: ['FULLMARKS', 'MAXMARKS', 'OUTOF'],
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
  const s = {};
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
    .filter(([k, v]) => key(k) && !META.has(key(k)) && /^(\d+(\.\d+)?|AB|ABSENT)$/i.test(digits(v).trim()))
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

const num = v => Number(v) || 0; // AB counts as 0
const sum = list => list.reduce((a, x) => a + num(x.mark), 0);
const totalOf = s => s.total !== '' ? s.total : sum(s.subjects);

function sheet(title, s, table, summary) {
  const teacher = TEACHERS[s.classKey] || { name: s.teacher };
  const info = [['Name', s.name], ['Student ID', s.id], ['Class', s.cls], ['Section', s.sec], ['Roll', s.roll], ["Father's name", s.father], ["Mother's name", s.mother]];
  $('marksheet').innerHTML = `
    <h2>Shripur Kindergarten School</h2>
    <h3>${esc(title)}, ${YEAR}</h3>
    <div class="info">${info.filter(i => i[1]).map(([l, v]) => `<div>${esc(l)}: <strong>${esc(v)}</strong></div>`).join('')}</div>
    <table>${table}</table>
    <div class="summary">${summary.filter(i => i[1]).map(([l, v]) => `<span>${l}: ${esc(v)}</span>`).join('')}</div>
    <div class="signs">
      <div><span></span><b>Guardian</b></div>
      <div><span>${teacher.sign ? `<img src="${esc(teacher.sign)}" alt="">` : ''}</span><b>${esc(teacher.name)}<br>Class Teacher</b></div>
      <div><span></span><b>Head Teacher</b></div>
    </div>`;
  $('resultArea').hidden = false;
  $('searchForm').hidden = true;
}

function renderTerm(s) {
  const total = totalOf(s);
  const full = num(s.full) || FULL_MARKS.t2 * s.subjects.length;
  const percent = String(s.percent || (full ? (num(total) / full * 100).toFixed(2) : '')).replace('%', '');
  sheet('2nd Term Marksheet', s, `
    <thead><tr><th>Subject</th><th>Marks obtained</th></tr></thead>
    <tbody>${s.subjects.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.mark)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th>Total</th><th>${esc(total)}${full ? ' / ' + full : ''}</th></tr></tfoot>`,
    [['Percentage', percent && percent + '%'], ['Grade', s.grade], ['Rank', s.rank], ['Result', s.result]]);
}

function renderAnnual(rec) { // rec = [1st, 2nd, 3rd]
  const names = new Map();
  rec.forEach(s => s.subjects.forEach(x => names.set(key(x.name), x.name)));
  const cell = (s, k) => s.subjects.find(x => key(x.name) === k);
  const rows = [...names].map(([k, label]) => {
    const marks = rec.map(s => cell(s, k));
    const complete = marks.every(Boolean);
    return { complete, html: `<tr><td>${esc(label)}</td>${marks.map(m => `<td>${m ? esc(m.mark) : '-'}</td>`).join('')}<td>${complete ? sum(marks) : '-'}</td></tr>` };
  });
  const complete = rows.every(r => r.complete);
  const totals = rec.map(totalOf);
  const grand = totals.reduce((a, t) => a + num(t), 0);
  const fulls = rec.map((s, i) => num(s.full) || FULL_MARKS['t' + (i + 1)] * s.subjects.length);
  const max = fulls.every(Boolean) ? fulls.reduce((a, f) => a + f, 0) : 0;
  sheet('Annual Result Summary', rec[2], `
    <thead><tr><th>Subject</th><th>1st Term</th><th>2nd Term</th><th>3rd Term</th><th>Total</th></tr></thead>
    <tbody>${rows.map(r => r.html).join('')}</tbody>
    <tfoot><tr><th>Total</th>${totals.map(t => `<th>${esc(t)}</th>`).join('')}<th>${complete ? grand + (max ? ' / ' + max : '') : '-'}</th></tr></tfoot>`,
    [['Percentage', complete && max ? (grand / max * 100).toFixed(2) + '%' : ''],
     ['Note', complete ? '' : 'Incomplete: a subject mark is missing in one or more terms']]);
}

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
    const failed = settled.map((r, i) => r.status === 'rejected' ? `${TERMS[terms[i]].label}: ${r.reason.message}` : '').filter(Boolean);
    if (failed.length) throw new Error(failed.join('\n'));
    const lists = settled.map(r => r.value);
    fillClasses(lists.flat());
    if (!query) { $('searchForm').hidden = false; return; }

    // resolve the student once, then match every term by that CLASS + ROLL
    const first = lists.map(l => find(l, query)).find(Boolean);
    if (!first) throw new Error('No record found. Check Class, Roll or ID.');
    const q = { classKey: first.classKey, rollKey: first.rollKey, idKey: first.idKey };
    const rec = lists.map(l => find(l, q));
    const missing = terms.filter((t, i) => !rec[i]).map(t => TERMS[t].label);
    if (missing.length) throw new Error('No record for this student in: ' + missing.join(', '));
    if (new Set(rec.map(s => key(s.name))).size > 1) {
      throw new Error('Same Class and Roll but different names. Correct the sheets:\n' + rec.map((s, i) => `${TERMS[terms[i]].label}: ${s.name}`).join('\n'));
    }
    student = q;
    mode === 'annual' ? renderAnnual(rec) : renderTerm(rec[0]);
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
  try {
    await html2pdf().set({
      margin: 10,
      filename: `${student.classKey}_Roll${student.rollKey}_${mode === 'annual' ? 'Annual' : '2nd_Term'}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, scrollX: 0, scrollY: 0, windowWidth: 900 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    }).from($('marksheet')).save();
  } catch (e) {
    showError('PDF failed: ' + e.message);
  } finally {
    $('pdfBtn').disabled = false;
  }
});

run(null);
