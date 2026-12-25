/* global Chart, CATEGORIES */
const $ = (selector) => document.querySelector(selector);
const pad = (n) => String(n).padStart(2, '0');
// Local calendar date. Never toISOString(): that gives the UTC date.
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const rupees = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
const shortRupees = (paise) => {
  const r = paise / 100;
  const [size, unit] = r >= 1e7 ? [1e7, 'Cr'] : r >= 1e5 ? [1e5, 'L'] : r >= 1e3 ? [1e3, 'k'] : [1, ''];
  return `₹${+(r / size).toFixed(1)}${unit}`;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const toDate = (s) => new Date(`${s}T00:00`);
const monthName = (m) => toDate(`${m}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const label = (name) => `${CATEGORIES[name].icon} ${name}`;
const names = Object.keys(CATEGORIES);

const state = { month: localDate().slice(0, 7), filter: 'All', data: null, editing: null, signup: false, newId: null };
let donut, bars, latest = 0;

async function api(url, method = 'GET', body) {
  const res = await fetch(`/api${url}`, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (res.status === 401 && url !== '/login') showAuth();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function load() {
  const request = ++latest;
  try {
    const data = await api(`/dashboard?month=${state.month}&today=${localDate()}`);
    if (request !== latest) return;
    state.data = data;
    $('#appError').textContent = '';
    render();
  } catch (err) {
    $('#appError').textContent = `Could not load your expenses. ${err.message}`;
  }
}

function monthOptions() {
  const now = new Date();
  const recent = Array.from({ length: 12 }, (_, i) => localDate(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7));
  return [...new Set([...recent, ...state.data.months, state.month])].sort().reverse();
}

function render() {
  const { monthTotal, todayTotal, byCategory, topCategory } = state.data;
  const months = monthOptions();
  $('#month').innerHTML = months.map((m) => `<option value="${m}">${monthName(m)}</option>`).join('');
  $('#month').value = state.month;
  $('#next').disabled = months.indexOf(state.month) === 0;
  $('#prev').disabled = months.indexOf(state.month) === months.length - 1;

  $('#totalLabel').textContent = `Spent in ${monthName(state.month)}`;
  const total = rupees(monthTotal);
  $('#monthTotal').textContent = total;
  $('#monthTotal').style.fontSize = `min(${Math.floor(560 / total.length)}px, 76px)`;
  $('#todayTotal').textContent = rupees(todayTotal);
  $('#topCategory').textContent = topCategory ? label(topCategory) : 'Nothing yet';

  const used = Object.keys(byCategory).sort((a, b) => byCategory[b] - byCategory[a]);
  $('#split').innerHTML = used.map((name) => `<span style="flex-grow:${byCategory[name]};background:${CATEGORIES[name].color}"
    title="${name} ${rupees(byCategory[name])}">${byCategory[name] / monthTotal >= 0.08 ? CATEGORIES[name].icon : ''}</span>`).join('');

  renderCharts(used);
  renderList();
}

function renderCharts(used) {
  donut?.destroy();
  bars?.destroy();
  $('#charts').hidden = !used.length;
  if (!used.length) return;
  const { byCategory, expenses, monthTotal } = state.data;
  donut = new Chart($('#donut'), {
    type: 'doughnut',
    data: { labels: used.map(label), datasets: [{ data: used.map((n) => byCategory[n]), backgroundColor: used.map((n) => CATEGORIES[n].color), borderWidth: 0 }] },
    options: {
      maintainAspectRatio: false, cutout: '62%',
      plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => ` ${rupees(c.raw)} (${Math.round((c.raw / monthTotal) * 100)}%)` } } },
    },
  });
  const [year, month] = state.month.split('-').map(Number);
  const days = Array.from({ length: new Date(year, month, 0).getDate() }, (_, i) => i + 1);
  bars = new Chart($('#bars'), {
    type: 'bar',
    data: {
      labels: days,
      datasets: used.map((name) => ({
        label: label(name), backgroundColor: CATEGORIES[name].color,
        data: days.map((day) => expenses.filter((e) => e.category === name && Number(e.date.slice(8)) === day).reduce((s, e) => s + e.amountPaise, 0)),
      })),
    },
    options: {
      maintainAspectRatio: false,
      scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, grid: { color: '#ffffff1a' }, ticks: { callback: shortRupees } } },
      plugins: { legend: { display: false }, tooltip: { filter: (c) => c.raw > 0, callbacks: { label: (c) => ` ${c.dataset.label}: ${rupees(c.raw)}` } } },
    },
  });
}

function renderList() {
  $('#filters').innerHTML = ['All', ...names].map((name) => `<button data-filter="${name}" aria-pressed="${state.filter === name}"
    style="--c:${CATEGORIES[name]?.color ?? '#f4f2ff'}">${name === 'All' ? 'All' : label(name)}</button>`).join('');
  const shown = state.data.expenses.filter((e) => state.filter === 'All' || e.category === state.filter);
  if (!shown.length) {
    const what = state.filter === 'All' ? 'expenses' : `${state.filter} expenses`;
    $('#list').innerHTML = `<p class="empty"><span>${CATEGORIES[state.filter]?.icon ?? '🪙'}</span>No ${what} in ${monthName(state.month)}.<br>Tap “+ Add expense” to record one.</p>`;
    return;
  }
  const days = Map.groupBy ? Map.groupBy(shown, (e) => e.date) : shown.reduce((m, e) => m.set(e.date, [...(m.get(e.date) || []), e]), new Map());
  $('#list').innerHTML = [...days].map(([date, items]) => `
    <h3>${toDate(date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</h3>
    <ul>${items.map((e) => `
      <li data-id="${e.id}" class="${e.id === state.newId ? 'in' : ''}" style="--c:${CATEGORIES[e.category].color}">
        <span class="badge" aria-hidden="true">${CATEGORIES[e.category].icon}</span>
        <span class="what"><b>${e.category}</b><small>${esc(e.note)}</small></span>
        <span class="amount">${rupees(e.amountPaise)}</span>
        <button class="icon" data-edit aria-label="Edit ${e.category} ${rupees(e.amountPaise)}">✏️</button>
        <button class="icon" data-delete aria-label="Delete ${e.category} ${rupees(e.amountPaise)}">🗑️</button>
      </li>`).join('')}</ul>`).join('');
  state.newId = null;
}

function openSheet(expense) {
  const form = $('#expenseForm');
  form.reset();
  state.editing = expense?.id ?? null;
  $('#sheetTitle').textContent = expense ? 'Edit expense' : 'Add expense';
  form.querySelector('.error').textContent = '';
  form.date.max = localDate();
  form.date.value = expense?.date ?? localDate();
  if (expense) {
    form.amount.value = (expense.amountPaise / 100).toFixed(2).replace('.00', '');
    form.category.value = expense.category;
    form.note.value = expense.note;
  }
  $('#sheet').showModal();
}

function setAuthMode(signup) {
  state.signup = signup;
  $('#authSubmit').textContent = signup ? 'Create account' : 'Log in';
  $('#authToggle').textContent = signup ? 'Have an account? Log in' : 'New here? Create an account';
  $('#authForm .error').textContent = '';
}

function showAuth() {
  latest++;
  setAuthMode(false); // after logout, always come back to "Log in"
  Object.assign(state, { data: null, filter: 'All', month: localDate().slice(0, 7) });
  $('#list').innerHTML = '';
  if ($('#sheet').open) $('#sheet').close();
  $('#app').hidden = true;
  $('#auth').hidden = false;
}

async function showApp() {
  $('#authForm').reset();
  $('#auth').hidden = true;
  $('#app').hidden = false;
  await load();
}

$('#pick').innerHTML = names.map((name) => `<label style="--c:${CATEGORIES[name].color}">
  <input type="radio" name="category" value="${name}" required><span><i>${CATEGORIES[name].icon}</i>${name}</span></label>`).join('');

$('#authToggle').onclick = () => setAuthMode(!state.signup);
$('#authForm').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    await api(state.signup ? '/signup' : '/login', 'POST', { username: form.username.value, password: form.password.value });
    $('#authForm .error').textContent = '';
    await showApp();
  } catch (err) {
    $('#authForm .error').textContent = err.message;
  }
};
$('#expenseForm').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('.primary');
  const body = { amount: form.amount.value.replace(/[,\s]/g, ''), category: form.category.value, date: form.date.value, note: form.note.value };
  button.disabled = true; // stops a double tap from saving twice
  try {
    const saved = await api(state.editing ? `/expenses/${state.editing}` : '/expenses', state.editing ? 'PUT' : 'POST', body);
    $('#sheet').close();
    state.newId = saved.id;
    state.month = saved.date.slice(0, 7);
    state.filter = 'All';
    await load();
  } catch (err) {
    form.querySelector('.error').textContent = err.message;
  } finally {
    button.disabled = false;
  }
};
$('#list').onclick = async (event) => {
  const row = event.target.closest('li');
  const button = event.target.closest('button');
  if (!row || !button) return;
  const expense = state.data.expenses.find((e) => e.id === Number(row.dataset.id));
  if ('edit' in button.dataset) return openSheet(expense);
  if (!confirm(`Delete ${expense.category} ${rupees(expense.amountPaise)}?`)) return;
  try {
    await api(`/expenses/${expense.id}`, 'DELETE');
    row.classList.add('out');
    setTimeout(load, 250);
  } catch (err) {
    $('#appError').textContent = err.message;
  }
};
$('#filters').onclick = (event) => {
  const name = event.target.closest('button')?.dataset.filter;
  if (!name) return;
  const scroll = $('#filters').scrollLeft;
  state.filter = name;
  renderList();
  $('#filters').scrollLeft = scroll;
};
$('#add').onclick = () => openSheet();
$('#cancel').onclick = () => $('#sheet').close();
$('#month').onchange = (event) => { state.month = event.target.value; load(); };
for (const [id, step] of [['#prev', 1], ['#next', -1]]) {
  $(id).onclick = () => {
    const months = monthOptions();
    state.month = months[months.indexOf(state.month) + step] ?? state.month;
    load();
  };
}
$('#logout').onclick = async () => { await api('/logout', 'POST'); showAuth(); };

Chart.defaults.color = '#bbb6f0';
api('/me').then(({ username }) => (username ? showApp() : showAuth()));
