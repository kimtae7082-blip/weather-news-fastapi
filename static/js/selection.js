"use strict";

/* =========================================================
   날씨 뉴스 화면
   - 관측·위험·뉴스·대기질: 우리 서버(/api)
   - 예보(시간별·요일별·자외선): Open-Meteo
   ========================================================= */

const API = "/api";
const $ = (id) => document.getElementById(id);

const state = {
  regions: [], weather: [], events: [], news: [], air: [], newsError: "", newsCheckedAt: "", newsRequest: 0, newsLoading: false, newsRegion: "",
  view: "home", regionId: "", group: "", search: "",
  forecast: null, usingModel: false, updatedAt: 0, chart: null,
  climateRequest: 0, refreshRequest: 0, forecastRequest: 0
};

// 지도 좌표는 각 시·도의 대표 지점입니다.
const REGION_COORDINATES = {
  seoul: [37.5665, 126.9780], busan: [35.1796, 129.0756], daegu: [35.8714, 128.6014],
  incheon: [37.4563, 126.7052], gwangju: [35.1595, 126.8526], daejeon: [36.3504, 127.3845],
  ulsan: [35.5384, 129.3114], sejong: [36.4800, 127.2890], gyeonggi: [37.4138, 127.5183],
  gangwon: [37.8228, 128.1555], chungbuk: [36.8000, 127.7000], chungnam: [36.5184, 126.8000],
  jeonbuk: [35.8203, 127.1089], jeonnam: [34.8679, 126.9910], gyeongbuk: [36.4919, 128.8889],
  gyeongnam: [35.4606, 128.2132], jeju: [33.4996, 126.5312]
};

const GROUPS = [
  { key: "capital", name: "서울·경기", image: "seoul", tone: "#e2efcf", codes: ["seoul", "gyeonggi", "incheon"] },
  { key: "gangwon", name: "강원", image: "gangwon", tone: "#d5e8f5", codes: ["gangwon"] },
  { key: "plains", name: "충청·호남", image: "jeonbuk", tone: "#d8ecd6", codes: ["daejeon", "sejong", "chungbuk", "chungnam", "gwangju", "jeonbuk", "jeonnam"] },
  { key: "south", name: "영남·제주", image: "jeju", tone: "#d0ebf2", codes: ["busan", "daegu", "ulsan", "gyeongbuk", "gyeongnam", "jeju"] }
];

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/* ---------- 공통 도우미 ---------- */

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (tag === "button") node.type = "button";
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function setText(id, value) { $(id).textContent = value; }

function num(value, digits = 1) {
  if (value === null || value === undefined || value === "") return "-";
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(digits) : "-";
}

// 관측 시각은 UTC로 저장되므로, 시간대 표시가 없으면 UTC로 읽습니다.
function parseTime(value, assumeUtc = false) {
  if (!value) return null;
  let text = String(value).replace(" ", "T");
  if (assumeUtc && !/(Z|[+-]\d\d:?\d\d)$/.test(text)) text += "Z";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTime(value, assumeUtc) {
  const date = parseTime(value, assumeUtc);
  return date ? date.toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : "시간 정보 없음";
}

function showMessage(id, message) {
  $(id).textContent = message;
  $(id).classList.toggle("hidden", !message);
}
const showError = (message) => showMessage("errorBox", message);
const showNotice = (message) => showMessage("noticeBox", message);

const regionOf = (id) => state.regions.find((r) => String(r.region_id) === String(id));
const codeOf = (item) => item.city_code || regionOf(item.region_id)?.city_code
  || state.regions.find((r) => r.region_name === (item.region_name || item.region))?.city_code;
const nameOf = (item) => item.region_name || item.region || regionOf(item.region_id)?.region_name || "지역";
const groupOf = (item) => GROUPS.find((g) => g.codes.includes(codeOf(item))) || GROUPS[0];
const forRegion = (items) => items.find((i) => String(i.region_id) === state.regionId);

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options, headers: { Accept: "application/json", ...(options.headers || {}) }
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`서버 응답 오류 (${response.status})`); }
  if (!response.ok || result.success === false) {
    const detail = result.detail;
    throw new Error(typeof detail === "string" ? detail : detail?.message || result.message || "요청 실패");
  }
  return result.data !== undefined ? result.data : result;
}

/* ---------- 날씨 종류 ---------- */

