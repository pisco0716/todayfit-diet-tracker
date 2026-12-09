'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 4173);
const ROOT = __dirname;
const DB_PATH = process.env.DIET_DB_PATH || path.join(ROOT, 'data', 'todayfit.sqlite');
const SESSION_COOKIE = 'todayfit_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const DAY_MS = 86400000;

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    age INTEGER NOT NULL CHECK(age BETWEEN 18 AND 100),
    gender TEXT NOT NULL CHECK(gender IN ('female', 'male', 'other')),
    height REAL NOT NULL CHECK(height BETWEEN 100 AND 230),
    current_weight REAL NOT NULL CHECK(current_weight BETWEEN 25 AND 300),
    starting_weight REAL NOT NULL CHECK(starting_weight BETWEEN 25 AND 300),
    starting_date TEXT NOT NULL,
    target_weight REAL NOT NULL CHECK(target_weight BETWEEN 25 AND 300),
    activity TEXT NOT NULL CHECK(activity IN ('low', 'light', 'moderate', 'high')),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS meal_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    meal TEXT NOT NULL CHECK(meal IN ('아침', '점심', '저녁', '간식')),
    food_id TEXT NOT NULL,
    food_name TEXT NOT NULL,
    amount_grams REAL NOT NULL CHECK(amount_grams > 0 AND amount_grams <= 3000),
    calories INTEGER NOT NULL CHECK(calories >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS meal_user_date ON meal_entries(user_id, date);
  CREATE TABLE IF NOT EXISTS exercise_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('walking', 'running', 'cycling', 'strength')),
    time TEXT NOT NULL DEFAULT '19:00',
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 600),
    calories INTEGER NOT NULL CHECK(calories >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS exercise_user_date ON exercise_entries(user_id, date);
  CREATE TABLE IF NOT EXISTS weight_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    weight REAL NOT NULL CHECK(weight BETWEEN 25 AND 300),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, date)
  );
  CREATE INDEX IF NOT EXISTS weight_user_date ON weight_entries(user_id, date);
`);

function addColumnIfMissing(table, name, declaration) {
  const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name));
  if (!columns.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${declaration}`);
}
addColumnIfMissing('profiles', 'starting_weight', 'REAL');
db.exec('UPDATE profiles SET starting_weight = current_weight WHERE starting_weight IS NULL');
addColumnIfMissing('profiles', 'starting_date', "TEXT NOT NULL DEFAULT '1970-01-01'");
db.exec("UPDATE profiles SET starting_date = date(updated_at) WHERE starting_date = '1970-01-01'");
addColumnIfMissing('exercise_entries', 'time', "TEXT NOT NULL DEFAULT '19:00'");

