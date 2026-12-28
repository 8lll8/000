// 目前更新8lll8/000/ddd
// nextDate = 下期開獎日期 'https://www.pilio.idv.tw/lto539/list.asp'
// balls = 落球×5 'http://www.9800.com.tw/'
// 88l88/888/ddd
// 88ll88/888/ddd
// 8lll8/888/ddd

const GH_SYNC_TOKEN = process.env.GH_SYNC_TOKEN;

// 主支（近期資料，有 nextDate）
const PRIMARY_TARGET = { owner: '8lll8', repo: '000', path: 'ddd.js' };

// 三個歷史完整檔（2007-01-01 ~ 今天，無 nextDate，只插入首列）
const HISTORY_TARGETS = [
  { owner: '8lll8', repo: '888', path: 'ddd.js' },
  { owner: '88ll88', repo: '888', path: 'ddd.js' },
  { owner: '88l88', repo: '888', path: 'ddd.js' },
];

// 取得台灣時間資訊
function getTaipeiTimeInfo() {
  const now = new Date();
  const taipeiStr = now.toLocaleString('en-US', { timeZone: 'Asia/Taipei' });
  const t = new Date(taipeiStr);
  const yyyy = t.getFullYear();
  const mmStr = String(t.getMonth() + 1).padStart(2, '0');
  const ddStr = String(t.getDate()).padStart(2, '0');
  const hh = t.getHours();
  const mm = t.getMinutes();
  return {
    nowDate: `${yyyy}-${mmStr}-${ddStr}`,
    hh,
    mm,
    mins: hh * 60 + mm,
  };
}

// 帶逾時與重試的 fetch
async function fetchWithRetry(url, options = {}, retries = 3, timeoutMs = 25000) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          ...(options.headers || {}),
        },
      });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      console.log(`第 ${attempt}/${retries} 次連線 ${url} 失敗：${err.cause?.code || err.message}`);
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

