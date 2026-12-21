// Qovert 1.0.18 (20) — 20-player, 50+ mission Playwright stress test (3 runs, 1 with throttled guest)
// Usage: PLAYWRIGHT_BROWSERS_PATH=/workspace/playwright-browsers QOVERT_URL=http://127.0.0.1:4173 RUNS=3 node /workspace/playwright-tools/e2e-stress-v20.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const SESSION_DIR = '/tmp/qovert-stress-sessions';
fs.mkdirSync(SESSION_DIR, { recursive: true });

const URL = process.env.QOVERT_URL || 'http://127.0.0.1:4173';
const EXPECTED_VERSION = 'v1.0.18 (20)';
const PARTICIPANTS = Number(process.env.PARTICIPANTS || 20);
const RUNS = Number(process.env.RUNS || 3);
const THROTTLE_RUN = Number(process.env.THROTTLE_RUN || 2); // 1-indexed run that throttles a guest

const AVATARS = [
  '🦁','🐶','🐱','🦄','🦖','🚀','👑','🦋','🐼','⚽',
  '🎸','🌈','🦊','🐸','🐝','🐙','🌟','🍦','🐰','🐬',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function acceptTermsIfShown(page) {
  const t = page.getByTestId('safety-terms');
  try {
    await t.waitFor({ state: 'visible', timeout: 2500 });
    await page.getByTestId('terms-check').check();
    await page.getByTestId('safety-continue').click();
  } catch {}
}

async function openParticipant(browser, idx, errors) {
  const name = idx === 0 ? 'חן-מארחת' : 'שחקן-' + String(idx).padStart(2, '0');
  const statePath = path.join(SESSION_DIR, 'p' + idx + '.json');
  const opts = { locale: 'he-IL', viewport: { width: 412, height: 900 } };
  if (fs.existsSync(statePath)) opts.storageState = statePath;
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const w = { idx, name, avatar: AVATARS[idx % AVATARS.length], ctx, page, loads: 0, loadsAfterOpen: 0 };
  page.on('pageerror', (e) => errors.push({ who: name, kind: 'pageerror', text: String(e).slice(0, 300) }));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push({ who: name, kind: 'console.error', text: m.text().slice(0, 300) });
  });
  page.on('load', () => { w.loads++; });
  page.on('response', async (resp) => {
    if ((resp.url().includes('/rest/v1/') || resp.url().includes('/auth/v1/')) && resp.status() >= 400) {
      const body = await resp.text().catch(() => '');
      const entry = { who: name, kind: 'http-' + resp.status(), url: resp.url().split('?')[0].slice(-60), text: body.slice(0, 200) };
      errors.push(entry);
      console.error('[HTTP ' + resp.status() + '] ' + name + ' ' + entry.url + ': ' + entry.text);
    }
  });
  await page.addInitScript(() => {
    try {
      localStorage.removeItem('qovert-room-id');
      localStorage.removeItem('qovert-room-meta');
      localStorage.removeItem('qovert-access-token');
      sessionStorage.clear();
    } catch {}
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const intro = page.getByTestId('intro-continue');
  try {
    await intro.waitFor({ state: 'visible', timeout: 5000 });
    await intro.click();
  } catch {}
  const ver = page.getByTestId('app-version');
  await ver.waitFor({ state: 'visible', timeout: 25000 });
  const shownVer = (await ver.innerText()).trim();
  if (shownVer !== EXPECTED_VERSION) {
    throw new Error(name + ': version mismatch: got ' + shownVer + ', expected ' + EXPECTED_VERSION);
  }
  w.loadsAfterOpen = w.loads;
  return w;
}

async function submitNameAndAvatar(w) {
  await w.page.getByTestId('name-input').fill(w.name);
  const avatarBtn = w.page.getByTestId('avatar-' + w.avatar);
  if (await avatarBtn.isEnabled().catch(() => false)) {
    await avatarBtn.click();
  } else {
    await w.page.locator('[data-testid="avatar-picker"] button:not([disabled])').first().click();
  }
  await w.page.getByTestId('name-continue').click();
}

async function waitScreen(page, screen, timeout = 30000) {
  await page.waitForFunction(
    (s) => document.querySelector('main[data-screen]')?.getAttribute('data-screen') === s,
    screen,
    { timeout },
  );
}

async function dismissAllAlerts(ws) {
  await Promise.all(
    ws.map(async (w) => {
      for (let k = 0; k < 5; k++) {
        const ok = w.page.getByTestId('alert-ok');
        if (await ok.isVisible().catch(() => false)) {
          await ok.click().catch(() => {});
          await sleep(120);
        } else {
          break;
        }
      }
    }),
  );
}

async function doComplete(w) {
  // Dismiss any blocking alert first
  const ok = w.page.getByTestId('alert-ok');
  if (await ok.isVisible().catch(() => false)) {
    await ok.click().catch(() => {});
    await sleep(120);
  }
  const btn = w.page.getByTestId('complete-btn');
  await btn.waitFor({ state: 'visible', timeout: 20000 });
  // Wait until enabled
  await w.page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="complete-btn"]');
      return el && !el.disabled;
    },
    null,
    { timeout: 20000 },
  );
  const prevMission = await w.page.locator('[data-testid="mission-card"] .mission').innerText().catch(() => '');
  await btn.click();
  // Wait until mission text changes and complete-btn re-enables (atomic RPC finished)
  await w.page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid="complete-btn"]');
      const txt = document.querySelector('[data-testid="mission-card"] .mission')?.textContent ?? '';
      return el && !el.disabled && txt !== prev;
    },
    prevMission,
    { timeout: 25000 },
  );
  return prevMission;
}

