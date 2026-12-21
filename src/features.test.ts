import { beforeEach, describe, expect, it } from 'vitest';
import { AD_PLACEMENTS, LIVE_ADMOB, TEST_ADMOB, admobIds, showBanner } from './admob';
import { BRAND, STORY_SITE } from './brand';
import { detectDomains, gearWord } from './domains';
import { whatsAppInvite } from './invite';
import { paidPlansEnabled } from './release';
import { buildMatch } from './logic';
import { buildPlayers } from './test-roster';
import { copy } from './i18n';
import { clearPlan, freeSkipAllowance, PRODUCTS, readPlan, skipLockMs } from './plan';
import { clearMissionHistory } from './safe';
import { storyCard } from './story';
import { spiceAllows } from './spice';
import { SKIP_LOCK_MS } from './types';

beforeEach(() => {
  clearMissionHistory();
  clearPlan();
});

function room() {
  return buildPlayers('host', 'נועם').map((player) => ({ ...player, joined: true, ready: true }));
}

function dealt(concept: string | null, spice: 'family' | 'friends' | 'bold' = 'friends') {
  const match = buildMatch(room(), concept, 1_000, 0, [], spice);
  return [...match.records, ...Object.values(match.queues).flat()];
}

function assertUnique(rows: Array<{ id: string; templateId: string; family: string }>) {
  expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  expect(new Set(rows.map((row) => row.templateId)).size).toBe(rows.length);
  expect(new Set(rows.map((row) => row.family)).size).toBe(rows.length);
}

describe('context-aware concepts', () => {
  it('reads several settings at once and keeps a bar out of the word friends', () => {
    expect(detectDomains('אקרו יוגה בפארק')).toEqual(['park', 'acroyoga']);
    expect(detectDomains('יום הולדת באולם ספורט עם כדורסל')).toEqual(['sports', 'party']);
    expect(detectDomains('ערב חברים בבית בסלון')).toEqual(['home']);
    expect(detectDomains('לחיים על הערב')).toEqual([]);
    expect(detectDomains('ארוחת ערב במסעדה')).toEqual(['pub', 'dinner']);
    expect(detectDomains('חופשה בנסיעה')).toEqual(['trip']);
    expect(detectDomains('דייט נייט')).toEqual(['date']);
    expect(detectDomains('פיקניק בפארק')).toEqual(['park']);
    expect(detectDomains('יום הולדת בבריכה')).toEqual(['beach', 'party']);
    expect(detectDomains('מסיבת רווקות')).toEqual(['party', 'bach']);
    expect(detectDomains('חנוכה ופורים')).toEqual(['holiday']);
    expect(detectDomains('טיול וקמפינג')).toEqual(['hike']);
    expect(detectDomains('ערב גיבוש')).toEqual(['office']);
    expect(gearWord('אולם ספורט עם כדורסל')).toMatchObject({ he: 'כדורסל', en: 'basketball' });
    expect(copy.he.conceptBody).toContain('בפארק');
    expect(copy.en.conceptBody).toContain('sports hall');
  });

  it('deals park, acro, and basketball missions without repeating a family', () => {
    const park = dealt('פארק');
    const parkText = park.map((row) => row.he).join('\n');
    const parkPool = buildMatch(room(), 'פארק', 1_000, 0).pool.map((row) => row.he).join('\n');
    expect(parkText).toMatch(/עץ/);
    expect(parkText).toMatch(/דשא/);
    expect(parkPool).toMatch(/צעדים|לרוץ/);
    expect(park.filter((row) => row.concept).length / park.length).toBeGreaterThanOrEqual(0.75);
    assertUnique(park);

    const acro = dealt('אקרו יוגה');
    const poses = acro.filter((row) => row.family === 'acro-pose');
    expect(poses).toHaveLength(1);
    expect(poses[0].he).toMatch(/מטוס|כס|פלייר|בייס|ספוטר|כוכב|עטלף|לוויתן/);
    expect(acro.filter((row) => row.family === 'countdown')).toHaveLength(1);
    assertUnique(acro);

    const sports = dealt('אולם ספורט עם כדורסל');
    const sportsText = sports.map((row) => `${row.he}\n${row.en}`).join('\n');
    expect(sportsText).toMatch(/כדורסל|basketball/);
    expect(sportsText).toMatch(/פסק זמן|timeout/i);
    expect(sports.some((row) => row.family.startsWith('sports-'))).toBe(true);
    assertUnique(sports);
  });
});

