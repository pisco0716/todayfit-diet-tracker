const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('계정, 기록 계산, 저장 복원 및 사용자별 격리', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'todayfit-test-'));
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.resolve(__dirname, '..', 'server.js')], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DIET_DB_PATH: path.join(directory, 'test.sqlite') },
    stdio: 'ignore',
  });
  t.after(async () => {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) resolve();
      else {
        child.once('exit', resolve);
        setTimeout(resolve, 1500);
      }
    });
    fs.rmSync(directory, { recursive: true, force: true });
  });

  async function waitForServer() {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await fetch(`${origin}/api/health`);
        if (response.ok) return;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('테스트 서버가 시작되지 않았어요.');
  }
  await waitForServer();
  const htmlResponse = await fetch(`${origin}/`);
  const html = await htmlResponse.text();
  assert.equal(htmlResponse.status, 200, '대시보드 페이지 제공');
  assert.match(html, /width=device-width/, '모바일 viewport 설정');
  assert.match(html, /data-page-target="profile"/, '하단 마이페이지 메뉴 제공');
  const cssResponse = await fetch(`${origin}/dashboard.css`);
  const css = await cssResponse.text();
  assert.match(css, /max-width: 480px/, '모바일 반응형 스타일 제공');

  async function request(route, { method = 'GET', body, cookie } = {}) {
    const response = await fetch(`${origin}${route}`, {
      method,
      headers: {
        Origin: origin,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json();
    const setCookie = response.headers.get('set-cookie');
    return { response, payload, cookie: setCookie?.split(';')[0] || cookie };
  }

  const date = new Date().toISOString().slice(0, 10);
  const profile = {
    email: 'hana@example.com',
    password: 'test-password-123',
    name: '하나',
    age: 29,
    gender: 'female',
    height: 165,
    weight: 70,
    targetWeight: 65,
    activity: 'light',
    date,
  };

  const anonymous = await request(`/api/dashboard?date=${date}`);
  assert.equal(anonymous.response.status, 401, '비로그인 요청에는 개인 기록을 주지 않음');

  const registered = await request('/api/auth/register', { method: 'POST', body: profile });
  assert.equal(registered.response.status, 201);
  assert.ok(registered.cookie, '로그인 세션 쿠키 발급');
  const userOneCookie = registered.cookie;

  const duplicate = await request('/api/auth/register', { method: 'POST', body: profile });
  assert.equal(duplicate.response.status, 409);
  const wrongPassword = await request('/api/auth/login', {
    method: 'POST',
    body: { email: profile.email, password: 'incorrect-password' },
  });
  assert.equal(wrongPassword.response.status, 401, '잘못된 비밀번호는 로그인되지 않음');

  const foods = await request('/api/foods?q=현미');
  assert.equal(foods.payload.foods[0].name, '현미밥');
  const invalidMeal = await request('/api/meals', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, meal: '아침', foodId: 'brown-rice', amount: 0 },
  });
  assert.equal(invalidMeal.response.status, 400, '잘못된 음식 양 차단');
  const meal = await request('/api/meals', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, meal: '아침', foodId: 'brown-rice', amount: 150 },
  });
  assert.equal(meal.response.status, 201);
  assert.equal(meal.payload.meal.calories, 228, '현미밥 152kcal/100g × 150g 계산');

  const exercise = await request('/api/exercises', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, type: 'walking', time: '07:00', minutes: 30 },
  });
  assert.equal(exercise.response.status, 201);
  assert.equal(exercise.payload.exercise.calories, 129, '걷기 소모 칼로리 계산');
  assert.equal(exercise.payload.exercise.time, '07:00');
  const invalidExercise = await request('/api/exercises', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, type: 'sprinting', time: '07:00', minutes: 30 },
  });
  assert.equal(invalidExercise.response.status, 400, '지원하지 않는 운동은 저장하지 않음');

  const weight = await request('/api/weights', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, weight: 69.4 },
  });
  assert.equal(weight.response.status, 200);
  const updateWeight = await request('/api/weights', {
    method: 'POST',
    cookie: userOneCookie,
    body: { date, weight: 69.2 },
  });
  assert.equal(updateWeight.response.status, 200, '같은 날짜 체중은 업데이트');

  const dashboard = await request(`/api/dashboard?date=${date}`, { cookie: userOneCookie });
  assert.equal(dashboard.response.status, 200);
  assert.equal(dashboard.payload.meals.reduce((sum, item) => sum + item.calories, 0), 228);
  assert.equal(dashboard.payload.exercises[0].calories, 129);
  assert.equal(dashboard.payload.weights.find((item) => item.date === date).weight, 69.2);
  assert.equal(dashboard.payload.firstWeight.weight, 70);
  assert.equal(dashboard.payload.latestWeight.weight, 69.2);

  const profileUpdate = await request('/api/profile', {
    method: 'PUT',
    cookie: userOneCookie,
    body: { ...profile, name: '하나 수정', weight: 69.2 },
  });
  assert.equal(profileUpdate.response.status, 200, '프로필 정보를 수정할 수 있음');
  assert.equal(profileUpdate.payload.user.name, '하나 수정');

  const secondProfile = { ...profile, email: 'min@example.com', name: '민', weight: 58, targetWeight: 55 };
  const secondUser = await request('/api/auth/register', { method: 'POST', body: secondProfile });
  assert.equal(secondUser.response.status, 201);
  const isolatedDashboard = await request(`/api/dashboard?date=${date}`, { cookie: secondUser.cookie });
  assert.equal(isolatedDashboard.payload.meals.length, 0, '다른 계정의 식단이 보이지 않음');
  assert.equal(isolatedDashboard.payload.exercises.length, 0, '다른 계정의 운동이 보이지 않음');
  assert.equal(isolatedDashboard.payload.firstWeight.weight, 58, '다른 계정의 체중이 분리됨');

  const crossDelete = await request(`/api/meals/${meal.payload.meal.id}`, { method: 'DELETE', cookie: secondUser.cookie });
  assert.equal(crossDelete.response.status, 404, '다른 계정 기록은 삭제할 수 없음');

  const logout = await request('/api/auth/logout', { method: 'POST', cookie: userOneCookie, body: {} });
  assert.equal(logout.response.status, 200);
  const revoked = await request(`/api/dashboard?date=${date}`, { cookie: userOneCookie });
  assert.equal(revoked.response.status, 401, '로그아웃 뒤 세션 폐기');

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email: profile.email, password: profile.password },
  });
  assert.equal(login.response.status, 200, '기존 계정 로그인');
  const restored = await request(`/api/dashboard?date=${date}`, { cookie: login.cookie });
  assert.equal(restored.payload.meals.length, 1, '재로그인 뒤 기존 식단 유지');
  assert.equal(restored.payload.exercises.length, 1, '재로그인 뒤 기존 운동 유지');

  const invalidOrigin = await fetch(`${origin}/api/weights`, {
    method: 'POST',
    headers: { Origin: 'https://attacker.example', Cookie: login.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, weight: 60 }),
  });
  assert.equal(invalidOrigin.status, 403, '다른 출처의 변경 요청 차단');
});
