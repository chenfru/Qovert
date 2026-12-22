import type { Lang } from './types';

export interface Copy {
  tagline: string;
  gameGuide: string;
  introTitle: string;
  guideGoalTitle: string;
  guideGoal: readonly string[];
  guideNeedTitle: string;
  guideNeeds: readonly string[];
  guidePrepTitle: string;
  guideSteps: readonly string[];
  guidePlayTitle: string;
  guidePlayLead: string;
  guidePlayHead: readonly [string, string, string];
  guidePlayRows: readonly { want: string; press: string; happens: string }[];
  guideScoreTitle: string;
  guideScoreHead: readonly [string, string];
  guideScoreRows: readonly { event: string; points: string; tone: 'plus' | 'minus' }[];
  guideEndTitle: string;
  guideEnd: string;
  introHide: string;
  introContinue: string;
  guideClose: string;
  createRoom: string;
  joinRoom: string;
  joinTitle: string;
  joinHint: string;
  codeLabel: string;
  codeError: string;
  enterRoom: string;
  scan: string;
  scanning: string;
  scanFailed: string;
  conceptTitle: string;
  conceptBody: string;
  conceptLimit: (max: number, left: number) => string;
  spiceLabel: string;
  spiceFamily: string;
  spiceFamilyHint: string;
  spiceFriends: string;
  spiceFriendsHint: string;
  spiceBold: string;
  spiceBoldHint: string;
  spiceBadge: (name: string) => string;
  confirm: string;
  skip: string;
  nameTitle: string;
  nameLabel: string;
  nameEntry: string;
  nameHint: string;
  nameMissing: string;
  soloBadge: string;
  soloYou: string;
  pickIcon: string;
  iconTaken: string;
  continue: string;
  backLobbyTitle: string;
  backLobbyBody: string;
  backLobbyConfirm: string;
  backVoteTitle: string;
  backVoteBody: string;
  backVoteConfirm: string;
  backHomeTitle: string;
  backHomeBody: string;
  backHomeConfirm: string;
  joining: (code: string) => string;
  lobbyTitle: string;
  roomCode: string;
  roomCodeLive: string;
  copyCode: string;
  copied: string;
  shareJoin: string;
  shareJoinCopied: string;
  scanToJoin: string;
  copyAction: string;
  shareAction: string;
  copiedBang: string;
  webLinkNote: string;
  podiumCopyLink: string;
  homeShare: string;
  playCta: string;
  inRoom: (count: number) => string;
  readyCount: (ready: number, total: number) => string;
  playerColumn: string;
  statusColumn: string;
  statusReady: string;
  statusWaiting: string;
  you: string;
  host: string;
  ready: string;
  readyDone: string;
  start: string;
  startLocked: string;
  waitingPlayers: string;
  startMinGroup: string;
  startMinCouple: string;
  startNeedReady: string;
  hostWillStart: string;
  demoReady: string;
  yourMission: string;
  target: (name: string) => string;
  fromConcept: string;
  easy: string;
  medium: string;
  hard: string;
  doneCount: (done: number, skips: number) => string;
  complete: string;
  skipMission: string;
  watchAdSkip: string;
  skipRule: string;
  impossible: string;
  impossibleReported: string;
  impossibleYes: string;
  impossibleNo: string;
  impossibleWaiting: string;
  impossibleVoided: string;
  impossiblePenalty: string;
  finish: string;
  endGame: string;
  caughtYou: string;
  leaveRoom: string;
  endWaiting: string;
  fastForward: string;
  outOfMissions: string;
  waitingMission: string;
  waitingSlow: string;
  retryNextMission: string;
  resumeActiveGame: string;
  popup: string;
  missionAlert: string;
  missionAlertTitle: string;
  webGameLink: string;
  difficultySummary: (easy: number, medium: number, hard: number) => string;
  ok: string;
  knowWho: string;
  guessTitle: string;
  guessWho: string;
  guessWhat: string;
  guessFree: string;
  guessSubmit: string;
  guessMissing: string;
  guessSendFailed: string;
  guessesTitle: string;
  guessLine: (who: string, what: string) => string;
  guessBy: (name: string) => string;
  guessOf: (name: string) => string;
  accuserLine: (name: string) => string;
  accusationLine: (suspect: string, mission: string) => string;
  guessMatch: string;
  modeOfflineOnly: string;
  privacy: string;
  terms: string;
  privacySettings: string;
  privacySettingsWeb: string;
  safetyTitle: string;
  safetyBody: string;
  safetyAgreeLead: string;
  safetyAgreeMid: string;
  safetyContinue: string;
  modeGroup: string;
  modeCouple: string;
  coupleNote: string;
  coupleDone: string;
  coupleCatch: string;
  coupleWaiting: string;
  coupleCaughtYes: string;
  coupleCaughtNo: string;
  coupleBannerCaught: string;
  coupleBannerEscaped: string;
  coupleFinish: string;
  coupleFinishWaiting: string;
  coupleFinishPartner: string;
  coupleFinishLockedNote: string;
  coupleReturnToGame: string;
  coupleScore: (name: string, score: number) => string;
  coupleWinner: (name: string) => string;
  coupleTie: string;
  liveConnecting: string;
  liveMissing: string;
  liveFailed: string;
  reconnectTitle: string;
  reconnectBody: string;
  rejoin: string;
  caught: string;
  notCaught: string;
  colCaught: string;
  prototypeCatch: string;
  prototypeLobby: string;
  demoCatch: string;
  closeTitle: string;
  closeBody: string;
  closeConfirm: string;
  leaveTitle: string;
  leaveBody: string;
  leaveConfirm: string;
  readyTitle: string;
  readyBody: string;
  readyConfirm: string;
  voteWaiting: string;
  ownMissionWaiting: (voted: number, total: number) => string;
  ownCatchWaiting: (voted: number, total: number) => string;
  catchVoteProgress: (voted: number, total: number) => string;
  catchVotePendingHint: string;
  voteProgressCount: (voted: number, total: number) => string;
  voteSyncing: string;
  voteAdvance: string;
  cancel: string;
  leftTitle: string;
  leftBody: string;
  home: string;
  summaryTitle: string;
  summaryBody: string;
  youCompleted: (n: number) => string;
  allMissions: string;
  statusCompleted: string;
  statusSkipped: string;
  statusFreeSkip: string;
  statusGuessed: string;
  statusCaught: string;
  statusImpossible: string;
  statusVoided: string;
  noMissions: string;
  startVoting: string;
  toPodium: string;
  voteTitle: string;
  voteHint: string;
  whoseMission: (name: string) => string;
  approve: string;
  reject: string;
  yesNo: (yes: number, no: number) => string;
  catchVoteLine: (cast: number, total: number) => string;
  approved: string;
  rejected: string;
  nextMission: string;
  seePodium: string;
  approveAll: string;
  voteProgress: (i: number, n: number) => string;
  podium: string;
  podiumHint: string;
  fullRanking: string;
  colApproved: string;
  colSkips: string;
  colMisses: string;
  colScore: string;
  playAgain: string;
  back: string;
  place: (n: number) => string;
  langLabel: string;
  qrLabel: string;
  qrEnlarge: string;
  qrClose: string;
  removeAds: string;
  planTitle: string;
  planFree: string;
  continueWithAds: string;
  planPremium: string;
  planPremiumBody: string;
  planPremiumPerk: string;
  buyPremium: string;
  planVip: string;
  planVipBody: string;
  planVipPerk: string;
  planVipClock: string;
  buyVip: string;
  vipRoom: string;
  adBannerLabel: string;
  adInterstitialLabel: string;
  adRewardedLabel: string;
  adPreview: string;
  adClose: string;
  adCountdown: (n: number) => string;
  adRewardEarly: string;
  planReset: string;
  whatsAppCopy: string;
  whatsAppCopied: string;
  whatsAppShare: string;
  shareInstagram: string;
  storyShare: string;
  storyDownload: string;
}

