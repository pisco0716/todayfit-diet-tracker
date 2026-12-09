const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const foodInput = $('#food-search');
const mealForm = $('#meal-form');
const exerciseForm = $('#exercise-form');
const weightForm = $('#weight-form');
const profileForm = $('#profile-form');

const state = {
  user: null,
  dashboard: null,
  foods: [],
  page: 'home',
  date: localDate(),
  chartRange: 'week',
  authMode: 'login',
  toastTimer: null,
};

const exerciseNames = {
  walking: '걷기',
  running: '달리기',
  cycling: '자전거',
  strength: '근력 운동',
};
const exerciseMet = { walking: 3.5, running: 8, cycling: 6.8, strength: 3.5 };
const mealEmojis = { 아침: '☀️', 점심: '🍚', 저녁: '🍲', 간식: '🍎' };
const exerciseEmojis = { walking: '🚶', running: '🏃', cycling: '🚴', strength: '🏋️' };
const svgNS = 'http://www.w3.org/2000/svg';

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateShift(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return result.toISOString().slice(0, 10);
}

function number(value, digits = 0) {
  return Number(value || 0).toLocaleString('ko-KR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function setText(selector, text) {
  const element = $(selector);
  if (element) element.textContent = text;
}

function makeSvg(tag, attributes = {}, text = '') {
  const element = document.createElementNS(svgNS, tag);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  if (text) element.textContent = text;
  return element;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || '요청을 처리하지 못했어요.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function showGlobalError(message = '') {
  const banner = $('#global-error');
  banner.textContent = message;
  banner.hidden = !message;
}

function setAuthMode(mode) {
  state.authMode = mode;
  const registering = mode === 'register';
  $('#login-tab').classList.toggle('active', !registering);
  $('#register-tab').classList.toggle('active', registering);
  $('#login-tab').setAttribute('aria-selected', String(!registering));
  $('#register-tab').setAttribute('aria-selected', String(registering));
  $('#register-fields').hidden = !registering;
  $$('#register-fields input, #register-fields select').forEach((input) => {
    input.required = registering && input.id !== 'register-gender';
  });
  $('#auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  setText('#auth-submit', registering ? '계정 만들기 →' : '로그인 →');
  $('#auth-error').textContent = '';
}

function showAuth(mode = 'login', message = '') {
  state.user = null;
  state.dashboard = null;
  $('#app-view').hidden = true;
  $('#auth-view').hidden = false;
  $('#auth-form').reset();
  setAuthMode(mode);
  $('#auth-error').textContent = message;
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function displayUser(user) {
  state.user = user;
  $('#auth-view').hidden = true;
  $('#app-view').hidden = false;
  setText('#greeting-name', user.name || '안녕하세요');
  setText('#user-name-chip', user.name || '내 정보');
  setText('#user-avatar', (user.name || '나').slice(0, 1));
  setText('#profile-avatar', (user.name || '나').slice(0, 1));
  setText('#profile-display-name', user.name || '내 정보');
  setText('#profile-email', user.email || '');
  $('#profile-name').value = user.name || '';
  $('#profile-age').value = user.age;
  $('#profile-gender').value = user.gender;
  $('#profile-height').value = user.height;
  $('#profile-weight').value = user.currentWeight;
  $('#profile-target').value = user.targetWeight;
  $('#profile-activity').value = user.activity;
}

function setPage(page) {
  if (!['home', 'diet', 'exercise', 'weight', 'profile'].includes(page)) return;
  state.page = page;
  $$('.page').forEach((section) => section.classList.toggle('active', section.dataset.page === page));
  $$('.nav-button').forEach((button) => {
    const active = button.dataset.pageTarget === page;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'profile' && state.user) {
    $('#profile-weight').value = state.user.currentWeight;
  }
}

function calorieTarget(profile) {
  return state.dashboard?.calorieGoal || 1800;
}

function updateFoodPreview() {
  const foodName = foodInput.value.trim();
  const food = state.foods.find((item) => item.name === foodName);
  const amount = Number($('#food-amount').value);
  if (!food) {
    setText('#food-calorie-preview', '— kcal');
    setText('#food-hint', foodName ? '목록에서 음식을 선택하거나 이름을 다시 확인해 주세요.' : '음식 이름을 검색해 선택해 주세요.');
    return;
  }
  const calories = Math.round(food.kcal * amount / 100);
  setText('#food-calorie-preview', `${number(calories)} kcal`);
  setText('#food-hint', `${food.name} · 100g당 약 ${food.kcal}kcal`);
}

function exercisePreview() {
  const type = $('#exercise-type').value;
  const minutes = Number($('#exercise-minutes-input').value);
  const weight = Number(state.dashboard?.profile.currentWeight || state.user?.currentWeight || 60);
  const calories = Math.round((exerciseMet[type] || 0) * 3.5 * weight / 200 * minutes);
  setText('#exercise-calorie-preview', Number.isFinite(calories) && calories > 0 ? `${number(calories)} kcal` : '— kcal');
}

function svgLabel(svg, x, y, text, anchor = 'middle') {
  svg.append(makeSvg('text', {
    x, y, fill: '#9aa49b', 'font-size': 9, 'text-anchor': anchor,
    'font-family': 'DM Sans, Noto Sans KR, sans-serif',
  }, text));
}

function renderWeightChart(container, weights, range, compact = false) {
  container.replaceChildren();
  if (!weights.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-records';
    empty.textContent = '체중을 기록하면 변화 그래프를 볼 수 있어요.';
    container.append(empty);
    return;
  }

  const width = 660;
  const height = compact ? 90 : 230;
  const pad = compact ? { top: 9, right: 8, bottom: 8, left: 8 } : { top: 20, right: 16, bottom: 28, left: 35 };
  const chartWidth = width - pad.left - pad.right;
  const chartHeight = height - pad.top - pad.bottom;
  const minValue = Math.min(...weights.map((item) => item.weight));
  const maxValue = Math.max(...weights.map((item) => item.weight));
  const spread = Math.max(maxValue - minValue, 1);
  const low = minValue - spread * .25;
  const high = maxValue + spread * .25;
  const startDay = Date.parse(`${range.start}T00:00:00Z`);
  const spanDays = Math.max(1, Math.round((Date.parse(`${range.end}T00:00:00Z`) - startDay) / 86400000));
  const points = weights.map((item) => {
    const day = (Date.parse(`${item.date}T00:00:00Z`) - startDay) / 86400000;
    return {
      ...item,
      x: pad.left + Math.max(0, Math.min(1, day / spanDays)) * chartWidth,
      y: pad.top + (1 - (item.weight - low) / (high - low)) * chartHeight,
    };
  });
  const svg = makeSvg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': compact ? '최근 체중 추이' : '날짜별 체중 변화 그래프' });

  if (!compact) {
    for (let i = 0; i < 4; i += 1) {
      const y = pad.top + (chartHeight * i) / 3;
      svg.append(makeSvg('line', { x1: pad.left, x2: width - pad.right, y1: y, y2: y, stroke: '#edf1eb', 'stroke-dasharray': '3 5' }));
      svgLabel(svg, pad.left - 7, y + 3, number(high - ((high - low) * i) / 3, 1), 'end');
    }
    svgLabel(svg, pad.left, height - 7, range.start.slice(5).replace('-', '/'), 'start');
    svgLabel(svg, width - pad.right, height - 7, range.end.slice(5).replace('-', '/'), 'end');
  }

  if (points.length > 1) {
    const d = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
    svg.append(makeSvg('path', {
      d, fill: 'none', stroke: '#81a876', 'stroke-width': compact ? 3 : 2.5,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  }
  points.forEach((point, index) => {
    svg.append(makeSvg('circle', {
      cx: point.x, cy: point.y, r: compact ? 3 : 4,
      fill: '#fff', stroke: '#719a6a', 'stroke-width': 2,
    }));
    if (!compact && (index === 0 || index === points.length - 1 || points.length <= 4)) {
      svgLabel(svg, point.x, point.y - 10, `${number(point.weight, 1)}kg`);
    }
  });
  container.append(svg);
}

function renderExerciseChart(weekExercises, date) {
  const container = $('#exercise-chart');
  container.replaceChildren();
  const width = 520;
  const height = 125;
  const pad = { top: 12, right: 7, bottom: 22, left: 7 };
  const barArea = width - pad.left - pad.right;
  const daily = Array.from({ length: 7 }, (_, index) => {
    const dateKey = dateShift(date, index - 6);
    return {
      date: dateKey,
      total: weekExercises.filter((item) => item.date === dateKey).reduce((sum, item) => sum + item.minutes, 0),
    };
  });
  const max = Math.max(30, ...daily.map((item) => item.total));
  const svg = makeSvg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': '최근 7일 운동 시간 막대 그래프' });
  const gap = 22;
  const barWidth = (barArea - gap * 6) / 7;
  daily.forEach((item, index) => {
    const x = pad.left + index * (barWidth + gap);
    const barHeight = item.total ? Math.max(3, (item.total / max) * 78) : 2;
    const y = height - pad.bottom - barHeight;
    svg.append(makeSvg('rect', {
      x, y, width: barWidth, height: barHeight, rx: 5,
      fill: item.total ? (index === 6 ? '#779b70' : '#d6e4d0') : '#edf1eb',
    }));
    if (item.total) svgLabel(svg, x + barWidth / 2, y - 5, `${item.total}`, 'middle');
    const day = new Date(`${item.date}T12:00:00`);
    svgLabel(svg, x + barWidth / 2, height - 5, ['일', '월', '화', '수', '목', '금', '토'][day.getDay()]);
  });
  container.append(svg);
}

function renderMealRecords(meals) {
  const list = $('#meal-record-list');
  list.replaceChildren();
  setText('#meal-record-count', `${meals.length}개 기록`);
  if (!meals.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-records';
    empty.textContent = '이 날짜에는 식사 기록이 없어요. 먹은 음식을 추가해 보세요.';
    list.append(empty);
    return;
  }
  meals.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'meal-record';
    const emoji = document.createElement('span');
    emoji.className = 'record-emoji';
    emoji.textContent = mealEmojis[item.meal] || '🍽️';
    emoji.setAttribute('aria-hidden', 'true');
    const description = document.createElement('div');
    description.className = 'record-description';
    const title = document.createElement('strong');
    title.textContent = item.food;
    const detail = document.createElement('span');
    detail.textContent = `${item.meal} · ${number(item.amount)}g`;
    description.append(title, detail);
    const calories = document.createElement('span');
    calories.className = 'record-calories';
    calories.textContent = `${number(item.calories)} kcal`;
    const remove = document.createElement('button');
    remove.className = 'record-delete';
    remove.type = 'button';
    remove.textContent = '삭제';
    remove.setAttribute('aria-label', `${item.food} 기록 삭제`);
    remove.addEventListener('click', () => deleteRecord(`/api/meals/${item.id}`, '식사 기록을 삭제했어요.'));
    row.append(emoji, description, calories, remove);
    list.append(row);
  });
}

function renderExerciseRecords(exercises) {
  const list = $('#exercise-record-list');
  list.replaceChildren();
  setText('#exercise-record-count', `${exercises.length}개 기록`);
  if (!exercises.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-records';
    empty.textContent = '아직 운동 기록이 없어요. 오늘 움직인 시간을 기록해 보세요.';
    list.append(empty);
    return;
  }
  exercises.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'exercise-record';
    const emoji = document.createElement('span');
    emoji.className = 'record-sport-icon';
    emoji.textContent = exerciseEmojis[item.type] || '↗';
    emoji.setAttribute('aria-hidden', 'true');
    const description = document.createElement('div');
    description.className = 'record-description';
    const title = document.createElement('strong');
    title.textContent = item.label;
    const detail = document.createElement('span');
    detail.textContent = `${item.time} · ${item.minutes}분`;
    description.append(title, detail);
    const calories = document.createElement('span');
    calories.className = 'record-calories';
    calories.textContent = `−${number(item.calories)} kcal`;
    const remove = document.createElement('button');
    remove.className = 'record-delete';
    remove.type = 'button';
    remove.textContent = '삭제';
    remove.setAttribute('aria-label', `${item.label} 운동 기록 삭제`);
    remove.addEventListener('click', () => deleteRecord(`/api/exercises/${item.id}`, '운동 기록을 삭제했어요.'));
    row.append(emoji, description, calories, remove);
    list.append(row);
  });
}

function renderDashboard(data) {
  state.dashboard = data;
  state.user = data.profile;
  displayUser(data.profile);
  const { meals, exercises, weights, weekExercises, profile } = data;
  const totalCalories = meals.reduce((sum, item) => sum + item.calories, 0);
  const totalMinutes = exercises.reduce((sum, item) => sum + item.minutes, 0);
  const goal = data.calorieGoal;
  const caloriePercent = Math.round((totalCalories / goal) * 100);
  const mealPercent = Math.min(100, caloriePercent);
  const exercisePercent = Math.min(100, Math.round((totalMinutes / 30) * 100));
  const dailyPercent = Math.round((mealPercent + exercisePercent) / 2);

  $('#active-date').value = state.date;
  setText('#today-label', new Date(`${state.date}T12:00:00`).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }) + ' · 오늘의 작은 선택이 건강한 습관이 돼요.');
  setText('#calorie-eaten', number(totalCalories));
  setText('#calorie-goal', number(goal));
  setText('#calorie-remaining', totalCalories <= goal ? `${number(goal - totalCalories)} kcal 남았어요` : `${number(totalCalories - goal)} kcal 초과 기록 · 다음 끼니를 거르지 마세요`);
  setText('#calorie-progress-text', `${caloriePercent}%`);
  $('#calorie-progress-bar').style.width = `${Math.min(100, caloriePercent)}%`;
  const degrees = Math.min(100, caloriePercent) * 3.6;
  $('#calorie-ring').style.background = `conic-gradient(#83a876 0deg, #83a876 ${degrees}deg, #edf2eb ${degrees}deg, #edf2eb 360deg)`;
  setText('#daily-score', `${dailyPercent}%`);
  setText('#meal-score', `${mealPercent}%`);
  setText('#exercise-score', `${exercisePercent}%`);
  setText('#habit-note', dailyPercent >= 100 ? '오늘의 목표를 모두 채웠어요. 충분한 휴식도 챙겨요.' : '식사와 움직임을 부담 없이 기록해 보세요.');

  const currentWeight = data.latestWeight?.weight ?? profile.currentWeight;
  const currentDate = data.latestWeight?.date || state.date;
  const initialWeight = data.firstWeight?.weight ?? currentWeight;
  const change = initialWeight - currentWeight;
  const remaining = Math.max(0, currentWeight - profile.targetWeight);
  setText('#home-current-weight', `${number(currentWeight, 1)} kg`);
  setText('#home-remaining-weight', `${number(remaining, 1)} kg`);
  setText('#home-total-loss', `${change >= 0 ? '−' : '+'}${number(Math.abs(change), 1)} kg`);
  setText('#weight-current', `${number(currentWeight, 1)} kg`);
  setText('#weight-current-date', `${currentDate.slice(5).replace('-', '/')} 기록`);
  setText('#weight-target', `${number(profile.targetWeight, 1)} kg`);
  setText('#weight-start', `${number(initialWeight, 1)} kg`);
  setText('#weight-remaining', remaining === 0 ? '목표 달성' : `${number(remaining, 1)} kg`);
  setText('#weight-total-change', `총 ${change >= 0 ? '감량' : '증가'} ${number(Math.abs(change), 1)} kg`);
  const weightToday = weights.find((item) => item.date === state.date);
  setText('#today-weight-status', weightToday ? `${number(weightToday.weight, 1)}kg` : '아직 없음');
  setText('#today-meal-count', `${meals.length}개`);
  setText('#today-exercise-count', `${number(totalMinutes)}분`);

  const weekRange = { start: dateShift(state.date, -6), end: state.date };
  const weekWeights = weights.filter((item) => item.date >= weekRange.start);
  renderWeightChart($('#home-weight-chart'), weekWeights, weekRange, true);
  const rangeStart = dateShift(state.date, state.chartRange === 'week' ? -6 : -29);
  const rangeWeights = weights.filter((item) => item.date >= rangeStart);
  const range = { start: rangeStart, end: state.date };
  renderWeightChart($('#weight-chart'), rangeWeights, range);
  const delta = rangeWeights.length > 1 ? rangeWeights.at(-1).weight - rangeWeights[0].weight : 0;
  setText('#weight-chart-summary', rangeWeights.length < 2
    ? '체중을 두 번 이상 기록하면 변화 흐름을 확인할 수 있어요.'
    : `${state.chartRange === 'week' ? '최근 7일' : '최근 30일'} ${delta > 0 ? `${number(delta, 1)}kg 증가` : delta < 0 ? `${number(Math.abs(delta), 1)}kg 감소` : '변화 없음'} · 일별 변화보다 전체 흐름을 살펴봐요.`);
  setText('#weekly-exercise-minutes', number(weekExercises.reduce((sum, item) => sum + item.minutes, 0)));
  renderExerciseChart(weekExercises, state.date);

  const coach = data.coach;
  setText('#coach-main', coach.mealFeedback);
  setText('#coach-tip-title', totalMinutes ? '오늘의 움직임 추천' : '오늘의 운동 추천');
  setText('#coach-tip', totalMinutes ? coach.exerciseRecommendation : `${coach.exerciseRecommendation} ${coach.habitTip}`);
  setText('#weekly-coach', coach.weeklyAnalysis);

  const mealTotals = { 아침: 0, 점심: 0, 저녁: 0, 간식: 0 };
  meals.forEach((item) => { mealTotals[item.meal] += item.calories; });
  $('#diet-total-calories').textContent = number(totalCalories);
  $('#diet-calorie-goal').textContent = number(goal);
  $('#diet-progress-bar').style.width = `${Math.min(100, caloriePercent)}%`;
  setText('#diet-progress-note', totalCalories > goal
    ? '참고 목표를 넘었어요. 다음 식사를 건너뛰지 말고 평소 리듬을 유지해요.'
    : `${number(goal - totalCalories)} kcal 정도 남았어요 · 개인 정보 기반 참고 목표예요.`);
  setText('#diet-date-label', state.date.slice(5).replace('-', '/'));
  const totalsContainer = $('#meal-totals');
  totalsContainer.replaceChildren();
  Object.entries(mealTotals).forEach(([meal, kcal]) => {
    const row = document.createElement('div');
    row.className = 'meal-total-row';
    const label = document.createElement('span');
    label.textContent = meal;
    const amount = document.createElement('strong');
    amount.textContent = `${number(kcal)} kcal`;
    row.append(label, amount);
    totalsContainer.append(row);
  });
  renderMealRecords(meals);
  renderExerciseRecords(exercises);
  const weightInput = $('#weight-entry');
  weightInput.value = weightToday ? weightToday.weight : '';
  exercisePreview();
}

async function loadDashboard() {
  if (!state.user) return;
  showGlobalError('');
  try {
    const data = await api(`/api/dashboard?date=${encodeURIComponent(state.date)}`);
    renderDashboard(data);
  } catch (error) {
    if (error.status === 401) {
      showAuth('login', '로그인이 만료됐어요. 다시 로그인해 주세요.');
      return;
    }
    showGlobalError(error.message);
  }
}

async function deleteRecord(path, message) {
  try {
    await api(path, { method: 'DELETE' });
    await loadDashboard();
    showToast(message);
  } catch (error) {
    showGlobalError(error.message);
  }
}

async function loadFoods() {
  try {
    const result = await api('/api/foods');
    state.foods = result.foods;
    const list = $('#food-options');
    list.replaceChildren();
    state.foods.forEach((food) => {
      const option = document.createElement('option');
      option.value = food.name;
      option.label = `${food.kcal} kcal / 100g`;
      list.append(option);
    });
    updateFoodPreview();
  } catch (error) {
    showGlobalError(error.message);
  }
}

function fillProfile(user) {
  $('#profile-name').value = user.name || '';
  $('#profile-age').value = user.age;
  $('#profile-gender').value = user.gender;
  $('#profile-height').value = user.height;
  $('#profile-weight').value = user.currentWeight;
  $('#profile-target').value = user.targetWeight;
  $('#profile-activity').value = user.activity;
}

$('#login-tab').addEventListener('click', () => setAuthMode('login'));
$('#register-tab').addEventListener('click', () => setAuthMode('register'));

$('#auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#auth-submit');
  const registering = state.authMode === 'register';
  const body = {
    email: $('#auth-email').value.trim(),
    password: $('#auth-password').value,
  };
  if (registering) {
    body.name = $('#register-name').value.trim();
    body.age = Number($('#register-age').value);
    body.gender = $('#register-gender').value;
    body.height = Number($('#register-height').value);
    body.weight = Number($('#register-weight').value);
    body.targetWeight = Number($('#register-target').value);
    body.activity = $('#register-activity').value;
    body.date = localDate();
  }
  $('#auth-error').textContent = '';
  button.disabled = true;
  button.textContent = registering ? '계정을 만들고 있어요…' : '로그인 중…';
  try {
    const result = await api(registering ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
    displayUser(result.user);
    state.date = localDate();
    $('#active-date').value = state.date;
    await loadFoods();
    await loadDashboard();
    setPage('home');
    showToast(registering ? '가입을 환영해요! 건강한 기록을 시작해요.' : '다시 만나 반가워요.');
  } catch (error) {
    $('#auth-error').textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = registering ? '계정 만들기 →' : '로그인 →';
  }
});

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch {}
  showAuth('login', '안전하게 로그아웃했어요.');
}