// OpenWeather 코드(200~804)와 Open-Meteo 코드(0~99)를 한 가지 이름으로 맞춥니다.
function skyOf(code) {
  code = Number(code);
  if (code >= 200) {
    if (code < 300) return "thunder";
    if (code < 600) return "rain";
    if (code < 700) return "snow";
    if (code < 800) return "fog";
    return code === 800 ? "clear" : code <= 802 ? "partly" : "cloudy";
  }
  if (code === 0) return "clear";
  if (code <= 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunder";
  return code >= 51 ? "rain" : "cloudy";
}
const SKY = {
  clear: ["맑음", "☀️"], partly: ["구름 조금", "🌤️"], cloudy: ["흐림", "☁️"], fog: ["안개", "🌫️"],
  rain: ["비", "🌧️"], snow: ["눈", "❄️"], thunder: ["뇌우", "⛈️"]
};
const statusOf = (item) => item.weather_status || SKY[skyOf(item.weather_code)][0];
function weatherIcon(code) {
  const [label, icon] = SKY[skyOf(code)];
  const node = el("span", "wx", icon);
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", label);
  return node;
}

function windText(ms) {
  return ms < 1.6 ? "고요함" : ms < 3.4 ? "남실바람" : ms < 5.5 ? "산들바람" : ms < 8 ? "건들바람" : ms < 13.9 ? "강한 바람" : "매우 강함";
}
function uvText(uv) {
  return uv < 3 ? "낮음" : uv < 6 ? "보통" : uv < 8 ? "높음" : uv < 11 ? "매우 높음" : "위험";
}
const clamp = (v, a = 0, b = 100) => Math.round(Math.min(b, Math.max(a, v)));

/* ---------- 자료 불러오기 ---------- */

async function loadRegions() {
  state.regions = await apiRequest("/regions");
  let saved = "";
  try { saved = localStorage.getItem("region") || ""; } catch { /* 저장소를 쓸 수 없는 브라우저 */ }
  const first = regionOf(saved) || state.regions.find((r) => r.city_code === "seoul") || state.regions[0];
  state.regionId = first ? String(first.region_id) : "";
  const option = (r) => { const o = el("option", "", r.region_name); o.value = String(r.region_id); return o; };
  $("regionSelect").replaceChildren(...state.regions.map(option));
  $("regionSelect").value = state.regionId;
  $("regionNames").replaceChildren(...state.regions.map((r) => { const o = el("option"); o.value = r.region_name; return o; }));
}

// 예보 서비스에서 17개 지역의 현재값을 한 번에 받습니다. (관측을 못 받았을 때만 사용)
async function loadModelWeather() {
  const regions = state.regions.filter((r) => REGION_COORDINATES[r.city_code]);
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", regions.map((r) => REGION_COORDINATES[r.city_code][0]).join(","));
  url.searchParams.set("longitude", regions.map((r) => REGION_COORDINATES[r.city_code][1]).join(","));
  url.searchParams.set("current", "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m");
  const response = await fetch(url);
  if (!response.ok) throw new Error(`예보 서비스 오류 (${response.status})`);
  const list = [].concat(await response.json());
  return regions.map((r, i) => ({ ...r,
    temperature: list[i].current.temperature_2m, humidity: list[i].current.relative_humidity_2m,
    precipitation: list[i].current.precipitation, weather_code: list[i].current.weather_code,
    wind_speed: list[i].current.wind_speed_10m,
    observed_at: new Date(list[i].current.time + "Z").toISOString() }));
}

async function refreshData() {
  const requestId = ++state.refreshRequest;
  $("refreshButton").classList.add("spin");
  try {
    if (!state.regions.length) await loadRegions();
    loadForecast();
    loadLiveNews();
    const keys = { weather: "/weather/observations", events: "/weather/events", air: "/air-quality" };
    const names = { weather: "날씨", events: "기상 위험", air: "대기질" };
    const results = await Promise.allSettled(Object.values(keys).map((path) => apiRequest(path)));
    if (requestId !== state.refreshRequest) return;

    const failures = new Map();
    Object.keys(keys).forEach((key, i) => {
      const result = results[i];
      state[key] = result.status === "fulfilled" && Array.isArray(result.value) ? result.value : [];
      if (result.status === "rejected") {
        const reason = result.reason.message;
        failures.set(reason, [...(failures.get(reason) || []), names[key]]);
      }
    });

    // 날씨 관측이 비어 있으면 예보 서비스의 현재값으로 대신 보여 줍니다.
    state.usingModel = false;
    if (!state.weather.length) {
      try {
        const model = await loadModelWeather();
        if (requestId !== state.refreshRequest) return;
        state.weather = model;
        state.usingModel = true;
      } catch (error) { console.error("대체 날씨 조회 실패:", error); }
    }

    if (state.weather.length) state.updatedAt = Date.now();
    const messages = [...failures].map(([reason, list]) => `${list.join("·")}: ${reason}`);
    if (messages.length && state.usingModel) messages.push("지금 보이는 날씨는 Open-Meteo 예보 모델의 현재값입니다.");
    showError(messages.join(" "));
    setStatus(messages.length ? "일부 데이터 오류" : "실시간 기상·뉴스", messages.length > 0);
  } catch (error) {
    if (requestId !== state.refreshRequest) return;
    showError(`서버에 연결하지 못했습니다. ${error.message}`);
    if (!state.forecast) state.forecast = false;
    setStatus("연결 오류", true);
  } finally {
    if (requestId === state.refreshRequest) {
      $("refreshButton").classList.remove("spin");
      renderAll();
    }
  }
}

function setStatus(text, bad) {
  setText("liveStatus", text);
  $("liveStatus").classList.toggle("offline", bad);
  setText("callLink", bad ? "일부 오류" : "정상");
}

async function loadForecast() {
  const requestId = ++state.forecastRequest;
  const coordinates = REGION_COORDINATES[regionOf(state.regionId)?.city_code];
  if (!coordinates) return;
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  const params = {
    latitude: coordinates[0], longitude: coordinates[1], timezone: "Asia/Seoul", forecast_days: 7,
    current: "apparent_temperature,is_day",
    hourly: "temperature_2m,precipitation_probability,weather_code,snow_depth",
    daily: "temperature_2m_max,temperature_2m_min,weather_code,uv_index_max,sunrise,sunset"
  };
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`예보 서비스 오류 (${response.status})`);
    const data = await response.json();
    if (!data.daily || !data.hourly) throw new Error("예보 데이터가 없습니다.");
    if (requestId !== state.forecastRequest) return;
    state.forecast = data;
  } catch (error) {
    if (requestId !== state.forecastRequest) return;
    console.error("날씨 예보 조회 실패:", error);
    state.forecast = false;
  }
  renderAll();
}

// 한국 시간 기준 현재 시각에 해당하는 예보 위치
function nowIndex() {
  const korea = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23"
  }).format(new Date()).replace(" ", "T");
  return state.forecast ? state.forecast.hourly.time.findIndex((t) => t.slice(0, 13) === korea.slice(0, 13)) : -1;
}

/* ---------- 화면 그리기 ---------- */

function renderAll() {
  for (const render of [renderNow, renderTempChart, renderLife, renderSideEvents, renderSideNews, renderGroups,
    renderWeekly, renderHourly, renderNews, renderWeather, renderEvents]) {
    try { render(); } catch (error) { console.error(`${render.name} 실패:`, error); }
  }
}

function currentValues() {
  const weather = forRegion(state.weather);
  const air = forRegion(state.air);
  const f = state.forecast;
  const i = nowIndex();
  return {
    weather, air,
    feels: f?.current?.apparent_temperature,
    rain: i >= 0 ? f.hourly.precipitation_probability?.[i] : null,
    uv: f?.daily?.uv_index_max?.[0],
    max: f?.daily?.temperature_2m_max?.[0], min: f?.daily?.temperature_2m_min?.[0],
    ms: weather && weather.wind_speed != null ? Number(weather.wind_speed) / 3.6 : null
  };
}