export const copy: Record<Lang, Copy> = {
  he: {
    tagline: 'המשחק שבונה משימות על האירוע שלך ועל החברים שלך',
    gameGuide: 'איך משחקים',
    introTitle: 'איך משחקים',
    guideGoalTitle: '🎯 מטרת המשחק',
    guideGoal: [
      'כל שחקן מקבל משימות סודיות (למשל: "תגיד את המילה \'בננה\' בשיחה"). עליכם לבצע אותן בלי שמישהו ישים לב, ובמקביל לנסות לתפוס את האחרים באמצע משימה.',
      'מי שצבר הכי הרבה נקודות מנצח.',
    ],
    guideNeedTitle: '🧩 מה צריך',
    guideNeeds: [
      'טלפון לכל שחקן (גם דרך הדפדפן זה בסדר :))',
      '2 שחקנים (מצב זוג) או 3 ויותר (מצב קבוצה)',
    ],
    guidePrepTitle: '🚀 הכנה',
    guideSteps: [
      'אחד השחקנים פותח חדר ובוחר מצב: זוג או קבוצה.',
      'כל השאר מצטרפים מהטלפון.',
      'לוחצים "התחל משחק". כל שחקן מקבל משימה סודית, שמופיעה רק על המסך שלו.',
    ],
    guidePlayTitle: '🎲 איך משחקים',
    guidePlayLead: 'בכל רגע במשחק אפשר לעשות אחד משלושה דברים:',
    guidePlayHead: ['אני רוצה…', 'לוחצים', 'מה קורה'],
    guidePlayRows: [
      {
        want: 'לדווח שסיימתי משימה',
        press: '"ביצעתי"',
        happens: 'מקבלים נקודות ומשימה חדשה. במצב זוג, השחקן השני רואה את זה ויכול ללחוץ "עליתי עליך".',
      },
      {
        want: 'להחליף משימה',
        press: '"דלג"',
        happens: 'מקבלים משימה חדשה, אבל זה עולה נקודה.',
      },
      {
        want: 'להאשים מישהו',
        press: '"אני יודע מי זה!" (קבוצה) או "תפסתי אותך!" (זוג)',
        happens: 'אם צדקתם, אתם מרוויחים נקודה והנתפס מפסיד נקודה. אם טעיתם, אתם מפסידים נקודה.',
      },
    ],
    guideScoreTitle: '🏆 ניקוד (זהה בשני המצבים)',
    guideScoreHead: ['מה קרה', 'נקודות'],
    guideScoreRows: [
      { event: 'השלמת משימה קלה / בינונית / קשה', points: '+1 / +2 / +3', tone: 'plus' },
      { event: 'תפסתם מישהו אחר', points: '+1', tone: 'plus' },
      { event: 'דילגתם על משימה', points: '−1', tone: 'minus' },
      { event: 'מישהו תפס אתכם', points: '−1', tone: 'minus' },
      { event: 'האשמתם ולא צדקתם', points: '−1', tone: 'minus' },
    ],
    guideEndTitle: '🏁 סיום',
    guideEnd: 'המשחק נגמר בתום הזמן שנקבע. במצב זוג, הוא נגמר גם כששניכם לוחצים "סיימנו". אז נפתח הפודיום עם הניקוד של כולם.',
    introHide: 'קראתי, לא להציג יותר',
    introContinue: 'הבנתי, למסך הפתיחה',
    guideClose: 'חזרה',
    createRoom: 'פתיחת חדר חדש',
    joinRoom: 'הצטרפות לחדר קיים',
    joinTitle: 'הצטרפות לחדר',
    joinHint: 'הקלידו את הקוד המספרי, או סרקו את קוד ה-QR של החדר.',
    codeLabel: 'קוד החדר',
    codeError: 'הקוד צריך להיות מספר בן 4 עד 8 ספרות.',
    enterRoom: 'כניסה לחדר',
    scan: 'סריקת QR',
    scanning: 'מכוונים את המצלמה לקוד',
    scanFailed: 'לא הצלחנו לפתוח את המצלמה. אפשר להקליד את הקוד.',
    conceptTitle: 'קונספט לאירוע',
    conceptBody: 'ציינו איפה זה מתקיים (בבית, בפארק, בפיקניק, בים או בבריכה, במסעדה, במשרד, בנסיעה, בדייט, במסיבה או ביום הולדת, באולם ספורט, במסיבת רווקות, בחנוכה, בפורים, בערב גיבוש, בטיול או בקמפינג...), מה חוגגים ואיזה ציוד יש — כדי שהמשימות יתאימו בול!',
    conceptLimit: (max, left) => `עד ${max} תווים · נותרו ${left} תווים`,
    spiceLabel: 'רמת חריפות',
    spiceFamily: 'משפחתי / עבודה',
    spiceFamilyHint: 'רגוע ונקי',
    spiceFriends: 'חברים',
    spiceFriendsHint: 'מצחיק ושובב',
    spiceBold: 'נועז',
    spiceBoldHint: 'למסיבות ופאבים',
    spiceBadge: (name) => `חריפות · ${name}`,
    confirm: 'אישור',
    skip: 'דילוג (ללא קונספט)',
    nameTitle: 'איך קוראים לך?',
    nameLabel: 'השם שלך',
    nameEntry: 'הכניסו את השם שלכם...',
    nameHint: 'בלי הרשמה. רק כדי שהחדר ידע מי אתם.',
    nameMissing: 'כתבו שם כדי להיכנס לחדר.',
    soloBadge: 'משימה אישית · בלי לעורר חשד',
    soloYou: 'את/ה',
    pickIcon: 'בחר/י אייקון',
    iconTaken: 'תפוס',
    continue: 'המשך',
    backLobbyTitle: 'לצאת מהסיבוב?',
    backLobbyBody: 'חוזרים לחדר ההמתנה. המשימות של הסיבוב הזה לא נשמרות.',
    backLobbyConfirm: 'חזרה לחדר המתנה',
    backVoteTitle: 'לצאת מההצבעה?',
    backVoteBody: 'חוזרים לסיכום. אפשר להתחיל את ההצבעה מחדש.',
    backVoteConfirm: 'חזרה לסיכום',
    backHomeTitle: 'לחזור הביתה?',
    backHomeBody: 'הסיכום של הסיבוב הזה יימחק.',
    backHomeConfirm: 'חזרה הביתה',
    joining: (code) => `נכנסים לחדר ${code}`,
    lobbyTitle: 'חדר המתנה',
    roomCode: 'קוד החדר',
    roomCodeLive: 'קוד חדר',
    copyCode: 'העתקת קוד',
    copied: 'הועתק',
    shareJoin: 'שתפו קישור הצטרפות',
    shareJoinCopied: 'הקישור הועתק',
    scanToJoin: 'סרקו כדי להיכנס לחדר',
    copyAction: 'העתק',
    shareAction: 'שתף',
    copiedBang: 'הועתק!',
    webLinkNote: 'שתפו קישור לאתר הוובי של המשחק',
    webGameLink: 'קישור למשחק באתר הוובי',
    podiumCopyLink: 'העתק קישור למשחק',
    homeShare: 'שתף את Qovert',
    playCta: 'רוצים לארח משחק משלכם? הורידו את האפליקציה ב-Google Play',
    inRoom: (count) => `בחדר · ${count}`,
    readyCount: (ready, total) => `${ready} מתוך ${total} מוכנים`,
    playerColumn: 'שם משתתף',
    statusColumn: 'סטטוס',
    statusReady: 'מוכן ✓',
    statusWaiting: 'ממתין…',
    you: 'אתם',
    host: 'מארח',
    ready: 'מוכן להתחיל משחק',
    readyDone: 'אתם מוכנים',
    start: 'התחל משחק',
    startLocked: 'הכפתור נפתח כשלכולם יש ✓',
    waitingPlayers: 'מחכים לעוד שחקנים בחדר',
    startMinGroup: 'צריך לפחות 3 שחקנים כדי להתחיל משחק קבוצתי',
    startMinCouple: 'צריך 2 שחקנים כדי להתחיל משחק זוגי',
    startNeedReady: 'ממתינים שכל השחקנים יסמנו מוכנות',
    hostWillStart: 'ברגע שכולם מוכנים, המארח יתחיל.',
    demoReady: 'דמו: סמנו את כולם כמוכנים',
    yourMission: 'המשימה שלך',
    target: (name) => `היעד: ${name}`,
    fromConcept: 'מתוך הקונספט',
    easy: 'קלה · 1 נק׳',
    medium: 'בינונית · 2 נק׳',
    hard: 'קשה · 3 נק׳',
    doneCount: (done, skips) => `הושלמו ${done} · דילוגים ${skips}`,
    complete: 'ביצעתי את המשימה',
    skipMission: 'דלג משימה',
    watchAdSkip: 'צפה בפרסומת קצרה כדי לדלג עכשיו',
    skipRule: 'כל דילוג מוריד נקודה.',
    impossible: 'לא ניתן לבצע את המשימה',
    impossibleReported: 'דווח: לא ניתן לבצע את המשימה',
    impossibleYes: 'אכן לא ניתן היה לבצע',
    impossibleNo: 'דווקא היה ניתן לבצע',
    impossibleWaiting: 'שאר השחקנים מצביעים אם באמת לא ניתן היה לבצע.',
    impossibleVoided: 'בוטלה — 0 נקודות',
    impossiblePenalty: 'דילוג — −1',
    finish: 'סיימתי',
    endGame: 'לסיים משחק',
    caughtYou: 'עליתי עליך',
    leaveRoom: 'עזוב חדר',
    endWaiting: 'סימנת סיימתי · ממתינים שהמארח יתחיל את ההצבעה',
    fastForward: 'מצב אב־טיפוס: דלג על הטיימר',
    outOfMissions: 'לא נשארו משימות חדשות. אפשר לסיים.',
    waitingMission: 'המשימה הבאה בדרך…',
    waitingSlow: 'טעינת המשימה הבאה לוקחת זמן רב מהרגיל.',
    retryNextMission: 'נסה שוב לקבל משימה',
    resumeActiveGame: 'חזרה למשחק הפעיל',
    popup: 'משתתף הצליח לבצע משימה!',
    missionAlert: 'מישהו ביצע משימה! חושדים במישהו?',
    missionAlertTitle: '🔔 משימה הושלמה! — Qovert',
    difficultySummary: (easy, medium, hard) => {
      const parts: string[] = [];
      if (easy) parts.push(`${easy} קל (+${easy})`);
      if (medium) parts.push(`${medium} בינוני (+${medium * 2})`);
      if (hard) parts.push(`${hard} קשה (+${hard * 3})`);
      return parts.join(' · ');
    },
    ok: 'קיבלתי',
    knowWho: 'אני יודע מי זה!',
    guessTitle: 'מי לדעתך הצליח?',
    guessWho: 'מי ביצע את המשימה?',
    guessWhat: 'מה הייתה המשימה שלו?',
    guessFree: 'במילים שלכם. אין צורך בניסוח המדויק.',
    guessSubmit: 'שליחת ניחוש',
    guessMissing: 'כתבו שם, ומה לדעתכם הייתה המשימה.',
    guessSendFailed: 'שליחת הניחוש נכשלה. נסו לשלוח שוב.',
    guessesTitle: 'ניחושים',
    guessLine: (who, what) => `ניחוש: ${who} — ${what}`,
    guessBy: (name) => `${name} ניחש`,
    guessOf: (name) => `ניחוש של ${name}:`,
    accuserLine: (name) => `מנחש: ${name}`,
    accusationLine: (suspect, mission) => `חושד ב־${suspect}: "${mission}"`,
    guessMatch: 'השם תואם למי שבאמת ביצע. אפשר לאשר בלחיצה.',
    modeOfflineOnly: 'בעיית חיבור לשרת, נסו שוב',
    privacy: 'מדיניות פרטיות',
    terms: 'תנאי השימוש',
    privacySettings: 'הגדרות פרטיות',
    privacySettingsWeb: 'בדפדפן אין חלון הסכמה של Google. באפליקציית Android אפשר לעדכן מכאן את בחירת הפרסום.',
    safetyTitle: 'משחקים בבטחה',
    safetyBody: "משחקים בבטחה: בוחרים מה לעשות, מכבדים 'לא' ולא מסכנים אף אחד. כל משימה — גם במצב זוג וגם ברמת נועז — היא התנדבותית לגמרי. מכבדים את הגבולות ואת ההסכמה של בן או בת הזוג ושל מי שנמצא מסביב, ואפשר לדלג או להפסיק בכל רגע.",
    safetyAgreeLead: 'קראתי ואני מסכים/ה ל',
    safetyAgreeMid: ' ול',
    safetyContinue: 'אפשר לשחק',
    modeGroup: 'רב משתתפים (קבוצה)',
    modeCouple: 'זוג (2 שחקנים)',
    coupleNote: 'במצב זוג כל אחד מקבל משימה אישית. כשמישהו מסיים מתקבלת התראה עם אפשרות ללחוץ "עליתי עליך", ובסיום שניכם לוחצים "סיימנו".',
    coupleDone: 'ביצעתי',
    coupleCatch: 'עליתי עליך',
    coupleWaiting: 'ממתין לאישור הפרטנר...',
    coupleCaughtYes: 'אוי לא - עלו עליי',
    coupleCaughtNo: 'יש הצלחתי',
    coupleBannerCaught: 'עליתם עליו. נקודה למי שתפס, ומינוס למי שנתפס.',
    coupleBannerEscaped: 'המשימה הצליחה. מינוס למי שתפס.',
    coupleFinish: 'סיימנו',
    coupleFinishWaiting: 'סימנת סיימנו · ממתין לפרטנר',
    coupleFinishPartner: 'הפרטנר סימן סיימנו. אפשר ללחוץ גם.',
    coupleFinishLockedNote: 'פעולות המשחק נעולות בזמן ההמתנה לפרטנר.',
    coupleReturnToGame: 'חזרה למשחק',
    coupleScore: (name, score) => `${name} · ${score}`,
    coupleWinner: (name) => `המנצח: ${name}`,
    coupleTie: 'תיקו',
    liveConnecting: 'מתחברים לחדר…',
    liveMissing: 'החדר לא נמצא. בדקו את הקוד.',
    liveFailed: 'בעיית חיבור לשרת, נסו שוב',
    reconnectTitle: 'החיבור לחדר נקטע',
    reconnectBody: 'אפשר לחזור לאותו משחק. המסך לא נשאר תקוע.',
    rejoin: 'חזרה לחדר',
    caught: 'עלו עליו (−1)',
    notCaught: 'לא עלו עליו',
    colCaught: 'עליות',
    prototypeCatch: 'מצב אב־טיפוס בלבד (לא יופיע בגרסה האמיתית) — עזרה לבדיקת "אני יודע מי זה!"',
    prototypeLobby: 'אחרי תחילת המשחק יופיעו כאן השם והמשימה הסודית של שחקן מדומה, וכפתור שמפעיל את ההשלמה מיד.',
    demoCatch: 'דמו: הפעל השלמת משימה של שחקן אחר',
    closeTitle: 'לסגור את החדר?',
    closeBody: 'כולם יעברו למסך הסיום, להצבעה ולפודיום.',
    closeConfirm: 'סגירת חדר',
    leaveTitle: 'לצאת מהמשחק?',
    leaveBody: 'החדר נשאר פתוח לשאר.',
    leaveConfirm: 'יציאה',
    readyTitle: 'לסמן שסיימת?',
    readyBody: 'החדר נשאר פתוח. כשהמארח סוגר את הסיבוב, כולם עוברים יחד להצבעה.',
    readyConfirm: 'סיימתי',
    voteWaiting: 'ממתינים שכל המשתתפים הזכאים יצביעו על אותו פריט.',
  ownMissionWaiting: (voted, total) => `זו המשימה שלך — ממתינים להצבעות שאר המשתתפים (${voted}/${total}).`,
  ownCatchWaiting: (voted, total) => `זו המשימה שלך — שאר המשתתפים מצביעים על הניחוש (${voted}/${total}).`,
  catchVoteProgress: (voted, total) => `הצבעת תפיסה: ${voted}/${total} הצביעו`,
  catchVotePendingHint: 'יש להשלים את הצבעת התפיסה לפני הצבעת אישור/סירוב.',
  voteProgressCount: (voted, total) => `${voted}/${total} הצביעו`,
    voteSyncing: 'טוען את רשימת המשימות המלאה...',
    voteAdvance: 'הבא',
    cancel: 'ביטול',
    leftTitle: 'יצאתם מהמשחק',
    leftBody: 'החדר נשאר פתוח. אפשר לחזור הביתה.',
    home: 'חזרה הביתה',
    summaryTitle: 'המשחק נגמר',
    summaryBody: 'עברו על המשימות ששוחקו בחדר, ואז הצביעו אם הן באמת קרו.',
    youCompleted: (n) => `השלמתם ${n} משימות`,
    allMissions: 'כל המשימות ששוחקו',
    statusCompleted: 'בוצעה',
    statusSkipped: 'דילוג · −1',
    statusFreeSkip: 'דילוג · −1',
    statusGuessed: 'בוצעה · נשלח ניחוש',
    statusCaught: 'עלו עליו · −1',
    statusImpossible: 'דווח: לא ניתן לבצע',
    statusVoided: 'בוטלה · 0',
    noMissions: 'עוד אין משימות שנסגרו.',
    startVoting: 'התחל הצבעה',
    toPodium: 'לפודיום',
    voteTitle: 'זה באמת קרה?',
    voteHint: 'דברו על זה בחדר, ואז כל אחד מצביע.',
    whoseMission: (name) => `המשימה של ${name}`,
    approve: 'אשר',
    reject: 'סרב',
    yesNo: (yes, no) => `${yes} בעד · ${no} נגד`,
    catchVoteLine: (cast, total) => `${cast}/${total} הצביעו: עלו עליו`,
    approved: 'אושר — הנקודות נספרות',
    rejected: 'נדחה — 0 נקודות',
    nextMission: 'המשימה הבאה',
    seePodium: 'לפודיום',
    approveAll: 'אשר את כל המשימות ועבור ישירות לפודיום',
    voteProgress: (i, n) => `${i} / ${n}`,
    podium: 'הפודיום',
    podiumHint: 'קלה +1 · בינונית +2 · קשה +3 · דחייה 0 · דילוג −1 · עליתם על מישהו +1 · עלו עליכם −1 · האשמה שגויה −1. אותו ניקוד בקבוצה ובזוג.',
    fullRanking: 'הדירוג המלא',
    colApproved: 'אושרו',
    colSkips: 'דילוגים',
    colMisses: 'האשמות',
    colScore: 'ניקוד',
    playAgain: 'משחק חדש',
    back: 'חזרה',
    place: (n) => (n === 1 ? 'מקום ראשון' : n === 2 ? 'מקום שני' : 'מקום שלישי'),
    langLabel: 'שפה',
    qrLabel: 'קוד QR לכניסה לחדר',
    qrEnlarge: 'לחצו להגדלה',
    qrClose: 'סגירה',
    removeAds: 'ללא פרסומות',
    planTitle: 'שחקו ללא פרסומות — תשלום חד־פעמי',
    planFree: 'חינם — כולל פרסומות',
    continueWithAds: 'המשך עם פרסומות',
    planPremium: 'פרימיום — ₪20 חד־פעמי',
    planPremiumBody: 'ללא פרסומות עבור המשתמש הפרטי שלך',
    planPremiumPerk: 'בלי פרסומות אצלך',
    buyPremium: 'הסרת פרסומות · ₪20',
    planVip: 'VIP — ₪50 חד־פעמי',
    planVipBody: 'ללא פרסומות עבורך, וכל חדר שתפתח יהיה ללא פרסומות לכל השחקנים',
    planVipPerk: 'בלי פרסומות לכל החדר',
    planVipClock: 'החדר שאתם פותחים נשאר בלי פרסומות',
    buyVip: 'VIP · ₪50',
    vipRoom: 'חדר VIP · ללא פרסומות לכל השחקנים',
    adBannerLabel: 'באנר · AdMob',
    adInterstitialLabel: 'מודעת ביניים · AdMob',
    adRewardedLabel: 'פרסומת מתגמלת · AdMob',
    adPreview: 'תצוגה מקדימה',
    adClose: 'סגור',
    adCountdown: (n) => `אפשר לסגור בעוד ${n}`,
    adRewardEarly: 'אפשר לסגור את הפרסומת.',
    planReset: 'דמו: מסלול',
    whatsAppCopy: 'העתק לינק לוואטסאפ',
    whatsAppCopied: 'הועתק לוואטסאפ! ✓',
    whatsAppShare: 'וואטסאפ',
    shareInstagram: 'שתף לאינסטגרם',
    storyShare: 'שיתוף',
    storyDownload: 'הורדת PNG',
  },
  en: {
    tagline: 'The party game that builds secret missions around your event and your friends',
    gameGuide: 'How to Play',
    introTitle: 'How to Play',
    guideGoalTitle: '🎯 The goal',
    guideGoal: [
      'Every player gets secret missions (for example: "Say the word \'banana\' in a conversation"). Do them without anyone noticing, and at the same time try to catch the others in the middle of a mission.',
      'Whoever scores the most points wins.',
    ],
    guideNeedTitle: '🧩 What you need',
    guideNeeds: [
      'A phone for every player (a browser is fine too :))',
      '2 players (Couples) or 3 or more (Group)',
    ],
    guidePrepTitle: '🚀 Setup',
    guideSteps: [
      'One player opens a room and picks a mode: Couples or Group.',
      'Everyone else joins from their phone.',
      'Tap "Start Game". Each player gets a secret mission that appears only on their own screen.',
    ],
    guidePlayTitle: '🎲 How to play',
    guidePlayLead: 'At any moment in the game you can do one of three things:',
    guidePlayHead: ['I want to…', 'You tap', 'What happens'],
    guidePlayRows: [
      {
        want: 'Report that I finished a mission',
        press: '"Mission done"',
        happens: 'You get points and a new mission. In Couples, the other player sees it and can tap "Caught you!".',
      },
      {
        want: 'Switch missions',
        press: '"Skip Mission"',
        happens: 'You get a new mission, but it costs a point.',
      },
      {
        want: 'Accuse someone',
        press: '"I know who it is!" (Group) or "Caught you!" (Couples)',
        happens: 'If you were right, you gain a point and the person who was caught loses a point. If you were wrong, you lose a point.',
      },
    ],
    guideScoreTitle: '🏆 Scoring (identical in both modes)',
    guideScoreHead: ['What happened', 'Points'],
    guideScoreRows: [
      { event: 'Completed an easy / medium / hard mission', points: '+1 / +2 / +3', tone: 'plus' },
      { event: 'You caught someone else', points: '+1', tone: 'plus' },
      { event: 'You skipped a mission', points: '−1', tone: 'minus' },
      { event: 'Someone caught you', points: '−1', tone: 'minus' },
      { event: 'You made an accusation and were wrong', points: '−1', tone: 'minus' },
    ],
    guideEndTitle: '🏁 The end',
    guideEnd: 'The game ends when the set time is up. In Couples, it also ends when you both tap "We\'re done". Then the podium opens with everyone\'s score.',
    introHide: "Got it, don't show again",
    introContinue: "Got it, let's play",
    guideClose: 'Back',
    createRoom: 'Create New Room',
    joinRoom: 'Join Existing Room',
    joinTitle: 'Join a room',
    joinHint: 'Enter the numeric code, or scan the room QR code.',
    codeLabel: 'Room code',
    codeError: 'The code should be 4 to 8 digits.',
    enterRoom: 'Enter room',
    scan: 'Scan QR',
    scanning: 'Point the camera at the code',
    scanFailed: 'The camera did not open. You can still type the room code.',
    conceptTitle: 'Event concept',
    conceptBody: 'Include where you are (home, park, picnic, beach or pool, restaurant, office, road trip, date night, party or birthday, sports hall, bachelorette or bachelor party, Hanukkah, Purim, team night, hike or camping…), what you are celebrating, and any gear you have so missions fit the exact setting!',
    conceptLimit: (max, left) => `Up to ${max} characters · ${left} left`,
    spiceLabel: 'Spice level',
    spiceFamily: 'Family / Work',
    spiceFamilyHint: 'Calm & clean',
    spiceFriends: 'Friends',
    spiceFriendsHint: 'Funny & playful',
    spiceBold: 'Bold',
    spiceBoldHint: 'Parties & pubs',
    spiceBadge: (name) => `Spice · ${name}`,
    confirm: 'Confirm',
    skip: 'Skip (no theme)',
    nameTitle: "What's your name?",
    nameLabel: 'Your name',
    nameEntry: 'Enter your name...',
    nameHint: 'No account. Just so the room knows who you are.',
    nameMissing: 'Enter a name to join the room.',
    soloBadge: 'Solo mission · blend in',
    soloYou: 'You',
    pickIcon: 'Choose an icon',
    iconTaken: 'Taken',
    continue: 'Continue',
    backLobbyTitle: 'Leave this round?',
    backLobbyBody: 'This returns to the lobby. Missions from this round are not saved.',
    backLobbyConfirm: 'Back to waiting room',
    backVoteTitle: 'Leave the vote?',
    backVoteBody: 'This returns to the summary. You can start the vote again.',
    backVoteConfirm: 'Back to summary',
    backHomeTitle: 'Back to home?',
    backHomeBody: 'The summary of this round will be cleared.',
    backHomeConfirm: 'Back to home',
    joining: (code) => `Joining room ${code}`,
    lobbyTitle: 'Waiting room',
    roomCode: 'Room code',
    roomCodeLive: 'Room',
    copyCode: 'Copy code',
    copied: 'Copied',
    shareJoin: 'Share join link',
    shareJoinCopied: 'Join link copied',
    scanToJoin: 'Scan to join this room',
    copyAction: 'Copy',
    shareAction: 'Share',
    copiedBang: 'Copied!',
    webLinkNote: 'Link to the web version of the game',
    webGameLink: 'Link to the web version of the game',
    podiumCopyLink: 'Copy link',
    homeShare: 'Share Qovert',
    playCta: 'Want to host your own game? Get the app on Google Play',
    inRoom: (count) => `In the room · ${count}`,
    readyCount: (ready, total) => `${ready} of ${total} ready`,
    playerColumn: 'Player',
    statusColumn: 'Status',
    statusReady: 'Ready ✓',
    statusWaiting: 'Waiting…',
    you: 'You',
    host: 'Host',
    ready: 'Ready to Start',
    readyDone: "You're ready",
    start: 'Start Game',
    startLocked: 'Unlocks when everyone has a ✓',
    waitingPlayers: 'Waiting for more players',
    startMinGroup: 'At least 3 players are needed to start a group game',
    startMinCouple: '2 players are needed to start a couple game',
    startNeedReady: 'Waiting for all players to mark themselves ready',
    hostWillStart: 'Once everyone is ready, the host starts the game.',
    demoReady: 'Demo: Mark all ready',
    yourMission: 'Your mission',
    target: (name) => `Target: ${name}`,
    fromConcept: 'From your concept',
    easy: 'Easy · 1 pt',
    medium: 'Medium · 2 pts',
    hard: 'Hard · 3 pts',
    doneCount: (done, skips) => `Done ${done} · Skips ${skips}`,
    complete: 'Mission done',
    skipMission: 'Skip mission',
    watchAdSkip: 'Watch a short ad to skip now',
    skipRule: 'Every skip costs a point.',
    impossible: "Can't do this mission",
    impossibleReported: "Reported: mission can't be done",
    impossibleYes: 'Confirm impossible',
    impossibleNo: 'Was doable',
    impossibleWaiting: 'The other players are voting on whether it really could not be done.',
    impossibleVoided: 'Voided — 0 points',
    impossiblePenalty: 'Skip — −1',
    finish: "I'm done",
    endGame: 'End game',
    caughtYou: 'Caught you!',
    leaveRoom: 'Leave room',
    endWaiting: "You tapped I'm done · waiting for the host to start voting",
    fastForward: 'Prototype: Fast-forward 15m',
    outOfMissions: 'No new missions left. Time to finish.',
    waitingMission: 'The next mission is on its way…',
    waitingSlow: 'Loading the next mission is taking longer than usual.',
    retryNextMission: 'Retry loading mission',
    resumeActiveGame: 'Return to active game',
    popup: 'A player completed a mission!',
    missionAlert: 'Someone completed a mission!',
    missionAlertTitle: '🔔 Mission completed! — Qovert',
    difficultySummary: (easy, medium, hard) => {
      const parts: string[] = [];
      if (easy) parts.push(`${easy} easy (+${easy})`);
      if (medium) parts.push(`${medium} medium (+${medium * 2})`);
      if (hard) parts.push(`${hard} hard (+${hard * 3})`);
      return parts.join(' · ');
    },
    ok: 'Got it',
    knowWho: 'I know who it is!',
    guessTitle: 'Who do you think it was?',
    guessWho: 'Who completed the mission?',
    guessWhat: 'What was their mission?',
    guessFree: 'In your own words. The exact wording is not required.',
    guessSubmit: 'Submit Guess',
    guessMissing: 'Enter a name and what you think the mission was.',
    guessSendFailed: 'Could not send your guess. Please try again.',
    guessesTitle: 'Guesses',
    guessLine: (who, what) => `Guess: ${who} — ${what}`,
    guessBy: (name) => `${name} guessed`,
    guessOf: (name) => `${name} guessed:`,
    accuserLine: (name) => `Guessed by: ${name}`,
    accusationLine: (suspect, mission) => `Suspects ${suspect}: "${mission}"`,
    guessMatch: 'This name matches the player who did it. Confirm with one tap.',
    modeOfflineOnly: "Couldn't reach the server. Try again.",
    privacy: 'Privacy policy',
    terms: 'Terms of Use',
    privacySettings: 'Privacy settings',
    privacySettingsWeb: 'This browser has no Google consent window. In the Android app you can update ad choices here.',
    safetyTitle: 'Play safely',
    safetyBody: "Play safely: choose what to do, respect a 'no', and don't put anyone at risk. Every mission — including Couples mode and Bold — is strictly voluntary. Respect your partner's and bystanders' boundaries and consent. Anyone can skip or stop at any time.",
    safetyAgreeLead: 'I have read and agree to the ',
    safetyAgreeMid: ' and the ',
    safetyContinue: "Let's play",
    modeGroup: 'Multiplayer (Group)',
    modeCouple: 'Couples (2 Players)',
    coupleNote: 'In Couples mode each player gets a personal mission. Finishing one does not alert the other.',
    coupleDone: 'Done',
    coupleCatch: 'Caught you!',
    coupleWaiting: 'Waiting for your partner...',
    coupleCaughtYes: 'Oh no — they caught me',
    coupleCaughtNo: 'Yes, I pulled it off!',
    coupleBannerCaught: 'Caught. A point for whoever called it, and a minus for the one who got caught.',
    coupleBannerEscaped: 'They pulled it off. A minus for whoever called it.',
    coupleFinish: "We're done",
    coupleFinishWaiting: "You tapped We're done · waiting for your partner",
    coupleFinishPartner: 'Your partner is ready to finish. You can tap too.',
    coupleFinishLockedNote: 'Game actions are locked while waiting for your partner.',
    coupleReturnToGame: 'Back to game',
    coupleScore: (name, score) => `${name} · ${score}`,
    coupleWinner: (name) => `Winner: ${name}`,
    coupleTie: 'Tie',
    liveConnecting: 'Connecting to the room…',
    liveMissing: 'That room was not found. Check the code.',
    liveFailed: "Couldn't reach the server. Try again.",
    reconnectTitle: 'Connection to the room dropped',
    reconnectBody: 'You can rejoin the same game.',
    rejoin: 'Rejoin the room',
    caught: 'Caught (−1)',
    notCaught: 'Not caught',
    colCaught: 'Caught',
    prototypeCatch: 'Prototype only (not in real game) — test "I know who it is!"',
    prototypeLobby: 'After the game starts, this box shows one simulated player’s secret mission and a button that completes it right away.',
    demoCatch: 'Demo: Trigger another player completing their mission',
    closeTitle: 'Close the room?',
    closeBody: 'Everyone will go to the final vote and the podium.',
    closeConfirm: 'Close room',
    leaveTitle: 'Leave the game?',
    leaveBody: 'The room stays open for everyone else.',
    leaveConfirm: 'Leave',
    readyTitle: 'Mark yourself as done?',
    readyBody: 'The room stays open. When the host ends the round, everyone moves to voting together.',
    readyConfirm: "I'm done",
    voteWaiting: 'Waiting until all eligible players have voted on this item.',
  ownMissionWaiting: (voted, total) => `This is your mission — waiting for the other players' votes (${voted}/${total}).`,
  ownCatchWaiting: (voted, total) => `This is your mission — the other players are voting on this catch (${voted}/${total}).`,
  catchVoteProgress: (voted, total) => `Catch vote: ${voted}/${total} voted`,
  catchVotePendingHint: 'Finish the catch vote before voting to approve or reject.',
  voteProgressCount: (voted, total) => `${voted}/${total} voted`,
    voteSyncing: 'Loading the full mission list...',
    voteAdvance: 'Next',
    cancel: 'Cancel',
    leftTitle: 'You left the game',
    leftBody: 'The room stays open. You can head home.',
    home: 'Back to home',
    summaryTitle: "That's a wrap",
    summaryBody: 'Review every mission played in the room, then vote on whether it really happened.',
    youCompleted: (n) => `You completed ${n} ${n === 1 ? 'mission' : 'missions'}`,
    allMissions: 'Every mission this game',
    statusCompleted: 'Completed',
    statusSkipped: 'Skip · −1',
    statusFreeSkip: 'Skip · −1',
    statusGuessed: 'Completed · Guess submitted',
    statusCaught: 'Caught · −1',
    statusImpossible: "Reported: can't be done",
    statusVoided: 'Voided · 0',
    noMissions: 'No missions have been closed yet.',
    startVoting: 'Start Voting',
    toPodium: 'See the podium',
    voteTitle: 'Did this really happen?',
    voteHint: 'Talk it over in the room, then everyone votes.',
    whoseMission: (name) => `${name}'s mission`,
    approve: 'Approve',
    reject: 'Reject',
    yesNo: (yes, no) => `${yes} yes · ${no} no`,
    catchVoteLine: (cast, total) => `${cast}/${total} voted: Caught`,
    approved: 'Approved — the points count',
    rejected: 'Rejected — 0 points',
    nextMission: 'Next mission',
    seePodium: 'See the podium',
    approveAll: 'Approve all missions and go straight to the podium',
    voteProgress: (i, n) => `${i} / ${n}`,
    podium: 'The podium',
    podiumHint: 'Easy +1 · Medium +2 · Hard +3 · Rejected 0 · Skip −1 · Catch +1 · Caught −1 · Wrong call −1. Same in Group and Couples.',
    fullRanking: 'Full ranking',
    colApproved: 'Approved',
    colSkips: 'Skips',
    colMisses: 'Wrong',
    colScore: 'Score',
    playAgain: 'Play again',
    back: 'Back',
    place: (n) => (n === 1 ? '1st place' : n === 2 ? '2nd place' : '3rd place'),
    langLabel: 'Language',
    qrLabel: 'QR code to join the room',
    qrEnlarge: 'Tap to enlarge',
    qrClose: 'Close',
    removeAds: 'Remove Ads',
    planTitle: 'Play Ad-Free — one-time payment',
    planFree: 'Free — includes ads',
    continueWithAds: 'Continue with ads',
    planPremium: 'Premium — ₪20 one-time',
    planPremiumBody: 'Ad-free for your personal account',
    planPremiumPerk: 'No ads on your phone',
    buyPremium: 'Remove ads · ₪20',
    planVip: 'VIP — ₪50 one-time',
    planVipBody: 'Ad-free for you, and every room you host is ad-free for all players',
    planVipPerk: 'No ads for the whole room',
    planVipClock: 'Rooms you host stay ad-free',
    buyVip: 'VIP · ₪50',
    vipRoom: 'VIP Room · Ad-free for all players',
    adBannerLabel: 'Banner · AdMob',
    adInterstitialLabel: 'Interstitial · AdMob',
    adRewardedLabel: 'Rewarded ad · AdMob',
    adPreview: 'Preview',
    adClose: 'Close',
    adCountdown: (n) => `You can close in ${n}`,
    adRewardEarly: 'You can close the ad.',
    planReset: 'Demo: plan',
    whatsAppCopy: 'Copy WhatsApp Invite',
    whatsAppCopied: 'Copied for WhatsApp! ✓',
    whatsAppShare: 'WhatsApp',
    shareInstagram: 'Share to Instagram',
    storyShare: 'Share',
    storyDownload: 'Download PNG',
  },
};