const foods = [
  ['brown-rice', '현미밥', 152, '🍚'], ['white-rice', '흰쌀밥', 150, '🍚'],
  ['chicken-breast', '닭가슴살', 165, '🍗'], ['egg', '달걀', 143, '🥚'],
  ['tofu', '두부', 80, '⬜'], ['salmon', '연어구이', 206, '🐟'],
  ['mackerel', '고등어구이', 230, '🐟'], ['sweet-potato', '고구마', 128, '🍠'],
  ['banana', '바나나', 89, '🍌'], ['apple', '사과', 52, '🍎'],
  ['greek-yogurt', '그릭요거트', 97, '🥣'], ['plain-yogurt', '플레인 요거트', 63, '🥣'],
  ['oatmeal', '오트밀', 68, '🥣'], ['whole-wheat-bread', '통밀빵', 247, '🍞'],
  ['salad', '샐러드 채소', 25, '🥗'], ['spinach', '시금치나물', 45, '🥬'],
  ['kimchi', '김치', 25, '🥬'], ['almonds', '아몬드', 579, '🥜'],
  ['milk', '우유', 61, '🥛'], ['soy-milk', '두유', 54, '🥛'],
  ['beef', '소고기 구이', 217, '🥩'], ['pork', '돼지고기 구이', 242, '🥩'],
  ['potato', '감자', 77, '🥔'], ['avocado', '아보카도', 160, '🥑'],
  ['protein-shake', '단백질 음료', 70, '🥤'], ['ramen', '라면', 436, '🍜'],
  ['tteokbokki', '떡볶이', 150, '🍲'], ['kimchi-stew', '김치찌개', 60, '🍲'],
  ['doenjang-stew', '된장찌개', 60, '🍲'],
].map(([id, name, kcal, emoji]) => ({ id, name, kcal, emoji }));
const foodById = new Map(foods.map((food) => [food.id, food]));
const activityFactor = { low: 1.2, light: 1.375, moderate: 1.55, high: 1.725 };
const met = { walking: 3.5, running: 8, cycling: 6.8, strength: 3.5 };
const sportName = { walking: '걷기', running: '달리기', cycling: '자전거', strength: '근력 운동' };
const loginAttempts = new Map();

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(JSON.stringify(payload));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function readCookie(request, cookieName) {
  for (const part of (request.headers.cookie || '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === cookieName) return decodeURIComponent(value.join('='));
  }
  return null;
}

function cookieHeader(token, maxAge = SESSION_SECONDS) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function issueSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)').run(
    sha256(token), userId, Date.now() + SESSION_SECONDS * 1000,
  );
  return token;
}