function renderNow() {
  const v = currentValues();
  countTo($("nowTemp"), v.weather ? Number(v.weather.temperature) : null);
  setText("nowFeels", v.feels != null ? `체감 ${num(v.feels)}°C` : "");
  setText("nowStatus", v.weather ? statusOf(v.weather) + (Number(v.weather.precipitation) > 0 ? ` · 강수 ${num(v.weather.precipitation)}mm` : "")
    : state.weather.length || $("refreshButton").classList.contains("spin") ? "날씨를 불러오는 중입니다" : "날씨 정보가 없습니다");
  setText("nowTime", v.weather ? `${formatTime(v.weather.observed_at, true)} ${state.usingModel ? "Open-Meteo 모델값" : "OpenWeather 관측"}` : "");

  setText("chipHumidity", v.weather ? `${num(v.weather.humidity, 0)}%` : "-");
  setText("chipUv", v.uv != null ? uvText(v.uv) : "-");
  setText("chipPm25", v.air?.pm25_grade || "-");
  setText("callRange", v.max != null ? `${num(v.max, 0)}° / ${num(v.min, 0)}°` : "-");
  setText("callRain", v.rain != null ? `${v.rain}%` : "-");
  setText("callWind", v.ms != null ? `${num(v.ms)}m/s` : "-");
  setText("callWindText", v.ms != null ? windText(v.ms) : "");
  setText("callDust", v.air?.pm10 != null ? `${num(v.air.pm10, 0)} ${v.air.pm10_grade || ""}` : "-");

  // 야외활동 지수: 체감 20℃를 기준으로 추위·더위, 비, 바람, 먼지만큼 뺍니다.
  const box = $("outdoorIndex");
  if (v.weather) {
    const t = v.feels ?? Number(v.weather.temperature);
    const score = clamp(100 - Math.max(0, Math.abs(t - 20) - 4) * 2 - (v.rain || 0) * .4
      - Math.max(0, (v.ms || 0) - 4) * 4 - Math.max(0, (v.air?.pm10 || 0) - 30) * .4);
    box.replaceChildren("야외활동 지수 ", el("b", "", `${score} / 100 `), el("i", "", score >= 80 ? "쾌적" : score >= 60 ? "좋음" : score >= 40 ? "보통" : "주의"));
  } else box.textContent = "야외활동 지수 -";

  renderStage(v);
}

/* ---------- 가운데 도시: 고른 지역의 지금 모습 ---------- */

// 지역별 그림에서 반짝이는 불빛, 레이더, 굴뚝의 위치 (그림 너비를 100으로 본 가로·세로)
const SCENES = {
  gwangju: {radar: true},
  daejeon: {radar: true},
  sejong: {radar: true},
  gyeonggi: {radar: true},
  seoul: {beacon: [50.26, 0.3], radar: true},
  daegu: {beacon: [50.52, 5.6]},
  incheon: {beacon: [37.49, 16.41]},
  jeju: {beacon: [51.04, 60.75]},
  ulsan: {smoke: [[47.39, 16.18], [51.3, 14.98], [55.21, 19.97]]}
};

function sunPhase() {
  const daily = state.forecast?.daily;
  // 예보 시각은 한국 시간이므로 +09:00을 붙여 비교합니다.
  const time = (text) => new Date(`${text}:00+09:00`).getTime();
  const now = Date.now();
  let rise, set, nextRise;
  if (daily?.sunrise?.[0]) {
    rise = time(daily.sunrise[0]); set = time(daily.sunset[0]); nextRise = time(daily.sunrise[1] || daily.sunrise[0]);
  } else {
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
    rise = time(`${day}T06:30`); set = time(`${day}T18:30`); nextRise = rise + 864e5;
  }
  const day = 864e5, near = 40 * 60000;
  const light = now >= rise && now < set;
  const share = light ? (now - rise) / (set - rise) : now < rise ? (now - (set - day)) / (rise - (set - day)) : (now - set) / (nextRise - set);
  const twilight = Math.abs(now - rise) < near || Math.abs(now - set) < near;
  return { light, share: Math.min(1, Math.max(0, share)), name: twilight ? "dusk" : light ? "day" : "night",
    label: twilight ? (Math.abs(now - rise) < near ? "해 뜰 무렵" : "해 질 무렵") : light ? "낮" : "밤" };
}

function hasSnow(v) {
  if (v.weather && skyOf(v.weather.weather_code) === "snow") return true;
  const i = nowIndex();
  return i >= 0 && Number(state.forecast.hourly.snow_depth?.[i]) >= .01;
}

