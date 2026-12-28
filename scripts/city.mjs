// Draws the city on my profile. Each building is a month, each window is a day.
// A window lights up if I made at least one contribution on that day.
// Runs every night in GitHub Actions (.github/workflows/main.yml). No dependencies.

import { readFile, writeFile } from 'node:fs/promises';

const { GITHUB_TOKEN, PROFILE_LOGIN } = process.env;
if (!GITHUB_TOKEN || !PROFILE_LOGIN) throw new Error('GITHUB_TOKEN and PROFILE_LOGIN are required.');

// ---------- 1. Contribution calendar from the GitHub API ----------

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

async function fetchWeeks() {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${GITHUB_TOKEN}`, 'content-type': 'application/json', 'user-agent': 'profile-city' },
    body: JSON.stringify({
      query: `query ($login: String!) {
        user(login: $login) {
          contributionsCollection {
            contributionCalendar { weeks { contributionDays { date weekday contributionLevel } } }
          }
        }
      }`,
      variables: { login: PROFILE_LOGIN },
    }),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}: ${await res.text()}`);
  const { data, errors } = await res.json();
  if (errors) throw new Error(JSON.stringify(errors));
  const weeks = data?.user?.contributionsCollection?.contributionCalendar?.weeks;
  if (!weeks?.length) throw new Error(`No calendar found for ${PROFILE_LOGIN}.`);
  return weeks.map((w) => w.contributionDays);
}

// A week belongs to the month its first day (Sunday) falls in.
function groupByMonth(weeks) {
  const months = [];
  for (const days of weeks) {
    const sunday = new Date(`${days[0].date}T00:00:00Z`);
    sunday.setUTCDate(sunday.getUTCDate() - days[0].weekday);
    const key = sunday.toISOString().slice(0, 7);
    if (months.at(-1)?.key !== key) months.push({ key, weeks: [] });
    months.at(-1).weeks.push(days);
  }
  // A one-week leftover at the start of the year moves in with its neighbour.
  if (months.length > 12 && months[0].weeks.length < 2) {
    const [first] = months.splice(0, 1);
    months[0].weeks.unshift(...first.weeks);
  }
  return months;
}

// ---------- 2. Drawing ----------

const GROUND = 515;
const LEFT = 306;
const RIGHT = 1190;
const COL = 13; // width of one week
const ROW = 15; // height of one day
const WIN_W = 8;
const WIN_H = 9.4;
const WALL = 8; // side walls of a building, both sides together

// Roof heights. The low ones stand behind the ship's crane and the street, the tall ones behind the cinema.
const ROOFS = {
  12: [322, 304, 268, 284, 262, 318, 334, 276, 248, 232, 246, 296],
  13: [322, 304, 290, 266, 284, 262, 318, 334, 276, 248, 232, 246, 296],
};
const COLORS = ['#2A3661', '#E0933F', '#FFB24D', '#FFC871', '#FFE3B0'];
const GLOW = [0, 15, 20, 24, 30];