function authenticatedUser(request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 128) return null;
  return db.prepare(`
    SELECT u.id, u.email FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(sha256(token), Date.now()) || null;
}

function getProfile(userId) {
  return db.prepare(`
    SELECT name, age, gender, height, current_weight AS currentWeight,
      starting_weight AS startingWeight, starting_date AS startingDate,
      target_weight AS targetWeight, activity
    FROM profiles WHERE user_id = ?
  `).get(userId) || null;
}

function serializeUser(user, profile) {
  return { id: user.id, email: user.email, ...profile };
}

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function offsetDate(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function inRange(value, min, max) {
  return Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;
}

function profileFrom(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const profile = {
    name,
    age: Number(body.age),
    gender: body.gender,
    height: Number(body.height),
    weight: Number(body.weight ?? body.currentWeight),
    targetWeight: Number(body.targetWeight),
    activity: body.activity,
  };
  if (!name || name.length > 40) return { error: '이름은 1~40자로 입력해 주세요.' };
  if (!Number.isInteger(profile.age) || profile.age < 18 || profile.age > 100) return { error: '만 18세 이상 나이를 입력해 주세요.' };
  if (!['female', 'male', 'other'].includes(profile.gender)) return { error: '성별을 선택해 주세요.' };
  if (!inRange(profile.height, 100, 230)) return { error: '키를 확인해 주세요.' };
  if (!inRange(profile.weight, 25, 300)) return { error: '현재 체중을 확인해 주세요.' };
  if (!inRange(profile.targetWeight, 25, 300)) return { error: '목표 체중을 확인해 주세요.' };
  if (!Object.hasOwn(activityFactor, profile.activity)) return { error: '활동량을 선택해 주세요.' };
  return profile;
}

function calorieGoal(profile) {
  const adjustment = profile.gender === 'male' ? 5 : profile.gender === 'female' ? -161 : -78;
  const bmr = 10 * profile.currentWeight + 6.25 * profile.height - 5 * profile.age + adjustment;
  return Math.max(1500, Math.round((bmr * activityFactor[profile.activity] - 250) / 50) * 50);
}

function weightOn(userId, date, fallback) {
  return db.prepare('SELECT weight FROM weight_entries WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1')
    .get(userId, date)?.weight ?? fallback;
}

async function requestBody(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 1_000_000) throw Object.assign(new Error('요청이 너무 커요.'), { status: 413 });
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error('요청 형식이 올바르지 않아요.'), { status: 400 });
  }
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === request.headers.host && ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function mealData(row) {
  return {
    id: row.id, date: row.date, meal: row.meal, foodId: row.food_id,
    food: row.food_name, amount: row.amount_grams, calories: row.calories,
  };
}

function exerciseData(row) {
  return {
    id: row.id, date: row.date, type: row.type, label: sportName[row.type],
    time: row.time || '19:00', minutes: row.minutes, calories: row.calories,
  };
}

function coachFor(profile, goal, meals, exercises, weights, weeklyExercises) {
  const intake = meals.reduce((sum, meal) => sum + meal.calories, 0);
  const minutes = exercises.reduce((sum, exercise) => sum + exercise.minutes, 0);
  let mealFeedback = !meals.length
    ? '아직 식사 기록이 없어요. 다음 끼니부터 편안하게 기록해 보세요.'
    : intake < goal * .55
      ? '현재 섭취량이 참고 목표보다 낮게 기록됐어요. 무리하게 줄이지 말고 균형 잡힌 식사를 챙겨 주세요.'
      : intake <= goal * 1.05
        ? '참고 목표에 가까운 흐름이에요. 포만감을 살피며 여러 음식을 골고루 드세요.'
        : '오늘 섭취량이 참고 목표를 넘었어요. 다음 끼니를 거르지 말고 평소 리듬을 이어가요.';
  let exerciseRecommendation = minutes >= 30
    ? '오늘 움직임을 잘 채웠어요. 가벼운 스트레칭과 휴식으로 마무리해요.'
    : minutes > 0
      ? `오늘 ${minutes}분 움직였어요. 컨디션이 괜찮다면 편안한 산책을 더해 보세요.`
      : '오늘은 10~20분 편안한 걷기부터 시작해 보세요.';
  if (profile.currentWeight * 10000 / (profile.height * profile.height) >= 30) {
    exerciseRecommendation = '운동을 새로 시작하기 전 안전한 강도를 의료 전문가와 상의해 보세요.';
  }
  const weeklyMinutes = weeklyExercises.reduce((sum, exercise) => sum + exercise.minutes, 0);
  const datedWeights = weights.filter((item) => item.weight);
  let weeklyAnalysis = `이번 주 ${weeklyExercises.length}회, 총 ${weeklyMinutes}분 움직였어요. 기록을 이어가는 것 자체가 좋은 시작이에요.`;
  if (datedWeights.length >= 2) {
    const change = datedWeights.at(-1).weight - datedWeights[0].weight;
    const trend = change < -.05 ? `${Math.abs(change).toFixed(1)}kg 내려갔어요`
      : change > .05 ? `${change.toFixed(1)}kg 올라갔어요` : '비슷한 흐름이에요';
    weeklyAnalysis = `최근 체중 기록은 ${trend}. 하루 변화보다 몇 주간의 흐름과 컨디션을 함께 봐 주세요. 이번 주 운동은 ${weeklyMinutes}분이에요.`;
  }
  const targetBmi = profile.targetWeight * 10000 / (profile.height * profile.height);
  const habitTip = targetBmi < 18.5
    ? '설정한 목표 체중이 BMI 참고 범위보다 낮을 수 있어요. 감량 전에 의료 전문가와 상의해 주세요.'
    : intake > goal * 1.15
      ? '섭취량을 보상하려고 끼니를 거르지 마세요. 다음 식사에서 단백질과 채소를 챙겨요.'
      : minutes === 0
        ? '식사 후 10분 산책처럼 일상에서 편안하게 할 수 있는 움직임부터 골라 보세요.'
        : '식사 시간을 일정하게 하고 물과 채소를 곁들이는 작은 습관을 이어가요.';
  return { mealFeedback, exerciseRecommendation, weeklyAnalysis, habitTip };
}

function dashboard(user, date) {
  const profile = getProfile(user.id);
  const effectiveWeight = weightOn(user.id, date, profile.startingWeight || profile.currentWeight);
  const activeProfile = { ...profile, currentWeight: effectiveWeight };
  const meals = db.prepare('SELECT * FROM meal_entries WHERE user_id = ? AND date = ? ORDER BY id DESC').all(user.id, date).map(mealData);
  const exercises = db.prepare('SELECT * FROM exercise_entries WHERE user_id = ? AND date = ? ORDER BY id DESC').all(user.id, date).map(exerciseData);
  const weights = db.prepare('SELECT date, weight FROM weight_entries WHERE user_id = ? AND date <= ? ORDER BY date ASC').all(user.id, date);
  const firstWeight = profile.startingWeight
    ? { date: profile.startingDate, weight: profile.startingWeight }
    : db.prepare('SELECT date, weight FROM weight_entries WHERE user_id = ? ORDER BY date ASC LIMIT 1').get(user.id);
  const latestWeight = weights.length ? weights[weights.length - 1] : null;
  const weekExercises = db.prepare(`
    SELECT * FROM exercise_entries
    WHERE user_id = ? AND date <= ? AND date >= ?
    ORDER BY date ASC
  `).all(user.id, date, offsetDate(date, -6)).map(exerciseData);
  const goal = calorieGoal(activeProfile);
  return {
    profile: serializeUser(user, activeProfile),
    date,
    calorieGoal: goal,
    meals,
    exercises,
    weights,
    firstWeight: firstWeight || null,
    latestWeight: latestWeight || null,
    weekExercises,
    coach: coachFor(activeProfile, goal, meals, exercises, weights, weekExercises),
  };
}

function sendStatic(response, pathname) {
  let relative;
  try {
    relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  } catch {
    response.writeHead(400).end('Bad request');
    return;
  }
  const filePath = path.resolve(ROOT, relative);
  const dataPath = `${path.resolve(ROOT, 'data')}${path.sep}`;
  if (!filePath.startsWith(`${ROOT}${path.sep}`) || filePath.startsWith(dataPath) || /\.(sqlite|sqlite-wal|sqlite-shm)$/i.test(filePath)) {
    response.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(filePath, (error, contents) => {
    if (error) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' })[path.extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'self'; frame-ancestors 'none'",
    });
    response.end(contents);
  });
}

async function apiRoute(request, response, url) {
  const { pathname } = url;
  const method = request.method;
  if (method !== 'GET' && !sameOrigin(request)) {
    sendJson(response, 403, { error: '요청 출처를 확인할 수 없어요.' });
    return;
  }
  if (pathname === '/api/health' && method === 'GET') {
    sendJson(response, 200, { ok: true });
    return;
  }
  if (pathname === '/api/foods' && method === 'GET') {
    const query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase('ko');
    sendJson(response, 200, { foods: foods.filter((food) => !query || food.name.toLocaleLowerCase('ko').includes(query)).slice(0, 30) });
    return;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await requestBody(request);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      sendJson(response, 400, { error: '올바른 이메일 주소를 입력해 주세요.' }); return;
    }
    if (password.length < 8 || password.length > 128) {
      sendJson(response, 400, { error: '비밀번호는 8~128자로 입력해 주세요.' }); return;
    }
    const profile = profileFrom(body);
    if (profile.error) { sendJson(response, 400, { error: profile.error }); return; }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    try {
      db.exec('BEGIN');
      const result = db.prepare('INSERT INTO users(email, password_hash, password_salt) VALUES(?, ?, ?)').run(email, hash, salt);
      const userId = Number(result.lastInsertRowid);
      const date = isDate(body.date) ? body.date : new Date().toISOString().slice(0, 10);
      db.prepare(`
        INSERT INTO profiles(user_id, name, age, gender, height, current_weight, starting_weight, starting_date, target_weight, activity)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(userId, profile.name, profile.age, profile.gender, profile.height, profile.weight, profile.weight, date, profile.targetWeight, profile.activity);
      db.prepare('INSERT INTO weight_entries(user_id, date, weight) VALUES(?, ?, ?)').run(userId, date, profile.weight);
      db.exec('COMMIT');
      const token = issueSession(userId);
      sendJson(response, 201, { user: serializeUser({ id: userId, email }, { ...profile, currentWeight: profile.weight, startingWeight: profile.weight, startingDate: date }) }, { 'Set-Cookie': cookieHeader(token) });
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      if (String(error.message).includes('UNIQUE')) sendJson(response, 409, { error: '이미 가입된 이메일이에요. 로그인해 주세요.' });
      else throw error;
    }
    return;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await requestBody(request);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const attemptKey = `${request.socket.remoteAddress}:${email}`;
    const attempt = loginAttempts.get(attemptKey) || { count: 0, start: Date.now() };
    if (Date.now() - attempt.start > 60_000) { attempt.count = 0; attempt.start = Date.now(); }
    if (attempt.count >= 8) { sendJson(response, 429, { error: '로그인 시도가 많아요. 잠시 후 다시 시도해 주세요.' }); return; }
    const row = db.prepare('SELECT id, email, password_hash, password_salt FROM users WHERE email = ?').get(email);
    let valid = false;
    if (row && password.length <= 128) {
      valid = crypto.timingSafeEqual(crypto.scryptSync(password, row.password_salt, 64), Buffer.from(row.password_hash, 'hex'));
    } else {
      crypto.scryptSync(password.slice(0, 128) || 'invalid', 'todayfit-invalid-salt', 64);
    }
    if (!valid) {
      attempt.count += 1; loginAttempts.set(attemptKey, attempt);
      sendJson(response, 401, { error: '이메일 또는 비밀번호를 확인해 주세요.' }); return;
    }
    loginAttempts.delete(attemptKey);
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    const token = issueSession(row.id);
    sendJson(response, 200, { user: serializeUser(row, getProfile(row.id)) }, { 'Set-Cookie': cookieHeader(token) });
    return;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const token = readCookie(request, SESSION_COOKIE);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    sendJson(response, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
    return;
  }

  if (pathname === '/api/me' && method === 'GET') {
    const user = authenticatedUser(request);
    sendJson(response, 200, { user: user ? serializeUser(user, getProfile(user.id)) : null });
    return;
  }

  const user = authenticatedUser(request);
  if (!user) { sendJson(response, 401, { error: '로그인이 필요해요.' }); return; }

  if (pathname === '/api/dashboard' && method === 'GET') {
    const date = url.searchParams.get('date');
    if (!isDate(date)) { sendJson(response, 400, { error: '날짜 형식이 올바르지 않아요.' }); return; }
    sendJson(response, 200, dashboard(user, date));
    return;
  }

  if (pathname === '/api/profile' && method === 'PUT') {
    const body = await requestBody(request);
    const profile = profileFrom(body);
    if (profile.error) { sendJson(response, 400, { error: profile.error }); return; }
    db.prepare(`
      UPDATE profiles SET name = ?, age = ?, gender = ?, height = ?, current_weight = ?,
        target_weight = ?, activity = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
    `).run(profile.name, profile.age, profile.gender, profile.height, profile.weight, profile.targetWeight, profile.activity, user.id);
    const date = isDate(body.date) ? body.date : new Date().toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO weight_entries(user_id, date, weight) VALUES(?, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET weight = excluded.weight
    `).run(user.id, date, profile.weight);
    sendJson(response, 200, { user: serializeUser(user, { ...profile, currentWeight: profile.weight, ...getProfile(user.id) }) });
    return;
  }

  if (pathname === '/api/meals' && method === 'POST') {
    const body = await requestBody(request);
    const food = foodById.get(body.foodId);
    if (!isDate(body.date) || !['아침', '점심', '저녁', '간식'].includes(body.meal) || !food || !inRange(body.amount, 1, 3000)) {
      sendJson(response, 400, { error: '식사 종류, 음식, 양을 확인해 주세요.' }); return;
    }
    const amount = Number(body.amount);
    const calories = Math.round(food.kcal * amount / 100);
    const result = db.prepare(`
      INSERT INTO meal_entries(user_id, date, meal, food_id, food_name, amount_grams, calories)
      VALUES(?, ?, ?, ?, ?, ?, ?)
    `).run(user.id, body.date, body.meal, food.id, food.name, amount, calories);
    sendJson(response, 201, { meal: { id: Number(result.lastInsertRowid), date: body.date, meal: body.meal, foodId: food.id, food: food.name, amount, calories } });
    return;
  }

  const mealId = pathname.match(/^\/api\/meals\/(\d+)$/);
  if (mealId && method === 'DELETE') {
    const result = db.prepare('DELETE FROM meal_entries WHERE id = ? AND user_id = ?').run(Number(mealId[1]), user.id);
    sendJson(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: '기록을 찾을 수 없어요.' });
    return;
  }

  if (pathname === '/api/exercises' && method === 'POST') {
    const body = await requestBody(request);
    if (!isDate(body.date) || !Object.hasOwn(met, body.type) || !Number.isInteger(Number(body.minutes)) || !inRange(body.minutes, 1, 600) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time || '')) {
      sendJson(response, 400, { error: '운동 종류, 시간, 날짜를 확인해 주세요.' }); return;
    }
    const minutes = Number(body.minutes);
    const weight = weightOn(user.id, body.date, getProfile(user.id).currentWeight);
    const calories = Math.round(met[body.type] * 3.5 * weight / 200 * minutes);
    const result = db.prepare(`
      INSERT INTO exercise_entries(user_id, date, type, time, minutes, calories) VALUES(?, ?, ?, ?, ?, ?)
    `).run(user.id, body.date, body.type, body.time, minutes, calories);
    sendJson(response, 201, { exercise: { id: Number(result.lastInsertRowid), date: body.date, type: body.type, label: sportName[body.type], time: body.time, minutes, calories } });
    return;
  }

  const exerciseId = pathname.match(/^\/api\/exercises\/(\d+)$/);
  if (exerciseId && method === 'DELETE') {
    const result = db.prepare('DELETE FROM exercise_entries WHERE id = ? AND user_id = ?').run(Number(exerciseId[1]), user.id);
    sendJson(response, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: '기록을 찾을 수 없어요.' });
    return;
  }

  if (pathname === '/api/weights' && method === 'POST') {
    const body = await requestBody(request);
    if (!isDate(body.date) || !inRange(body.weight, 25, 300)) { sendJson(response, 400, { error: '체중과 날짜를 확인해 주세요.' }); return; }
    const weight = Number(body.weight);
    db.prepare(`
      INSERT INTO weight_entries(user_id, date, weight) VALUES(?, ?, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET weight = excluded.weight
    `).run(user.id, body.date, weight);
    const latest = db.prepare('SELECT weight FROM weight_entries WHERE user_id = ? ORDER BY date DESC LIMIT 1').get(user.id);
    db.prepare('UPDATE profiles SET current_weight = ? WHERE user_id = ?').run(latest.weight, user.id);
    sendJson(response, 200, { weight: { date: body.date, weight } });
    return;
  }

  sendJson(response, 404, { error: '요청한 주소를 찾을 수 없어요.' });
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await apiRoute(request, response, url);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }
    sendStatic(response, url.pathname);
  } catch (error) {
    console.error('요청 처리 오류:', error.message);
    if (!response.headersSent) sendJson(response, error.status || 500, { error: error.status ? error.message : '서버에서 문제가 발생했어요.' });
    else response.destroy();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`오늘핏 서버: http://127.0.0.1:${PORT}`);
  console.log(`SQLite DB: ${DB_PATH}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    db.close();
    server.close(() => process.exit(0));
  });
}