let sceneKey = "";
async function showScene(code, snow) {
  const key = `${code}${snow ? "-snow" : ""}`;
  if (key === sceneKey) return;
  sceneKey = key;
  const files = { sceneBack: `/images/regions/${key}.webp`, sceneFront: `/images/regions/${key}-front.webp`, sceneLights: `/images/regions/${code}-lights.webp` };
  // 세 그림이 모두 준비된 다음 한꺼번에 바꿔서 조각이 어긋나 보이지 않게 합니다.
  try {
    await Promise.all(Object.values(files).map((src) => { const image = new Image(); image.src = src; return image.decode(); }));
  } catch (error) {
    console.error("도시 그림을 불러오지 못했습니다:", error);
    if (key === sceneKey) sceneKey = "";
    return;
  }
  if (key !== sceneKey) return;
  const world = document.querySelector(".world");
  if (!isStill() && $("sceneBack").src) await world.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }], { duration: 220, easing: "ease-in" }).finished;
  if (key !== sceneKey) return;
  Object.entries(files).forEach(([id, src]) => { $(id).src = src; });
  const name = state.regions.find((r) => r.city_code === code)?.region_name || "";
  $("sceneBack").alt = `${name}의 특징을 담은 3D 미니어처${snow ? ", 눈이 쌓인 모습" : ""}`;
  const extra = SCENES[code] || {};
  document.querySelector(".beacon").hidden = !extra.beacon;
  if (extra.beacon) { world.style.setProperty("--bx", `${extra.beacon[0]}cqw`); world.style.setProperty("--by", `${extra.beacon[1]}cqw`); }
  document.querySelector(".ping").hidden = !extra.radar;
  $("smoke").replaceChildren(...(extra.smoke || []).flatMap(([x, y]) => [0, 1].map(() => {
    const puff = el("i");
    puff.style.left = `${x}cqw`;
    puff.style.top = `${y}cqw`;
    return puff;
  })));
  if (!isStill()) world.animate([{ opacity: 0, transform: "translateY(14px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 520, easing: "cubic-bezier(.2,.9,.3,1.2)" });
}

function renderStage(v = currentValues()) {
  const stage = $("stage");
  const region = regionOf(state.regionId);
  if (region) showScene(region.city_code, hasSnow(v));

  // 바람: 풍력발전기, 구름, 빗줄기 기울기
  if (v.ms != null) {
    stage.style.setProperty("--spin", `${Math.min(16, Math.max(1.4, 16 / (v.ms + .6))).toFixed(1)}s`);
    stage.style.setProperty("--drift", `${Math.min(16, Math.max(5, 16 - v.ms)).toFixed(1)}s`);
    stage.style.setProperty("--slant", `${Math.min(35, 3 + v.ms * 2.2).toFixed(0)}deg`);
  }

  // 해와 달: 뜬 뒤 지난 시간만큼 왼쪽에서 오른쪽으로 움직입니다.
  const phase = sunPhase();
  stage.classList.toggle("night", phase.name === "night");
  stage.classList.toggle("dusk", phase.name === "dusk");
  stage.classList.toggle("moon", !phase.light);
  stage.style.setProperty("--sx", `${(20 + phase.share * 60).toFixed(1)}%`);
  stage.style.setProperty("--sy", `${(24 - 24 * Math.sin(Math.PI * phase.share)).toFixed(1)}%`);

  const minutes = Math.floor((Date.now() - state.updatedAt) / 60000);
  const clock = $("sceneClock");
  clock.replaceChildren(el("b", "", region?.region_name || ""),
    `${new Date().toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" })} · ${phase.label}`,
    state.updatedAt ? ` · ${minutes < 1 ? "방금" : `${minutes}분 전`} 갱신` : "");
  clock.classList.toggle("old", !state.updatedAt || minutes >= 15);

  // 하늘과 비·눈의 양
  const sky = v.weather ? skyOf(v.weather.weather_code) : "partly";
  stage.dataset.sky = sky;
  const amount = Number(v.weather?.precipitation) || 0;
  const drops = sky === "snow" ? (amount > 2 ? 80 : 46) : sky === "rain" || sky === "thunder" ? (amount > 7 ? 120 : amount > 1.5 ? 80 : 45) : 0;
  if ($("fall").childElementCount !== drops) {
    $("fall").replaceChildren(...Array.from({ length: drops }, (_, i) => {
      const drop = el("i");
      drop.style.left = `${(i * 37 + 7) % 100}%`;
      drop.style.animationDelay = `${-((i * 29) % 50) / 14}s`;
      return drop;
    }));
  }
}

// 카드에 넣는 작은 미니어처. 그 지역의 날씨에 맞는 해·구름·비·눈이 붙습니다.
function miniScene(src, code) {
  const sky = code == null ? "partly" : skyOf(code);
  const land = el("img", "mini-land");
  land.src = src; land.alt = ""; land.loading = "lazy";
  const parts = { clear: ["m-sun"], partly: ["m-sun", "m-cloud"], cloudy: ["m-cloud", "m-cloud"], fog: ["m-cloud"],
    rain: ["m-cloud", "m-cloud", "m-fall"], thunder: ["m-cloud", "m-cloud", "m-fall"], snow: ["m-cloud", "m-cloud", "m-fall"] }[sky];
  const box = el("span", `mini${sunPhase().light ? "" : " night"}`, land, ...parts.map((name) => el("i", name)));
  box.dataset.sky = sky;
  return box;
}

function svg(tag, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attributes).forEach(([k, v]) => node.setAttribute(k, v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderTempChart() {
  const box = $("tempChart");
  if (!state.forecast) {
    if (state.forecast === false) box.replaceChildren(el("p", "empty-state", "예보를 불러오지 못했습니다."));
    return;
  }
  const values = state.forecast.hourly.temperature_2m.slice(0, 25).map(Number);
  const W = 262, H = 162, L = 30, B = 20, T = 14;
  let low = Math.floor(Math.min(...values) / 5) * 5, high = Math.ceil(Math.max(...values) / 5) * 5;
  if (high - low < 10) high = low + 10;
  const x = (i) => L + (i / 24) * (W - L - 6);
  const y = (t) => T + (1 - (t - low) / (high - low)) * (H - T - B);
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `오늘 기온 최저 ${num(Math.min(...values))}도, 최고 ${num(Math.max(...values))}도` });
  const step = high - low > 20 ? 10 : 5;
  for (let t = low; t <= high; t += step) {
    root.append(svg("line", { x1: L, x2: W - 6, y1: y(t), y2: y(t), stroke: "#d5e3da", "stroke-width": 1, "stroke-dasharray": t === low ? "" : "3 3" }),
      svg("text", { x: L - 6, y: y(t) + 3.5, "text-anchor": "end" }, `${t}°`));
  }
  for (let h = 4; h <= 24; h += 4) root.append(svg("text", { x: x(h), y: H - 4, "text-anchor": "middle" }, h));
  let line = `M${x(0)} ${y(values[0])}`;
  for (let i = 1; i < values.length; i++) {
    const mid = (x(i - 1) + x(i)) / 2;
    line += `C${mid} ${y(values[i - 1])} ${mid} ${y(values[i])} ${x(i)} ${y(values[i])}`;
  }
  const defs = svg("defs", {});
  const fill = svg("linearGradient", { id: "g-fill", x1: 0, y1: 0, x2: 0, y2: 1 });
  fill.append(svg("stop", { offset: 0, "stop-color": "#6fb184", "stop-opacity": .32 }), svg("stop", { offset: 1, "stop-color": "#6fb184", "stop-opacity": 0 }));
  const stroke = svg("linearGradient", { id: "g-line", x1: 0, x2: 1, y1: 0, y2: 0 });
  stroke.append(svg("stop", { offset: 0, "stop-color": "#6cabd8" }), svg("stop", { offset: .65, "stop-color": "#6fb184" }));
  defs.append(fill, stroke);
  // 지역이 바뀌었을 때만 선을 다시 그리는 효과를 줍니다.
  if (box.dataset.region !== state.regionId) root.classList.add("draw");
  box.dataset.region = state.regionId;
  root.append(defs, svg("path", { d: `${line}L${x(values.length - 1)} ${H - B}L${x(0)} ${H - B}Z`, fill: "url(#g-fill)", stroke: "none", class: "chart-fill" }),
    svg("path", { d: line, stroke: "url(#g-line)", "stroke-width": 2.4, pathLength: 1, class: "chart-line" }));
  const i = nowIndex();
  if (i >= 0 && i < values.length) {
    const lx = Math.min(W - 24, Math.max(L + 18, x(i)));
    root.append(svg("line", { x1: x(i), x2: x(i), y1: y(values[i]), y2: H - B, stroke: "#6fb184", "stroke-width": 1, "stroke-dasharray": "2 3" }),
      svg("circle", { cx: x(i), cy: y(values[i]), r: 5, class: "now-pulse" }),
      svg("circle", { cx: x(i), cy: y(values[i]), r: 5, fill: "#6fb184", stroke: "#fff", "stroke-width": 2 }),
      svg("text", { x: lx, y: Math.max(10, y(values[i]) - 11), "text-anchor": "middle", class: "now-label" }, `${num(values[i])}°`));
  }
  box.replaceChildren(root);
}

const ringShares = {};
function ring(name, value, share, label, color) {
  const root = svg("svg", { viewBox: "0 0 78 78", "aria-hidden": "true" });
  const C = 2 * Math.PI * 35;
  root.append(svg("circle", { cx: 39, cy: 39, r: 35 }),
    svg("circle", { cx: 39, cy: 39, r: 35, "stroke-dasharray": `${Math.max(.001, share) * C} ${C}` }));
  const node = el("div", "ring", root, el("div", "", name, el("b", "", value)), el("span", "", label));
  root.style.color = color;
  const before = ringShares[name] || 0;
  if (before !== share && !isStill()) {
    root.lastChild.animate([{ strokeDasharray: `${Math.max(.001, before) * C} ${C}` }, { strokeDasharray: `${Math.max(.001, share) * C} ${C}` }],
      { duration: 900, easing: "cubic-bezier(.2,.8,.3,1)" });
  }
  ringShares[name] = share;
  return node;
}

function renderLife() {
  const v = currentValues();
  const green = "#6fb184", amber = "#eda62f", red = "#d64f45";
  const rings = [];
  rings.push(v.uv != null ? ring("자외선", num(v.uv), Math.min(1, v.uv / 11), uvText(v.uv), v.uv < 3 ? green : v.uv < 6 ? amber : red)
    : ring("자외선", "-", 0, "정보 없음", green));
  if (v.weather) {
    const t = v.feels ?? Number(v.weather.temperature);
    const wash = clamp(100 - Math.max(0, v.weather.humidity - 40) * .9 - (v.rain || 0) * .5 - Math.max(0, 8 - t) * 1.5 - (Number(v.weather.precipitation) > 0 ? 40 : 0));
    const heat = clamp((18 - t) / 30 * 100);
    rings.push(ring("빨래", wash, wash / 100, wash >= 70 ? "좋음" : wash >= 40 ? "보통" : "비추천", wash >= 70 ? green : wash >= 40 ? amber : red),
      ring("난방", heat, heat / 100, heat >= 60 ? "많이 필요" : heat >= 25 ? "필요" : "낮음", heat >= 60 ? red : heat >= 25 ? amber : green));
  } else rings.push(ring("빨래", "-", 0, "정보 없음", green), ring("난방", "-", 0, "정보 없음", green));
  $("lifeIndex").replaceChildren(...rings);
}

const isSevere = (event) => String(event.severity_level || "").includes("경보");
const levelTag = (event) => el("span", isSevere(event) ? "tag" : "tag soft", `${event.event_type || "기상 위험"} ${event.severity_level || "주의"}`);

function sortedEvents() {
  return [...state.events].sort((a, b) => (String(b.region_id) === state.regionId) - (String(a.region_id) === state.regionId) || isSevere(b) - isSevere(a));
}

function thumb(item) {
  const image = el("img");
  image.src = `/images/regions/${codeOf(item) || groupOf(item).image}-thumb.webp`;
  image.alt = "";
  return image;
}

function renderSideEvents() {
  const events = sortedEvents();
  if (events.length > Number($("bellButton").dataset.count || 0)) {
    $("bellButton").classList.remove("ring-now");
    void $("bellButton").offsetWidth;
    $("bellButton").classList.add("ring-now");
  }
  $("bellButton").dataset.count = events.length;
  $("bellCount").hidden = !events.length;
  setText("bellCount", events.length > 99 ? "99+" : events.length);
  $("bellButton").setAttribute("aria-label", `기상 위험 ${events.length}건 보기`);
  const nodes = [];
  if (events.length) {
    const [first, ...rest] = events;
    const main = el("button", "alert-main", el("strong", "", `${nameOf(first)} ${first.event_type || "기상 위험"} 감지`),
      el("span", "fine", first.description || ""), levelTag(first));
    main.addEventListener("click", () => switchView("events"));
    nodes.push(main);
    rest.slice(0, 1).forEach((event) => {
      const row = el("button", "row", thumb(event), el("span", "", `${nameOf(event)} ${event.event_type}, ${event.description || ""}`));
      row.addEventListener("click", () => switchView("events"));
      nodes.push(row);
    });
  } else {
    const known = state.weather.length && !state.usingModel;
    nodes.push(el("div", "alert-main", el("strong", "", known ? "감지된 기상 위험이 없습니다" : "기상 위험을 확인하지 못했습니다"),
      el("span", "fine", known ? "전국 17개 시·도 관측값 기준" : "관측 데이터가 들어오면 표시합니다."), el("span", known ? "tag ok" : "tag soft", known ? "양호" : "대기")));
  }
  $("sidebarEvents").replaceChildren(...nodes);
}

function sortedNews() {
  const time = (a) => parseTime(a.published_date)?.getTime() || 0;
  return [...state.news].sort((a, b) => time(b) - time(a));
}

// 기사 카드는 실제 출처 링크다. 외부 HTML은 삽입하지 않는다.
function articleLink(article, className, ...children) {
  const link = el("a", className, ...children);
  try {
    const url = new URL(article.url);
    if (url.protocol === "https:") {
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  } catch { /* 출처가 없으면 링크를 만들지 않는다. */ }
  return link;
}

function newsStatus() {
  if (state.newsLoading) return "최신 지역 뉴스를 검색하는 중입니다.";
  if (state.newsError) return state.newsError;
  return "최근 3일의 출처가 확인된 날씨 뉴스가 없습니다.";
}

function renderSideNews() {
  const rows = sortedNews().slice(0, 2).map((article) => {
    return articleLink(article, "row", thumb(article), el("span", "", article.news_title, el("small", "fine", ` · ${article.source}`)));
  });
  $("sidebarNews").replaceChildren(...(rows.length ? rows : [el("p", "empty-state", newsStatus())]));
}

function renderGroups() {
  $("groupGrid").replaceChildren(...GROUPS.map((group) => {
    const items = state.weather.filter((w) => group.codes.includes(codeOf(w)));
    const temps = items.map((i) => Number(i.temperature)).filter(Number.isFinite);
    const event = sortedEvents().find((e) => group.codes.includes(codeOf(e)));
    const counts = {};
    items.forEach((i) => { const s = statusOf(i); counts[s] = (counts[s] || 0) + 1; });
    const common = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const main = items.find((i) => statusOf(i) === common);
    const image = miniScene(`/images/regions/${group.image}${main && skyOf(main.weather_code) === "snow" ? "-snow" : ""}-thumb.webp`, main?.weather_code);
    const value = el("b", "", temps.length ? `${num(temps.reduce((a, b) => a + b, 0) / temps.length)}°C ` : "- ",
      temps.length > 1 ? el("small", "", "평균") : null);
    const card = el("button", "group", image, el("strong", "", group.name),
      el("span", "", value, el("span", "", event ? `${nameOf(event)} ${event.event_type} ${event.severity_level || ""}` : common ? (items.length > 1 ? `대체로 ${common}` : common) : "날씨 정보 없음")));
    card.style.setProperty("--tone", group.tone);
    card.classList.toggle("on", group.codes.includes(regionOf(state.regionId)?.city_code));
    card.addEventListener("click", () => { state.group = group.key; switchView("weather"); });
    return card;
  }));
}

function renderWeekly() {
  const box = $("weeklyForecast");
  if (!state.forecast) {
    if (state.forecast === false) box.replaceChildren(el("p", "empty-state", "요일별 예보를 불러오지 못했습니다."));
    return;
  }
  const d = state.forecast.daily;
  const low = Math.min(...d.temperature_2m_min), high = Math.max(...d.temperature_2m_max), span = high - low || 1;
  box.replaceChildren(...d.time.map((day, i) => {
    const min = d.temperature_2m_min[i], max = d.temperature_2m_max[i];
    const left = (min - low) / span * 100, width = Math.max(3, (max - min) / span * 100);
    const fill = el("i");
    fill.style.left = `${left}%`; fill.style.width = `${width}%`;
    fill.style.setProperty("--bw", `${10000 / width}%`);
    fill.style.setProperty("--bx", `${width >= 99.9 ? 0 : left / (100 - width) * 100}%`);
    const name = i === 0 ? "오늘" : `${WEEKDAYS[new Date(`${day}T12:00:00`).getDay()]}요일`;
    return el("div", "day", el("b", "", name), weatherIcon(d.weather_code[i]), el("span", "", `${num(min, 0)}°`), el("div", "bar", fill), el("span", "", `${num(max, 0)}°`));
  }));
}

function renderHourly() {
  const box = $("hourlyForecast");
  const start = nowIndex();
  if (start < 0) {
    if (state.forecast !== null) box.replaceChildren(el("p", "empty-state", "시간별 예보를 불러오지 못했습니다."));
    return;
  }
  const h = state.forecast.hourly;
  box.replaceChildren(...h.time.slice(start, start + 12).map((time, n) => {
    const i = start + n;
    return el("div", "hour", n === 0 ? "지금" : `${Number(time.slice(11, 13))}시`, weatherIcon(h.weather_code[i]),
      el("b", "", `${num(h.temperature_2m[i], 0)}°`), `비 ${h.precipitation_probability[i] ?? "-"}%`);
  }));
}

function renderNews() {
  const word = state.search.toLowerCase();
  const news = sortedNews().filter((a) => !word || `${nameOf(a)} ${a.news_title} ${a.source}`.toLowerCase().includes(word));
  $("clearSearch").hidden = !word;
  const status = state.newsLoading ? "검색 중" : state.newsError ? "검색 오류" : state.newsCheckedAt ? `검색 기준 ${formatTime(state.newsCheckedAt)} · 30분 재사용` : "";
  setText("newsNote", [word ? `‘${state.search}’ 검색 결과 ${news.length}건` : "", status].filter(Boolean).join(" · "));
  if (!news.length) {
    $("newsList").replaceChildren(el("p", "empty-state", !state.newsLoading && !state.newsError && word ? "검색한 내용과 맞는 뉴스가 없습니다." : newsStatus()));
    return;
  }
  $("newsList").replaceChildren(...news.map((article) =>
    articleLink(article, "card news-card", el("span", "tag blue", nameOf(article)),
      el("strong", "", article.news_title),
      el("p", "", article.source),
      el("span", "fine", `검색상 발행일 ${article.published_date} · 기사 원문 열기 ↗`)
    )));
}

function renderWeather() {
  $("groupFilter").replaceChildren(...[{ key: "", name: "전체" }, ...GROUPS].map((group) => {
    const button = el("button", state.group === group.key ? "active" : "", group.name);
    button.setAttribute("aria-pressed", String(state.group === group.key));
    button.addEventListener("click", () => { state.group = group.key; renderWeather(); });
    return button;
  }));
  const items = state.weather.filter((w) => !state.group || groupOf(w).key === state.group);
  if (!items.length) { $("weatherGrid").replaceChildren(el("p", "empty-state", "날씨 정보가 없습니다.")); return; }
  $("weatherGrid").replaceChildren(...items.map((item) => {
    const air = state.air.find((a) => String(a.region_id) === String(item.region_id));
    const list = el("dl");
    [["습도", `${num(item.humidity, 0)}%`], ["바람", `${num(Number(item.wind_speed) / 3.6)}m/s`], ["강수", `${num(item.precipitation)}mm`],
      ["미세먼지", air?.pm10 != null ? `${num(air.pm10, 0)} ${air.pm10_grade}` : "-"], ["초미세먼지", air?.pm25 != null ? `${num(air.pm25, 0)} ${air.pm25_grade}` : "-"]]
      .forEach(([k, v]) => list.append(el("dt", "", k), el("dd", "", v)));
    const card = el("button", "card weather-card", el("header", "", nameOf(item), weatherIcon(item.weather_code)),
      miniScene(`/images/regions/${codeOf(item)}${skyOf(item.weather_code) === "snow" ? "-snow" : ""}-thumb.webp`, item.weather_code),
      el("p", "big", `${num(item.temperature)}° `, el("small", "", statusOf(item))), list);
    card.classList.toggle("on", String(item.region_id) === state.regionId);
    card.addEventListener("click", () => { selectRegion(item.region_id); switchView("home"); });
    return card;
  }));
}

function renderEvents() {
  const events = sortedEvents();
  const severe = events.filter(isSevere).length;
  $("riskSummary").replaceChildren(...[["전체 위험", events.length], ["경보 수준", severe], ["주의 수준", events.length - severe]]
    .map(([label, count]) => el("div", "card", label, el("strong", "", count))));
  $("eventsList").replaceChildren(...(events.length
    ? events.map((e) => el("article", "card", levelTag(e), el("h3", "", nameOf(e)), el("p", "fine", e.description || "상세 정보가 없습니다.")))
    : [el("p", "card empty-state", state.usingModel || !state.weather.length ? "관측 데이터를 받지 못해 기상 위험을 확인하지 못했습니다." : "감지된 기상 위험이 없습니다.")]));
}

/* ---------- 움직임 ---------- */

const isStill = () => document.documentElement.classList.contains("still");

// 숫자가 이전 값에서 새 값으로 부드럽게 바뀝니다.
function countTo(node, value) {
  const target = value === null || !Number.isFinite(value) ? null : value;
  if (node.target === target && node.target !== undefined) return;
  const from = Number.isFinite(node.target) ? node.target : 0;
  node.target = target;
  cancelAnimationFrame(node.frame);
  const show = (n) => { node.textContent = `${num(n)}°C`; };
  if (target === null) { node.textContent = "--"; return; }
  if (isStill() || document.hidden) { show(target); return; }
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, Math.max(0, (now - start) / 800));
    show(p === 1 ? target : from + (target - from) * (1 - (1 - p) ** 3));
    if (p < 1) node.frame = requestAnimationFrame(step);
  };
  node.frame = requestAnimationFrame(step);
}

// 도로 위 지점 (그림 너비를 100으로 본 가로·세로 위치): 도로 끝 → 다리 → 반대쪽 끝
const LANES = [[[20.59, 36.18], [43.41, 48.61], [44.71, 49.32], [57.23, 56.13], [58.53, 56.84], [70.13, 63.16]], [[22.05, 35.39], [44.87, 47.81], [46.17, 48.52], [58.69, 55.34], [59.99, 56.05], [71.59, 62.36]]];
const TURBINES = [[87.54, 35.11, 12.6], [86.24, 42.76, 10.9], [77.9, 41.41, 9.9]];
let carMotions = [];

function buildScene() {
  $("turbines").replaceChildren(...TURBINES.map(([x, y, size]) => {
    const root = svg("svg", { class: "turbine", viewBox: "-50 -50 100 100" });
    const blades = svg("g", {});
    [0, 120, 240].forEach((angle) => blades.append(svg("path", { d: "M-1 0C-6-10-4-32 0-48C2-32 2.500-10 1.500 0Z", transform: `rotate(${angle})` })));
    blades.append(svg("circle", { r: 4.5 }));
    root.append(blades);
    Object.assign(root.style, { left: `${x}cqw`, top: `${y}cqw`, width: `${size}cqw`, height: `${size}cqw` });
    return root;
  }));

  const cars = [[0, 0, 15, 0], [0, 2, 15, .55], [1, 1, 18, .2], [1, 3, 18, .72]]; // 차선, 색, 한 번 지나는 시간(초), 출발 위치
  carMotions = cars.map(([lane, color, seconds, offset]) => {
    const car = el("i", "car");
    car.style.backgroundPosition = `${color * 100 / 3}% 0`;
    $("cars").append(car);
    const points = lane ? [...LANES[1]].reverse() : LANES[0];
    const steps = points.map((p, i) => (i ? Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0));
    const total = steps.reduce((a, b) => a + b, 0);
    let walked = 0;
    const frames = points.map(([x, y], i) => { walked += steps[i]; return { offset: walked / total, transform: `translate(${x}cqw, ${y}cqw)` }; });
    car.animate([{ opacity: 0 }, { opacity: 1, offset: .04 }, { opacity: 1, offset: .96 }, { opacity: 0 }], { duration: seconds * 1000, delay: -offset * seconds * 1000, iterations: Infinity });
    return car.animate(frames, { duration: seconds * 1000, delay: -offset * seconds * 1000, iterations: Infinity });
  }).flatMap((motion) => motion.effect.target.getAnimations());

  // 미니어처가 화면 밖에 있으면 쉬게 합니다.
  const stage = $("stage");
  new IntersectionObserver(([entry]) => { stage.classList.toggle("away", !entry.isIntersecting); syncCars(); }).observe(stage);

  if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
    stage.addEventListener("pointermove", (event) => {
      if (isStill()) return;
      const box = stage.getBoundingClientRect();
      stage.style.setProperty("--mx", ((event.clientX - box.left) / box.width * 2 - 1).toFixed(2));
      stage.style.setProperty("--my", ((event.clientY - box.top) / box.height * 2 - 1).toFixed(2));
    });
    stage.addEventListener("pointerleave", () => { stage.style.setProperty("--mx", 0); stage.style.setProperty("--my", 0); });
  }
}