$('#logout-button').addEventListener('click', logout);
$('#profile-logout').addEventListener('click', logout);
$('#top-profile').addEventListener('click', () => setPage('profile'));

$$('.nav-button').forEach((button) => {
  button.addEventListener('click', () => setPage(button.dataset.pageTarget));
});
$$('[data-go]').forEach((button) => button.addEventListener('click', () => setPage(button.dataset.go)));

$('#active-date').value = state.date;
$('#active-date').addEventListener('change', () => {
  if (!$('#active-date').value) return;
  state.date = $('#active-date').value;
  loadDashboard();
});

foodInput.addEventListener('input', updateFoodPreview);
$('#food-amount').addEventListener('input', updateFoodPreview);
mealForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!mealForm.reportValidity()) return;
  const food = state.foods.find((item) => item.name === foodInput.value.trim());
  if (!food) {
    setText('#food-hint', '음식 목록에서 등록된 음식을 선택해 주세요.');
    foodInput.focus();
    return;
  }
  try {
    await api('/api/meals', {
      method: 'POST',
      body: {
        date: state.date,
        meal: $('#meal-type').value,
        foodId: food.id,
        amount: Number($('#food-amount').value),
      },
    });
    mealForm.reset();
    $('#food-amount').value = 100;
    updateFoodPreview();
    await loadDashboard();
    showToast('식사 기록을 저장했어요.');
  } catch (error) {
    showGlobalError(error.message);
  }
});