describe('spice levels', () => {
  it('keeps family rooms free of bold missions and lets bold rooms draw them', () => {
    const family = dealt('מסיבה בפאב עם כדורסל', 'family');
    expect(family.every((row) => spiceAllows(row, 'family'))).toBe(true);
    expect(family.some((row) => row.family.startsWith('bold-') || row.family.startsWith('pub-'))).toBe(false);
    assertUnique(family);

    const friends = dealt('מסיבה בפאב', 'friends');
    expect(friends.some((row) => row.family.startsWith('bold-'))).toBe(false);
    expect(friends.some((row) => row.family.startsWith('pub-'))).toBe(true);
    assertUnique(friends);

    const bold = dealt('מסיבה בפאב', 'bold');
    expect(bold.some((row) => row.family.startsWith('bold-'))).toBe(true);
    expect(bold.every((row) => spiceAllows(row, 'bold'))).toBe(true);
    assertUnique(bold);
  });
});

describe('invites, podium share, and ads', () => {
  it('formats a WhatsApp invite with the room code and no dead link', () => {
    expect(paidPlansEnabled()).toBe(false);
    expect(paidPlansEnabled('true')).toBe(true);
    expect(paidPlansEnabled('false')).toBe(false);
    expect(paidPlansEnabled('')).toBe(false);
    const hebrew = 'בואו לשחק Qovert! פתחו את האפליקציה והצטרפו לחדר: 482913';
    const english = 'Come play Qovert! Open the app and join room: 482913';
    expect(whatsAppInvite('482913', 'he')).toBe(hebrew);
    expect(whatsAppInvite('482913', 'en')).toBe(english);
    expect(whatsAppInvite('482913', 'he')).not.toMatch(/qovert\.app|https?:\/\//);
    expect(whatsAppInvite('482913', 'en', '  ')).toBe(english);
    expect(whatsAppInvite('482913', 'he', 'https://play.google.com/store/apps/details?id=com.qovert.app')).toBe(
      `${hebrew} https://play.google.com/store/apps/details?id=com.qovert.app`,
    );
    expect(whatsAppInvite('482913', 'en', 'https://qovert.app')).toBe(`${english} https://qovert.app`);
    expect(BRAND).toBe('Qovert');
    expect(STORY_SITE).toBe('qovert.app');
    expect(copy.he.whatsAppCopy).toBe('העתק לינק לוואטסאפ');
    expect(copy.en.whatsAppCopy).toBe('Copy WhatsApp Invite');
    expect(copy.he.whatsAppCopied).toBe('הועתק לוואטסאפ! ✓');
    expect(copy.en.whatsAppCopied).toBe('Copied for WhatsApp! ✓');
  });

  it('builds podium share data and names a detective only after a catch', () => {
    const players = room();
    const match = buildMatch(players, null, 1_000, 0);
    const quiet = storyCard(players, match.records, [], 'he');
    expect(quiet.detectiveName).toBeNull();
    expect(quiet.detectiveLabel).toBe('בלש הערב');
    expect(quiet.detectiveLine).toBeNull();
    expect(quiet.detectiveCount).toBe(0);
    expect(quiet.winnerName).toBeTruthy();
    expect(quiet.places.length).toBeGreaterThan(0);
    expect(quiet.places[0].name).toBe(quiet.winnerName);
    const caught = storyCard(
      players,
      match.records,
      [{ id: 'g1', missionId: match.records[0].id, guesserId: 'you', who: 'יוסי', what: 'משימה', caught: true }],
      'en',
    );
    expect(caught.detectiveLabel).toBe('Detective of the Night');
    expect(caught.detectiveName).toBe('נועם');
    expect(caught.detectiveCount).toBe(1);
    expect(caught.detectiveLine).toBe('🕵️ Detective of the Night: נועם (1 correct guess)');
    expect(caught.winnerScore).toBeTypeOf('number');
  });

  it('keeps the banner on the free game screen and the paid clocks and allowances distinct', () => {
    const base = { screen: 'game', alertOpen: false, guessOpen: false, rewardOpen: false, tier: 'free' as const };
    expect(showBanner(base)).toBe(true);
    expect(showBanner({ ...base, screen: 'lobby' })).toBe(false);
    for (const screen of ['home', 'concept', 'summary', 'vote', 'podium', 'interstitial']) {
      expect(showBanner({ ...base, screen })).toBe(false);
    }
    expect(showBanner({ ...base, alertOpen: true })).toBe(true);
    expect(showBanner({ ...base, guessOpen: true })).toBe(false);
    expect(showBanner({ ...base, rewardOpen: true })).toBe(false);
    expect(showBanner({ ...base, tier: 'premium' })).toBe(false);
    expect(showBanner({ ...base, tier: 'vip' })).toBe(false);
    expect(admobIds().appId).toBe(TEST_ADMOB.appId);
    expect(admobIds().banner).toBe(TEST_ADMOB.banner);
    expect(skipLockMs('vip')).toBe(SKIP_LOCK_MS);
    expect(skipLockMs('free')).toBe(SKIP_LOCK_MS);
    expect(skipLockMs('premium')).toBe(SKIP_LOCK_MS);
    expect(freeSkipAllowance('free')).toBe(0);
    expect(freeSkipAllowance('premium')).toBe(0);
    expect(freeSkipAllowance('vip')).toBe(0);
    expect(PRODUCTS.premium).toMatchObject({ id: 'sidequest_premium_personal', priceIls: 20 });
    expect(PRODUCTS.vip).toMatchObject({ id: 'sidequest_vip_host', priceIls: 50 });
    const store = new Map<string, string>();
    const fake = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    };
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: fake });
    try {
      store.set('sidequest-plan', 'vip');
      expect(readPlan()).toBe('vip');
    } finally {
      clearPlan();
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
    expect(copy.he.planPremiumPerk).toBe('בלי פרסומות אצלך');
    expect(copy.en.planVipPerk).toBe('No ads for the whole room');
    expect(copy.he.planVipClock).toBe('החדר שאתם פותחים נשאר בלי פרסומות');
    expect(copy.he.shareInstagram).toBe('שתף לאינסטגרם');
    expect(copy.en.shareInstagram).toBe('Share to Instagram');
    expect(copy.he.planFree).toBe('חינם — כולל פרסומות');
    expect(copy.en.planFree).toBe('Free — includes ads');
    expect(copy.he.conceptLimit(500, 462)).toBe('עד 500 תווים · נותרו 462 תווים');
    expect(copy.en.conceptLimit(500, 462)).toBe('Up to 500 characters · 462 left');
    const visible = [copy.he, copy.en]
      .flatMap((table) => Object.values(table))
      .filter((value): value is string => typeof value === 'string')
      .join('\n');
    expect(visible).not.toMatch(/SideQuest|sidequest/i);
    expect(copy.he.tagline).toBe('המשחק שבונה משימות על האירוע שלך ועל החברים שלך');
    expect(copy.en.tagline).toBe('The party game that builds secret missions around your event and your friends');
    expect(copy.he.conceptBody).toContain('חנוכה');
    expect(copy.he.conceptBody).toContain('מסיבת רווקות');
    expect(copy.en.conceptBody).toContain('Hanukkah');
    expect(copy.en.conceptBody).toContain('camping');
    expect(AD_PLACEMENTS.banner).toBe('Qovert_Banner_Main');
    expect(AD_PLACEMENTS.interstitial).toBe('Qovert_Interstitial_EndOfRound');
    expect(AD_PLACEMENTS.rewarded).toBe('Qovert_Rewarded_BonusSkip');
    expect(LIVE_ADMOB.appId).toBe('ca-app-pub-5443439756664149~1498511276');
    expect(LIVE_ADMOB.banner).toBe('ca-app-pub-5443439756664149/3537662891');
    expect(LIVE_ADMOB.interstitial).toBe('ca-app-pub-5443439756664149/3024500883');
    expect(LIVE_ADMOB.rewarded).toBe('ca-app-pub-5443439756664149/4800616984');
  });
});