function syncCars() {
  const stop = isStill() || $("stage").classList.contains("away");
  carMotions.forEach((motion) => (stop ? motion.pause() : motion.play()));
}

function setStill(still) {
  document.documentElement.classList.toggle("still", still);
  const button = $("motionButton");
  button.setAttribute("aria-label", still ? "움직임 켜기" : "움직임 끄기");
  button.title = still ? "움직임 켜기" : "움직임 끄기";
  button.querySelector("use").setAttribute("href", still ? "#i-play" : "#i-pause");
  if (still) { $("stage").style.removeProperty("--mx"); $("stage").style.removeProperty("--my"); }
  syncCars();
}

function startMotion() {
  let saved = null;
  try { saved = localStorage.getItem("motion"); } catch { /* 저장소를 쓸 수 없는 브라우저 */ }
  buildScene();
  // 직접 고른 적이 없으면 컴퓨터의 '애니메이션 줄이기' 설정을 따릅니다.
  setStill(saved ? saved === "off" : matchMedia("(prefers-reduced-motion: reduce)").matches);
  $("motionButton").addEventListener("click", () => {
    const still = !isStill();
    setStill(still);
    try { localStorage.setItem("motion", still ? "off" : "on"); } catch { /* 저장하지 못해도 동작합니다. */ }
  });
}

