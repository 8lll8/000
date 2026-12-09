const fs = require('fs');

// 要同步更新的三個倉庫
const SYNC_TARGETS = [
  { owner: '8lll8',  repo: '888', path: 'ddd.js' },
  { owner: '88ll88', repo: '888', path: 'ddd.js' },
  { owner: '88l88',  repo: '888', path: 'ddd.js' },
];

const GH_SYNC_TOKEN = process.env.GH_SYNC_TOKEN;

// 取得台灣時間的日期與分鐘數
function getTaipeiTimeInfo() {
  const now = new Date();
  const nowDate = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const [hh, mm] = now
    .toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour12: false })
    .split(':')
    .map(Number);
  const mins = hh * 60 + mm;
  return { nowDate, hh, mm, mins };
}

// 取得下期日期
async function getNextDate() {
  const res = await fetch('https://www.pilio.idv.tw/lto539/list.asp', {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const pilioText = await res.text();
  const m = pilioText.match(/Tday\s*=\s*new\s+Date\((\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

// 抓取今日落球 5 顆號碼
async function getTodayBalls(nowDate) {
  const res = await fetch('http://www.9800.com.tw/', {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const webText = await res.text();
  const re = new RegExp(`今彩539[\\s\\S]*?${nowDate}(?:[\\s\\S]*?>(\\d{2})<){5}`);
  const match = webText.match(re);
  return match ? match.slice(1, 6) : null;
}

// 透過 GitHub API 同步寫入單一倉庫的 ddd.js
async function syncToGitHub({ owner, repo, path }, contentText, commitMessage) {
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${GH_SYNC_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': '539-auto-sync',
  };

  // 先取得檔案現有的 sha
  let sha = null;
  const getRes = await fetch(apiUrl, { headers });
  if (getRes.ok) {
    const fileData = await getRes.json();
    sha = fileData.sha;
  } else if (getRes.status !== 404) {
    const err = await getRes.text();
    throw new Error(`讀取 ${owner}/${repo}/${path} 失敗 (${getRes.status}): ${err}`);
  }

  // 寫入更新後的內容
  const base64Content = Buffer.from(contentText, 'utf8').toString('base64');
  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: commitMessage,
      content: base64Content,
      ...(sha ? { sha } : {}),
    }),
  });

  if (!putRes.ok) {
    const err = await putRes.text();
    throw new Error(`更新 ${owner}/${repo}/${path} 失敗 (${putRes.status}): ${err}`);
  }

  console.log(`✅ 已成功同步更新：${owner}/${repo}/${path}`);
}

async function main() {
  if (!GH_SYNC_TOKEN) {
    throw new Error('找不到 GH_SYNC_TOKEN，請確認 GitHub Secrets 設定！');
  }

  const { nowDate, hh, mm, mins } = getTaipeiTimeInfo();
  console.log(`目前台灣時間：${nowDate} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);

  // 1. 當前時間在 20:30 ~ 24:00 之外，則離開
  /*
  if (mins < 20 * 60 + 30 || mins > 24 * 60) {
    console.log('不在 20:30 ~ 24:00 執行時段內，離開。');
    return;
  }
  */
  // 讀取現有的 ddd.js
  const rawDdd = fs.readFileSync('ddd.js', 'utf8');
  const nextDateMatch = rawDdd.match(/var\s+nextDate\s*=\s*['"]([^'"]+)['"]/);
  const currentNextDate = nextDateMatch ? nextDateMatch[1] : '';

  // 2. 當前日期不等於 nextDate，則離開
  /*
  if (currentNextDate !== nowDate) {
    console.log(`今日 (${nowDate}) 不等於 nextDate (${currentNextDate})，離開。`);
    return;
  }
  */
  // 3. 抓取開獎落球號碼
  const testDate = '2026-12-08';
const balls = await getTodayBalls(testDate);
if (!balls || balls.length !== 5) {
  console.log(`尚未抓到 ${testDate} 的開獎號碼（balls = null），等待下次排程再試。`);
  return;
}

console.log(`抓到開獎落球：${JSON.stringify(balls)}`);

const newNextDate = await getNextDate();
if (!newNextDate) {
  throw new Error('無法從 pilio 取得下期開獎日期，中止更新以策安全。');
}
console.log(`取得下期日期：${newNextDate}`);

const ballsStr = balls.map((b) => `'${b}'`).join(',');
const newRow = `['${testDate}',[${ballsStr}]],`;
  /*
  const balls = await getTodayBalls(nowDate);
  if (!balls || balls.length !== 5) {
    console.log(`尚未抓到 ${nowDate} 的開獎號碼（balls = null），等待下次排程再試。`);
    return;
  }

  console.log(`抓到開獎落球：${JSON.stringify(balls)}`);

  // 4. 取得下期開獎日期
  const newNextDate = await getNextDate();
  if (!newNextDate) {
    throw new Error('無法從 pilio 取得下期開獎日期，中止更新以策安全。');
  }
  console.log(`取得下期日期：${newNextDate}`);

  // 5. 組合首列（單引號、無空格）：['2026-12-09',['14','05','30','21','23']],
  const ballsStr = balls.map((b) => `'${b}'`).join(',');
  const newRow = `['${nowDate}',[${ballsStr}]],`;
  */

  // 將新 nextDate 與首列插入原本的 ddd.js（完整保留下面所有舊紀錄）
  let updatedDdd = rawDdd.replace(
    /var\s+nextDate\s*=\s*['"][^'"]+['"]\s*;/,
    `var nextDate = '${newNextDate}';`
  );

  // 避免重複寫入同一天
  if (updatedDdd.includes(`['${nowDate}',`)) {
    console.log(`${nowDate} 已存在於 ddd.js 中，不重複寫入。`);
    return;
  }

  updatedDdd = updatedDdd.replace(
    /(var\s+ddd\s*=\s*\[\s*\r?\n)/,
    `$1${newRow}\n`
  );

  // 6. 同步寫入三個倉庫
  const commitMsg = `更新 ${nowDate} 開獎紀錄`;
  for (const target of SYNC_TARGETS) {
    await syncToGitHub(target, updatedDdd, commitMsg);
  }
}

main().catch((err) => {
  console.error('❌ 執行發生錯誤：', err);
  process.exit(1);
});