$('#exercise-type').addEventListener('change', exercisePreview);
$('#exercise-minutes-input').addEventListener('input', exercisePreview);
exerciseForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!exerciseForm.reportValidity()) return;
  try {
    await api('/api/exercises', {
      method: 'POST',
      body: {
        date: state.date,
        type: $('#exercise-type').value,
        time: $('#exercise-time').value,
        minutes: Number($('#exercise-minutes-input').value),
      },
    });
    $('#exercise-minutes-input').value = 30;
    exercisePreview();
    await loadDashboard();
    showToast('운동 기록을 저장했어요.');
  } catch (error) {
    showGlobalError(error.message);
  }
});

weightForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!weightForm.reportValidity()) return;
  try {
    await api('/api/weights', {
      method: 'POST',
      body: { date: state.date, weight: Number($('#weight-entry').value) },
    });
    await loadDashboard();
    showToast('체중 기록을 저장했어요.');
  } catch (error) {
    showGlobalError(error.message);
  }
});

$$('.segment').forEach((button) => {
  button.addEventListener('click', () => {
    state.chartRange = button.dataset.range;
    $$('.segment').forEach((item) => item.classList.toggle('active', item === button));
    if (state.dashboard) renderDashboard(state.dashboard);
  });
});

profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!profileForm.reportValidity()) return;
  const body = {
    name: $('#profile-name').value.trim(),
    age: Number($('#profile-age').value),
    gender: $('#profile-gender').value,
    height: Number($('#profile-height').value),
    weight: Number($('#profile-weight').value),
    targetWeight: Number($('#profile-target').value),
    activity: $('#profile-activity').value,
    date: localDate(),
  };
  $('#profile-error').textContent = '';
  try {
    const result = await api('/api/profile', { method: 'PUT', body });
    state.user = result.user;
    await loadDashboard();
    showToast('내 정보를 업데이트했어요.');
  } catch (error) {
    $('#profile-error').textContent = error.message;
  }
});

async function startApp() {
  $('#active-date').value = state.date;
  try {
    const result = await api('/api/me');
    if (!result.user) {
      showAuth('login');
      return;
    }
    displayUser(result.user);
    await loadFoods();
    await loadDashboard();
    setPage('home');
  } catch (error) {
    showAuth('login');
    showGlobalError(error.message);
    $('#auth-error').textContent = '서버에 연결할 수 없어요. 서버가 실행 중인지 확인해 주세요.';
  }
}

setAuthMode('login');
startApp();