async function doFreeSkip(w) {
  const ok = w.page.getByTestId('alert-ok');
  if (await ok.isVisible().catch(() => false)) {
    await ok.click().catch(() => {});
    await sleep(120);
  }
  const btn = w.page.getByTestId('skip-btn');
  await btn.waitFor({ state: 'visible', timeout: 20000 });
  await w.page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="skip-btn"]');
      return el && !el.disabled;
    },
    null,
    { timeout: 20000 },
  );
  const prevMission = await w.page.locator('[data-testid="mission-card"] .mission').innerText().catch(() => '');
  await btn.click();
  await w.page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid="complete-btn"]');
      const txt = document.querySelector('[data-testid="mission-card"] .mission')?.textContent ?? '';
      return el && !el.disabled && txt !== prev;
    },
    prevMission,
    { timeout: 25000 },
  );
  return prevMission;
}

async function doGuessFromAlert(w, suspectName, guessLabel) {
  const knowWho = w.page.getByTestId('know-who');
  await knowWho.waitFor({ state: 'visible', timeout: 15000 });
  await knowWho.click();
  await w.page.getByTestId('guess-form').waitFor({ state: 'visible', timeout: 10000 });
  const chip = w.page.locator('[data-testid^="guess-chip-"]').filter({ hasText: suspectName }).first();
  await chip.click();
  await w.page.getByTestId('guess-what').fill(guessLabel);
  await w.page.getByTestId('guess-submit').click();
  await w.page.getByTestId('mission-toast').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
}

async function readVoteSnapshot(page) {
  return page.evaluate(() => {
    const vis = (sel) => {
      const e = document.querySelector(sel);
      return Boolean(e && e.getClientRects().length);
    };
    const screen = document.querySelector('main[data-screen]')?.getAttribute('data-screen') ?? null;
    const txt = document.body.innerText;
    const m = txt.match(/(\d+)\s*\/\s*(\d+)/);
    const approve = document.querySelector('[data-testid="approve-btn"]');
    const reject = document.querySelector('[data-testid="reject-btn"]');
    return {
      screen,
      idx: m ? Number(m[1]) : null,
      total: m ? Number(m[2]) : null,
      syncing: vis('[data-testid="vote-syncing"]'),
      summarySyncing: vis('[data-testid="summary-syncing"]'),
      card: vis('[data-testid="vote-card"]'),
      missionText: (document.querySelector('[data-testid="vote-mission"]')?.textContent ?? '').trim(),
      ownerText: (document.querySelector('[data-testid="vote-card"] .who')?.textContent ?? '').trim(),
      approveVisible: Boolean(approve && approve.getClientRects().length),
      approveDisabled: Boolean(approve && approve.disabled),
      rejectVisible: Boolean(reject && reject.getClientRects().length),
      guessReview: vis('[data-testid="guess-review"]'),
      blank: screen === 'vote' && !vis('[data-testid="vote-syncing"]') && !vis('[data-testid="vote-card"]'),
    };
  });
}