// 從 9800 首頁抓取當日開獎落球（5 顆二位數球，保留落球順序）
async function getTodayBalls(targetDate) {
  const res = await fetchWithRetry('http://www.9800.com.tw/');
  const html = await res.text();

  const datePattern = targetDate.replace(/-/g, '[-/]');
  // 抓出包含「今彩539」的 <li> 區塊
  const liMatches = [...html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)];
  const targetLi = liMatches.find((m) => {
    const chunk = m[0];
    return /今彩539/i.test(chunk) && new RegExp(datePattern).test(chunk);
  });

  if (!targetLi) return null;

  const balls = [...targetLi[0].matchAll(/<div[^>]*class=["']?ball_red["']?[^>]*>\s*(\d{2})\s*<\/div>/gi)]
    .map((m) => m[1]);

  return balls.length === 5 ? balls : null;
}

// 從 pilio 取得下期開獎日期
async function getNextDate() {
  const res = await fetchWithRetry('https://www.pilio.idv.tw/lto539/list.asp');
  const pilioText = await res.text();
  const m = pilioText.match(/Tday\s*=\s*new\s+Date\(["'](\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

// 讀取單一 GitHub 倉庫檔案內容與 sha
async function getGitHubFile({ owner, repo, path }) {
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${GH_SYNC_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': '539-auto-sync',
  };

  const res = await fetchWithRetry(apiUrl, { headers });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`讀取 ${owner}/${repo}/${path} 失敗 (${res.status}): ${err}`);
  }
  const data = await res.json();
  const contentText = Buffer.from(data.content, 'base64').toString('utf8');
  return { sha: data.sha, contentText };
}

// 寫入更新後的內容到單一 GitHub 倉庫
async function updateGitHubFile({ owner, repo, path }, sha, contentText, commitMessage) {
  // 歷史庫安全鎖：至少要有 5,000 筆資料才准寫入
  if (repo === '888') {
    const rowCount = (contentText.match(/\['\d{4}-\d{2}-\d{2}',\[/g) || []).length;
    if (rowCount < 5000) {
      throw new Error(`安全鎖觸發：${owner}/${repo}/${path} 只有 ${rowCount} 筆資料，拒絕寫入以保護歷史紀錄！`);
    }
  }

  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${GH_SYNC_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': '539-auto-sync',
  };

  const base64Content = Buffer.from(contentText, 'utf8').toString('base64');
  const putRes = await fetchWithRetry(apiUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: commitMessage,
      content: base64Content,
      sha,
    }),
  });

  if (!putRes.ok) {
    const err = await putRes.text();
    throw new Error(`更新 ${owner}/${repo}/${path} 失敗 (${putRes.status}): ${err}`);
  }

  console.log(`✅ 已成功同步更新：${owner}/${repo}/${path}`);
}

// 在 var ddd = [ 後面插入最新一筆首列（不碰其他歷史資料）
function prependRowToDdd(contentText, nowDate, newRow) {
  if (contentText.includes(`['${nowDate}',`)) {
    return { updated: false, contentText };
  }
  if (!/var\s+ddd\s*=\s*\[/.test(contentText)) {
    throw new Error('找不到 var ddd = [ 結構，已中止寫入以保護歷史資料');
  }
  const updatedText = contentText.replace(
    /(var\s+ddd\s*=\s*\[\s*\r?\n?)/,
    (match) => (match.endsWith('\n') ? `${match}${newRow}\n` : `${match}\n${newRow}\n`)
  );
  return { updated: true, contentText: updatedText };
}

async function main() {
  if (!GH_SYNC_TOKEN) {
    throw new Error('找不到 GH_SYNC_TOKEN，請確認 GitHub Secrets 設定！');
  }

  const { nowDate, hh, mm, mins } = getTaipeiTimeInfo();
  console.log(`目前台灣時間：${nowDate} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);

//  if (mins < 20 * 60 + 30 || mins > 24 * 60 + 30) {
//    console.log('不在 20:30 ~ 00:30 執行時段內，離開。');
//    return;
//  }

  // 1. 讀取主支 8lll8/000/ddd.js 判斷當天是否等於 nextDate
  const primaryFile = await getGitHubFile(PRIMARY_TARGET);
  const nextDateMatch = primaryFile.contentText.match(/var\s+nextDate\s*=\s*['"]([^'"]+)['"]/);
  const currentNextDate = nextDateMatch ? nextDateMatch[1] : '';

  if (currentNextDate === nowDate) {
    console.log(`今日 (${nowDate}) 等於 nextDate (${currentNextDate})，開始抓資料。`);

    // 2. 抓取開獎落
//  const balls = await getTodayBalls(nowDate);
//    if (!balls || balls.length !== 5) {
//      console.log(`尚未抓到 ${nowDate} 的開獎號碼，等待下次排程再試。`);
//      return;
//    }
//    console.log(`抓到開獎落球：${JSON.stringify(balls)}`);
//
//    // 3. 取得下期開獎日期
//    const newNextDate = await getNextDate();
//    if (!newNextDate) {
//      throw new Error('無法從 pilio 取得下期開獎日期，中止更新以策安全。');
//    }
//    console.log(`取得下期日期：${newNextDate}`);
//
//    const ballsStr = balls.map((b) => `'${b}'`).join(',');
//    const newRow = `['${nowDate}',[${ballsStr}]],`;
//    const commitMsg = `更新 ${nowDate} 開獎紀錄`;
//
//    // 4. 更新主支 8lll8/000/ddd.js（更新 nextDate + 插入首列）
//    const updatedPrimary = primaryFile.contentText.replace(
//      /var\s+nextDate\s*=\s*['"][^'"]+['"]\s*;/,
//      `var nextDate = '${newNextDate}';`
//    );
//    const primaryPrepended = prependRowToDdd(updatedPrimary, nowDate, newRow);
//    if (primaryPrepended.updated) {
//      await updateGitHubFile(PRIMARY_TARGET, primaryFile.sha, primaryPrepended.contentText, commitMsg);
//    } else {
//      console.log(`⏭️ ${PRIMARY_TARGET.owner}/${PRIMARY_TARGET.repo}/${PRIMARY_TARGET.path} 已包含 ${nowDate}，跳過。`);
//    }
//
//    // 5. 同步三個 /888/ddd.js（只插入首列，保留歷史紀錄，不加 nextDate）
//    for (const target of HISTORY_TARGETS) {
//      const file = await getGitHubFile(target);
//      const prepended = prependRowToDdd(file.contentText, nowDate, newRow);
//      if (!prepended.updated) {
//        console.log(`⏭️ ${target.owner}/${target.repo}/${target.path} 已包含 ${nowDate}，跳過。`);
//        continue;
//      }
//      await updateGitHubFile(target, file.sha, prepended.contentText, commitMsg);
//    }
//  } else {
//    console.log(`今日 (${nowDate}) 不等於 nextDate (${currentNextDate})，離開。`);
//  }
//}
//*
  main().catch((err) => {
  console.error('❌ 執行發生錯誤：', err);
  process.exit(1);
});