/* ---------- 동작 ---------- */

function openArticle(article) {
  setText("articleTitle", article.news_title || "날씨 뉴스");
  setText("articleMeta", `${nameOf(article)} · ${formatTime(article.created_at)}`);
  setText("articleBody", article.news_content || "");
  $("articleModal").showModal();
}

function selectRegion(id) {
  state.regionId = String(id);
  $("regionSelect").value = state.regionId;
  try { localStorage.setItem("region", state.regionId); } catch { /* 저장하지 못해도 동작에는 문제가 없습니다. */ }
  state.forecast = null;
  loadLiveNews();
  renderAll();
  loadForecast();
  if (state.view === "climate") loadClimate();
}

function switchView(view) {
  state.view = view;
  showNotice("");
  document.querySelectorAll(".view").forEach((node) => node.classList.toggle("hidden", node.id !== `${view}View`));
  document.querySelectorAll(".nav-link").forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
  renderWeather();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (view === "climate") loadClimate();
}

function search(event) {
  event.preventDefault();
  const input = $("searchInput");
  const word = input.value.trim();
  const region = state.regions.find((r) => r.region_name === word);
  if (region) {
    state.search = "";
    input.value = "";
    selectRegion(region.region_id);
    switchView("home");
    return;
  }
  state.search = word;
  if (state.view !== "home") switchView("home");
  renderNews();
  if (word) $("newsSection").scrollIntoView();
}