async function readPodium(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid="podium"] table.board tbody tr')];
    return rows.map((r) => {
      const cells = [...r.querySelectorAll('td')];
      const rank = (cells[0]?.textContent ?? '').trim();
      const name = (r.querySelector('.named span[dir="auto"]')?.textContent ?? cells[1]?.textContent ?? '').trim();
      const score = (cells[cells.length - 1]?.textContent ?? '').trim().replace('−', '-').replace('+', '');
      return { rank, name, score: Number(score) };
    });
  });
}

async function runStress(browser, runNum, throttleGuest) {
  const errors = [];
  const ws = [];
  const tRunStart = Date.now();
  console.log('\n============================================================');
  console.log('RUN ' + runNum + '/' + RUNS + ' | participants=' + PARTICIPANTS + ' | throttled=' + throttleGuest);
  console.log('============================================================');

  try {
    // 1. Open all 20 windows in batches of 5
    for (let i = 0; i < PARTICIPANTS; i += 5) {
      const batch = [];
      for (let j = i; j < Math.min(i + 5, PARTICIPANTS); j++) {
        batch.push(openParticipant(browser, j, errors));
      }
      ws.push(...(await Promise.all(batch)));
    }
    const host = ws[0];
    const guests = ws.slice(1);

    // 2. Host creates group room
    await host.page.getByTestId('create-room').click();
    await acceptTermsIfShown(host.page);
    await host.page.getByTestId('mode-group').click();
    await host.page.getByTestId('skip-concept').click();
    await submitNameAndAvatar(host);
    await waitScreen(host.page, 'lobby');
    const codeEl = host.page.getByTestId('room-code');
    await codeEl.waitFor({ state: 'visible', timeout: 20000 });
    const roomCode = (await codeEl.innerText()).replace(/\D/g, '');
    console.log('[Run ' + runNum + '] Room created:', roomCode);

    // 3. All 19 guests join in batches of 5 and mark ready
    for (let i = 0; i < guests.length; i += 5) {
      const batch = guests.slice(i, i + 5);
      await Promise.all(
        batch.map(async (g) => {
          await g.page.getByTestId('join-room').click();
          await g.page.getByTestId('code-input').fill(roomCode);
          await g.page.getByTestId('enter-room').click();
          await acceptTermsIfShown(g.page);
          await submitNameAndAvatar(g);
          await waitScreen(g.page, 'lobby');
          const readyBtn = g.page.getByTestId('ready-btn');
          await readyBtn.waitFor({ state: 'visible', timeout: 20000 });
          await readyBtn.click();
        }),
      );
    }

    // Persist each participant's auth storageState for subsequent runs
    await Promise.all(
      ws.map((w) => w.ctx.storageState({ path: path.join(SESSION_DIR, 'p' + w.idx + '.json') }).catch(() => {})),
    );

    // Wait for host's start button to enable AND ready-count to show ALL PARTICIPANTS ready
    await host.page.waitForFunction(
      (n) => {
        const b = document.querySelector('[data-testid="start-btn"]');
        const rc = document.querySelector('[data-testid="ready-count"]')?.textContent ?? '';
        return Boolean(b && !b.disabled && rc.includes(n + ' מתוך ' + n));
      },
      PARTICIPANTS,
      { timeout: 30000 },
    );
    await host.page.getByTestId('start-btn').click();
    await Promise.all(ws.map((w) => waitScreen(w.page, 'game', 30000)));
    console.log('[Run ' + runNum + '] All ' + PARTICIPANTS + ' participants entered game screen');

    // 4. Play >= 50 missions (40 completions + 12 skips = 52 missions played + 6 guesses), with parallel actions!
    let completedCount = 0;
    let skippedCount = 0;
    let guessesSubmitted = 0;

    // Wave 1: 20 completions in parallel batches of 5
    for (let i = 0; i < PARTICIPANTS; i += 5) {
      const batch = ws.slice(i, Math.min(i + 5, PARTICIPANTS));
      await Promise.all(batch.map((w) => doComplete(w)));
      completedCount += batch.length;
    }
    await sleep(600);

    // Submit 3 guesses from alerts (players 1, 2, 3 guessing on alerts)
    for (const [guesserIdx, suspectIdx] of [[1, 0], [2, 1], [3, 2]]) {
      const g = ws[guesserIdx];
      if (await g.page.getByTestId('know-who').isVisible().catch(() => false)) {
        await doGuessFromAlert(g, ws[suspectIdx].name, 'ניחוש ריצה ' + runNum + ' #' + (guessesSubmitted + 1));
        guessesSubmitted++;
      }
    }
    await dismissAllAlerts(ws);

    // Wave 2: 12 free skips in parallel batches of 4 (players 0..11)
    for (let i = 0; i < 12; i += 4) {
      const batch = ws.slice(i, i + 4);
      await Promise.all(batch.map((w) => doFreeSkip(w)));
      skippedCount += batch.length;
    }
    await dismissAllAlerts(ws);

    // Wave 3: 20 more completions in parallel batches of 5 -> 40 completions + 12 skips = 52 missions!
    for (let i = 0; i < PARTICIPANTS; i += 5) {
      const batch = ws.slice(i, Math.min(i + 5, PARTICIPANTS));
      await Promise.all(batch.map((w) => doComplete(w)));
      completedCount += batch.length;
    }
    await sleep(600);

    // Submit 3 more guesses from alerts
    for (const [guesserIdx, suspectIdx] of [[4, 3], [5, 4], [6, 5]]) {
      const g = ws[guesserIdx];
      if (await g.page.getByTestId('know-who').isVisible().catch(() => false)) {
        await doGuessFromAlert(g, ws[suspectIdx].name, 'ניחוש ריצה ' + runNum + ' #' + (guessesSubmitted + 1));
        guessesSubmitted++;
      }
    }
    await dismissAllAlerts(ws);

    const totalMissionsPlayed = completedCount + skippedCount;
    const expectedVotingItems = completedCount; // 40 completed missions
    console.log(
      '[Run ' + runNum + '] Played ' + totalMissionsPlayed + ' missions (' +
      completedCount + ' completions + ' + skippedCount + ' skips + ' + guessesSubmitted + ' guesses)',
    );

    // 5. If this is the throttled run, throttle Guest 19 via CDP BEFORE host ends the game!
    let cdp = null;
    const throttledGuest = guests[guests.length - 1];
    if (throttleGuest) {
      cdp = await throttledGuest.ctx.newCDPSession(throttledGuest.page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 600,
        downloadThroughput: 50 * 1024,
        uploadThroughput: 25 * 1024,
      });
      console.log('[Run ' + runNum + '] Applied Slow 3G CDP throttling to ' + throttledGuest.name);
    }

    // 6. Host ends game and IMMEDIATELY clicks "התחל הצבעה" as soon as visible!
    await host.page.getByTestId('finish-btn').click();
    await host.page.getByTestId('confirm-finish').click();
    // Dismiss interstitial if shown
    const contBtn = host.page.getByTestId('interstitial-continue');
    const startVoteBtn = host.page.getByTestId('start-voting');
    await Promise.race([
      contBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => contBtn.click()),
      startVoteBtn.waitFor({ state: 'visible', timeout: 15000 }),
    ]);
    await startVoteBtn.waitFor({ state: 'visible', timeout: 15000 });
    const tStartVoting = Date.now();
    await startVoteBtn.click();

    // 7. Monitor all 19 guests during transition to full voting list!
    let partialVoteViolation = false;
    let sawLoadingOnGuest = false;
    let sawLoadingOnThrottledGuest = false;
    let blankScreenViolation = false;
    const guestFullAt = new Map();

    const deadline = Date.now() + 30000;
    while (guestFullAt.size < guests.length && Date.now() < deadline) {
      const snaps = await Promise.all(guests.map((g) => readVoteSnapshot(g.page)));
      const now = Date.now();
      for (let i = 0; i < guests.length; i++) {
        const g = guests[i];
        const s = snaps[i];
        if (s.blank) blankScreenViolation = true;
        if (s.syncing || s.summarySyncing) {
          sawLoadingOnGuest = true;
          if (throttleGuest && g === throttledGuest) sawLoadingOnThrottledGuest = true;
        }
        // CRITICAL: Never allow approve/reject buttons when total < expectedVotingItems!
        if ((s.approveVisible || s.rejectVisible) && s.total !== null && s.total < expectedVotingItems) {
          partialVoteViolation = true;
          console.error('[VIOLATION] ' + g.name + ' saw partial vote buttons: ' + s.idx + '/' + s.total);
        }
        if (s.screen === 'vote' && s.card && s.total === expectedVotingItems && !guestFullAt.has(g.name)) {
          guestFullAt.set(g.name, now - tStartVoting);
        }
      }
      if (guestFullAt.size < guests.length) await sleep(50);
    }

    if (guestFullAt.size < guests.length) {
      throw new Error('Not all guests received full voting list within 30s: ' + guestFullAt.size + '/' + guests.length);
    }
    const slowestGuestFullListMs = Math.max(...guestFullAt.values());
    const throttledGuestMs = throttleGuest ? guestFullAt.get(throttledGuest.name) : null;
    console.log(
      '[Run ' + runNum + '] All 19 guests synced full list (' + expectedVotingItems + ' items)! ' +
      'slowestGuestFullListMs=' + slowestGuestFullListMs + 'ms' +
      (throttledGuestMs !== null ? ' (throttledGuest=' + throttledGuestMs + 'ms)' : '') +
      ' | sawLoading=' + sawLoadingOnGuest +
      ' | partialVoteViolation=' + partialVoteViolation,
    );

    // 8. Complete ALL voting items across ALL 20 participants, verifying identical items, order, zero duplicates, no repeat vote!
    const seenMissionKeys = new Set();
    let duplicateItemViolation = false;
    let orderMismatchViolation = false;
    let repeatVoteViolation = false;
    let tLastVote = 0;

    // Remove throttling only? NO! Keep throttling on Guest 19 through voting + podium to prove full end-to-end resilience!
    for (let itemIdx = 0; itemIdx < expectedVotingItems; itemIdx++) {
      const expectedHumanIdx = itemIdx + 1;

      // Wait for all 20 participants to be on itemIdx (with card visible)
      await Promise.all(
        ws.map((w) =>
          w.page.waitForFunction(
            (target) => {
              const txt = document.body.innerText;
              const m = txt.match(/(\d+)\s*\/\s*(\d+)/);
              const card = document.querySelector('[data-testid="vote-card"]');
              return Boolean(card && m && Number(m[1]) === target);
            },
            expectedHumanIdx,
            { timeout: 25000 },
          ).catch(async (err) => {
            const snap = await readVoteSnapshot(w.page).catch(() => ({}));
            throw new Error('Timeout waiting for ' + w.name + ' on item #' + expectedHumanIdx + ': ' + JSON.stringify(snap));
          }),
        ),
      );

      // Snapshot all 20 participants on this item
      const snaps = await Promise.all(ws.map((w) => readVoteSnapshot(w.page)));
      const refMission = snaps[0].missionText;
      const refOwner = snaps[0].ownerText;
      const refKey = refOwner + '||' + refMission;
      if (seenMissionKeys.has(refKey)) {
        duplicateItemViolation = true;
        console.error('[VIOLATION] Duplicate voting item at #' + expectedHumanIdx + ': ' + refKey);
      }
      seenMissionKeys.add(refKey);

      for (let p = 0; p < snaps.length; p++) {
        if (snaps[p].blank) blankScreenViolation = true;
        if (snaps[p].total !== expectedVotingItems || snaps[p].missionText !== refMission || snaps[p].ownerText !== refOwner) {
          orderMismatchViolation = true;
          console.error(
            '[VIOLATION] Item #' + expectedHumanIdx + ' mismatch on ' + ws[p].name + ': got ' +
            snaps[p].idx + '/' + snaps[p].total + ' ' + snaps[p].ownerText + ' | ' + snaps[p].missionText,
          );
        }
      }

      // If host has pending guess-review buttons on this item, judge them first!
      const caughtBtns = host.page.locator('[data-testid="guess-review"] button[data-testid^="caught-"]');
      const caughtCount = await caughtBtns.count();
      for (let gIdx = 0; gIdx < caughtCount; gIdx++) {
        const btn = (itemIdx + gIdx) % 2 === 0
          ? host.page.locator('[data-testid="guess-review"] button[data-testid^="caught-"]').first()
          : host.page.locator('[data-testid="guess-review"] button[data-testid^="clear-"]').first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click();
          await sleep(200);
        }
      }

      // Cast vote on all 20 participants!
      const isLastItem = itemIdx === expectedVotingItems - 1;
      const choiceTestId = itemIdx === 5 ? 'reject-btn' : 'approve-btn'; // mix in a rejection on item #6!

      if (!isLastItem) {
        await Promise.all(
          ws.map(async (w) => {
            const b = w.page.getByTestId(choiceTestId);
            await b.waitFor({ state: 'visible', timeout: 15000 });
            if (await b.isDisabled()) repeatVoteViolation = true;
            await b.click();
          }),
        );
        if (itemIdx < 3 || (itemIdx + 1) % 10 === 0) {
          console.log('[Run ' + runNum + '] Voted item ' + expectedHumanIdx + '/' + expectedVotingItems);
        }
      } else {
        // On LAST item: ALL 20 participants click approve-btn in parallel (Promise.all)!
        await Promise.all(
          ws.map(async (w) => {
            const b = w.page.getByTestId(choiceTestId);
            await b.waitFor({ state: 'visible', timeout: 15000 });
            if (await b.isDisabled()) repeatVoteViolation = true;
          }),
        );
        tLastVote = Date.now();
        await Promise.all(ws.map((w) => w.page.getByTestId(choiceTestId).click()));
        console.log('[Run ' + runNum + '] All ' + PARTICIPANTS + ' participants clicked final item ' + expectedHumanIdx + '/' + expectedVotingItems + ' in parallel!');
      }
    }

    // 9. Wait for ALL 20 participants to reach podium!
    await Promise.all(ws.map((w) => waitScreen(w.page, 'podium', 30000)));
    const allPodiumMs = Date.now() - tLastVote;
    console.log('[Run ' + runNum + '] All ' + PARTICIPANTS + ' participants reached podium in ' + allPodiumMs + 'ms after last vote!');

    // Wait 500ms for serverPodium to settle if needed, then verify all 20 podium tables match identically!
    await sleep(600);
    const podiums = await Promise.all(ws.map((w) => readPodium(w.page)));
    const refPodiumJson = JSON.stringify(podiums[0]);
    const allPodiumsIdentical = podiums.every((p) => JSON.stringify(p) === refPodiumJson);
    const manualRefreshes = ws.reduce((sum, w) => sum + Math.max(0, w.loads - w.loadsAfterOpen), 0);

    const passed =
      !partialVoteViolation &&
      !blankScreenViolation &&
      !duplicateItemViolation &&
      !orderMismatchViolation &&
      !repeatVoteViolation &&
      allPodiumsIdentical &&
      manualRefreshes === 0 &&
      errors.length === 0 &&
      totalMissionsPlayed >= 50 &&
      podiums[0].length === PARTICIPANTS;

    const summary = {
      run: runNum,
      roomCode,
      participants: PARTICIPANTS,
      totalMissionsPlayed,
      completedCount,
      skippedCount,
      guessesSubmitted,
      votingItems: expectedVotingItems,
      throttledGuest: throttleGuest,
      slowestGuestFullListMs,
      throttledGuestMs,
      allPodiumMs,
      sawLoadingOnGuest,
      sawLoadingOnThrottledGuest,
      partialVoteViolation,
      blankScreenViolation,
      duplicateItemViolation,
      orderMismatchViolation,
      repeatVoteViolation,
      allPodiumsIdentical,
      manualRefreshes,
      errorCount: errors.length,
      errors: errors.slice(0, 5),
      top3: podiums[0].slice(0, 3),
      elapsedSec: Number(((Date.now() - tRunStart) / 1000).toFixed(1)),
      passed,
    };
    console.log('[Run ' + runNum + '] RESULT:', JSON.stringify(summary, null, 2));
    return summary;
  } finally {
    await Promise.all(ws.map((w) => w.ctx.close().catch(() => {})));
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const summaries = [];
  try {
    for (let r = 1; r <= RUNS; r++) {
      const s = await runStress(browser, r, r === THROTTLE_RUN);
      summaries.push(s);
      if (!s.passed) {
        console.error('Run ' + r + ' FAILED — stopping early for inspection.');
        break;
      }
    }
  } finally {
    await browser.close();
  }
  console.log('\n=== FINAL STRESS SUMMARY ===');
  console.log(JSON.stringify(summaries, null, 2));
  const allPassed = summaries.length === RUNS && summaries.every((s) => s.passed);
  process.exit(allPassed ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