const n = (v) => String(+v.toFixed(2));
const rect = (x, y, w, h, fill, extra = '') =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${extra && ' ' + extra}/>`;

function roof(kind, x, y, w, i) {
  const dark = '#0F1730';
  switch (kind) {
    case 0: return rect(x + w * 0.3, y - 12, w * 0.4, 13, dark) + rect(x + w * 0.5 - 0.8, y - 34, 1.6, 24, dark);
    case 1: return `<path d="M${n(x + w * 0.62)} ${y}v-7h3v-4h14v4h3v7z" fill="${dark}"/>`;
    case 2: return rect(x + 6, y - 9, w - 12, 10, dark) + rect(x + 14, y - 17, w - 28, 9, dark);
    case 3: return `<path d="M${n(x)} ${y + 1}L${n(x + w)} ${y - 15}V${y + 1}Z" fill="#111A34"/>`;
    case 4: return rect(x + 8, y - 6, 16, 7, dark) + rect(x + w - 20, y - 10, 10, 11, dark);
    default:
      return rect(x + w * 0.5 - 1, y - 28, 2, 29, dark) + rect(x + w * 0.5 - 7, y - 20, 14, 1.6, dark) +
        `<circle class="bk" style="animation-delay:-${n(i * 0.7)}s" cx="${n(x + w * 0.5)}" cy="${y - 29}" r="2" fill="#FF6A55"/>`;
  }
}

function litWindow(x, y, level, halo) {
  // The lights come on from left to right when the page opens.
  const delay = 0.9 + ((x - LEFT) / (RIGHT - LEFT)) * 2.6;
  const r = GLOW[level];
  return `<g class="yan" style="animation-delay:${n(delay)}s">` +
    `<ellipse cx="${n(x + WIN_W / 2)}" cy="${n(y + WIN_H / 2)}" rx="${r}" ry="${r}" fill="url(#gA)"${halo < 1 ? ` opacity="${n(halo)}"` : ''}/>` +
    rect(x - 0.4, y - 0.4, WIN_W + 0.8, WIN_H + 0.8, COLORS[level], 'rx="0.8"') +
    rect(x + WIN_W / 2 - 0.4, y, 0.8, WIN_H, '#7A4A1E', 'opacity="0.45"') + '</g>';
}

function drawCity(months) {
  const weekCount = months.reduce((sum, m) => sum + m.weeks.length, 0);
  const gap = (RIGHT - LEFT - weekCount * COL - months.length * WALL) / (months.length - 1);
  const roofs = ROOFS[months.length] ?? ROOFS[12];
  // Many lights close together would blur into fog, so each halo gets softer as the city fills up.
  const litDays = months.flatMap((m) => m.weeks.flat()).filter((d) => LEVELS[d.contributionLevel]).length;
  const halo = Math.max(0.3, 1 - Math.max(0, litDays - 40) / 300);
  let walls = '';
  let windows = '';
  let x = LEFT;

  months.forEach(({ weeks }, i) => {
    const w = weeks.length * COL + WALL;
    const y = roofs[i % roofs.length];
    // Narrow buildings (a month that has just begun) get a plain mast instead of a wide roof.
    walls += roof(w < 40 ? 5 : i % 6, x, y, w, i);
    walls += rect(x, y, w, GROUND - y, `url(#bina${i % 3})`) + rect(x + w - 5, y, 5, GROUND - y, '#000', 'opacity="0.16"');
    walls += rect(x, y, w, 1.2, '#4A4F7C', 'opacity="0.7"') + rect(x + w - 1.4, y, 1.4, GROUND - y, '#E9A066', 'opacity="0.16"');
    walls += rect(x + 5, GROUND - 18, w - 10, 13, '#2A2742');
    if ([1, 3, 4, 7, 8].includes(i) && w >= 40) walls += rect(x + 8, GROUND - 16, w - 16, 10, '#C98648', 'opacity="0.5"');

    weeks.forEach((days, col) => {
      for (const day of days) {
        const wx = x + 4 + col * COL + (COL - WIN_W) / 2;
        const wy = y + 13 + day.weekday * ROW;
        const level = LEVELS[day.contributionLevel] ?? 0;
        windows += rect(wx, wy, WIN_W, WIN_H, COLORS[0], 'rx="0.8"');
        if (level) windows += litWindow(wx, wy, level, halo);
      }
    });
    x += w + gap;
  });
  return walls + windows;
}

// ---------- 3. Put the city into the scene and save ----------

const weeks = await fetchWeeks();
const city = drawCity(groupByMonth(weeks));
const root = new URL('..', import.meta.url);

for (const name of ['city', 'city-mobile']) {
  const template = await readFile(new URL(`scripts/${name}.template.svg`, root), 'utf8');
  if (!template.includes('<!--CITY-->')) throw new Error(`${name}.template.svg has no <!--CITY--> marker.`);
  await writeFile(new URL(`assets/${name}.svg`, root), template.replace('<!--CITY-->', () => city));
}

const lit = weeks.flat().filter((d) => LEVELS[d.contributionLevel]).length;
console.log(`City drawn: ${lit} lit windows out of ${weeks.flat().length}.`);