async function loadLiveNews(manual = false) {
  const region = regionOf(state.regionId);
  if (!region) return;
  const id = String(region.region_id);
  if (state.newsLoading && state.newsRegion === id) return;
  const requestId = ++state.newsRequest;
  if (state.newsRegion !== id) {
    state.news = [];
    state.newsCheckedAt = "";
  }
  state.newsRegion = id;
  state.newsLoading = true;
  state.newsError = "";
  const button = $("generateNewsButton");
  button.disabled = true;
  button.textContent = "뉴스 검색 중…";
  renderSideNews();
  renderNews();
  try {
    const result = await apiRequest(`/live-news/${encodeURIComponent(id)}`);
    if (requestId !== state.newsRequest) return;
    state.news = Array.isArray(result.articles) ? result.articles : [];
    state.newsCheckedAt = result.checked_at || "";
    if (manual) showNotice(`${region.region_name} 뉴스 ${state.news.length}건 · 검색 기준 ${formatTime(state.newsCheckedAt)}`);
  } catch (error) {
    if (requestId !== state.newsRequest) return;
    state.news = [];
    state.newsCheckedAt = "";
    state.newsError = `뉴스 검색 실패: ${error.message}`;
  } finally {
    if (requestId === state.newsRequest) {
      state.newsLoading = false;
      button.disabled = false;
      button.textContent = "최신 뉴스 새로고침";
      renderSideNews();
      renderNews();
    }
  }
}

async function analyzeWeatherRisk() {
  const button = $("analyzeWeatherButton");
  button.disabled = true;
  button.textContent = "분석 중…";
  try {
    await apiRequest("/weather/analyze", { method: "POST" });
    await refreshData();
    showNotice("기상 위험을 다시 분석했습니다.");
  } catch (error) {
    showError(`기상 위험 분석에 실패했습니다. ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "다시 분석";
  }
}

async function loadClimate() {
  const requestId = ++state.climateRequest;
  if (!state.regionId) return;
  setText("climateSummary", "기후 데이터를 불러오는 중입니다.");
  try {
    const data = await apiRequest(`/climate/analysis/${state.regionId}`);
    if (requestId !== state.climateRequest) return;
    const settings = {
      temperature: ["avgTemperature", "연평균 기온 (℃)", "line"],
      rainfall: ["rainfall", "연간 강수량 (mm)", "bar"],
      heatwave: ["heatwaveDays", "폭염일수 (일)", "bar"]
    };
    const [field, label, type] = settings[$("chartSelect").value];
    const years = Array.isArray(data.years) ? data.years : [];
    if (!years.length) throw new Error("분석할 수 있는 기후 데이터가 없습니다.");
    if (typeof Chart === "undefined") throw new Error("그래프 도구를 불러오지 못했습니다. 인터넷 연결을 확인하세요.");
    setText("climateSummary", `${data.region || regionOf(state.regionId)?.region_name} · ${data.period || "연도별 분석"} · ${label}`);
    state.chart?.destroy();
    const axis = { ticks: { color: "#5d7267" }, grid: { color: "rgba(31,70,52,.08)" } };
    state.chart = new Chart($("weatherChart"), {
      type,
      data: { labels: years.map((y) => String(y.year)), datasets: [{
        label, data: years.map((y) => (y[field] == null ? null : Number(y[field]))),
        borderColor: "#6fb184", backgroundColor: type === "bar" ? "#8cc79d" : "rgba(111,177,132,.2)",
        pointBackgroundColor: "#1f4634", borderWidth: type === "bar" ? 0 : 3, borderRadius: 8, maxBarThickness: 46, tension: .35, fill: type === "line"
      }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ...axis, grid: { display: false } }, y: axis } }
    });
  } catch (error) {
    if (requestId === state.climateRequest) {
      state.chart?.destroy();
      state.chart = null;
      setText("climateSummary", `기후 분석 오류: ${error.message}`);
    }
  }
}

function initialize() {
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.view === "weather") state.group = "";
    switchView(button.dataset.view);
  }));
  $("regionSelect").addEventListener("change", (event) => selectRegion(event.target.value));
  $("chartSelect").addEventListener("change", loadClimate);
  $("refreshButton").addEventListener("click", refreshData);
  $("bellButton").addEventListener("click", () => switchView("events"));
  $("generateNewsButton").addEventListener("click", () => loadLiveNews(true));
  $("analyzeWeatherButton").addEventListener("click", analyzeWeatherRisk);
  $("searchForm").addEventListener("submit", search);
  $("clearSearch").addEventListener("click", () => { state.search = ""; $("searchInput").value = ""; renderNews(); });
  $("closeModalButton").addEventListener("click", () => $("articleModal").close());
  $("articleModal").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
  startMotion();
  switchView("home");
  refreshData();
  // 5분마다 최신 자료를 받고, 해·달의 위치와 시각은 30초마다 맞춥니다.
  setInterval(refreshData, 5 * 60 * 1000);
  setInterval(() => renderStage(), 30 * 1000);
  // 다른 탭에 있다가 돌아왔을 때 자료가 오래됐으면 바로 새로 받습니다.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    renderStage();
    if (Date.now() - state.updatedAt > 3 * 60 * 1000) refreshData();
  });
}

document.addEventListener("DOMContentLoaded", initialize);
