import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { adService, hasAdSupport, isNativeApp, openPrivacyOptions, showBanner, warmAds } from './admob';
import { announceMission, consumeNativeNotifiedIds, prepareMissionAlerts, watchAlertTitle } from './alerts';
import { storedRoomId } from './presence';
import { QrScanner } from './scanner';
import { AVATARS } from './avatars';
import { CONCEPT_MAX } from './concept';
import { introDismissed, setIntroDismissed, showsGameGuide } from './guide';
import { PROTOTYPE_MODE } from './config';
import { copy, type Copy } from './i18n';
import { collectCompletionBuzzIds } from './haptics';
import {
  approvedDifficulties,
  canStart,
  minPlayersForMode,
  missionAward,
  displayName,
  formatClock,
  isCaught,
  isRoomCode,
  missionText,
  namesMatch,
  summaryMark,
  playedMissions,
  reviewMissions,
  skipWaitMs,
  simVote,
  standings,
  tally,
} from './logic';
import { PlanOffer, SpicePicker, StoryModal, WhatsAppInvite } from './panels';
import { CONCEPT_PROMPTS, pickPromptIndexes } from './prompts';
import { PUBLIC_SITE } from './invite';
import { isSelfMission } from './themes';
import { APP_BUILD, APP_VERSION, paidPlansEnabled } from './release';
import logoUrl from './assets/qovert-logo.webp';
import { everyoneVoted, votersForItem, votingItems } from './voting';
import { PLAY_STORE_URL, copyText, shareOrCopy, viralShareText } from './invite';
import { dismissOffer, offerDismissed } from './plan';
import { publicJoinLink, readStorage, writeStorage } from './safe';
import { detectiveLine, detectivesOfTheNight, storyCard } from './story';
import type { Action, State } from './state';
import type { Difficulty, Lang, Player } from './types';

function Face({ player, size = 'sm' }: { player?: Player; size?: 'sm' | 'lg' }) {
  return (
    <span className={`face face-${size}`} data-testid={player ? `avatar-${player.id}` : undefined} aria-hidden="true">
      {player?.avatar || '🌟'}
    </span>
  );
}

function Named({ player, lang, size = 'sm' }: { player?: Player; lang: Lang; size?: 'sm' | 'lg' }) {
  if (!player) return null;
  return (
    <span className="named">
      <Face player={player} size={size} />
      <span dir="auto">{displayName(player, lang)}</span>
    </span>
  );
}

const TERMS_KEY = 'qovert-terms';

function shieldBackdrop(event: MouseEvent<HTMLElement>) {
  // Canceling mousedown on an ancestor stops the browser from focusing the field under the pointer.
  if (event.target === event.currentTarget) event.preventDefault();
}

const LIVE_CODE_SCREENS = new Set(['lobby', 'game', 'interstitial', 'summary', 'vote', 'podium', 'left']);

async function copyLiveCode(value: string, markCopied: (copied: boolean) => void) {
  let ok = false;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
    await navigator.clipboard.writeText(value);
    ok = true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      document.body.appendChild(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    } catch {
      ok = false;
    }
  }
  if (!ok) return;
  markCopied(true);
  window.setTimeout(() => markCopied(false), 1600);
}

interface ViewProps {
  state: State;
  now: number;
  scanning: boolean;
  dispatch: (action: Action) => void;
  onScan: () => void;
  onScanClose?: () => void;
  onComplete: () => void;
}

export function Screens(props: ViewProps) {
  const { state, dispatch } = props;
  const t = copy[state.lang];
  const [guessOpen, setGuessOpen] = useState(false);
  const paidPlans = paidPlansEnabled();
  const [offerOpen, setOfferOpen] = useState(() => paidPlans && state.tier === 'free' && !offerDismissed());
  const [guide, setGuide] = useState<'intro' | 'revisit' | null>(() => (introDismissed() ? null : 'intro'));
  const [pendingPlay, setPendingPlay] = useState<null | (() => void)>(null);
  function requireTerms(run: () => void) {
    if (readStorage(TERMS_KEY) === '1') run();
    else setPendingPlay(() => run);
  }
  const dialog = state.confirm ? confirmCopy(t, state.confirm) : null;
  const [rewardOpen, setRewardOpen] = useState(false);
  const adTier = state.playMode === 'online' ? (state.roomAdFree ? 'vip' : 'free') : state.tier;
  const bannerWanted = showBanner({
    screen: state.screen,
    alertOpen: false,
    guessOpen,
    rewardOpen,
    tier: adTier,
    roomAdFree: state.roomAdFree,
  });
  const [accuseOpen, setAccuseOpen] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const buzzed = useRef(new Set<string>());
  const seededRoom = useRef<string | null>(null);
  const native = isNativeApp();
  const adsSupported = hasAdSupport();

  useEffect(() => {
    if (state.alerts.length === 0) setGuessOpen(false);
  }, [state.alerts.length]);

  useEffect(() => {
    if (!paidPlans || state.tier !== 'free') setOfferOpen(false);
    else if (!offerDismissed()) setOfferOpen(true);
  }, [state.tier, paidPlans]);

  useEffect(() => {
    if (!native || state.screen === 'home') return;
    void warmAds();
  }, [native, state.screen]);

  useEffect(() => {
    const roomKey = state.liveRoomId || state.roomCode || 'local';
    const fresh = collectCompletionBuzzIds({
      screen: state.screen,
      roomKey,
      records: state.records,
      alerts: state.alerts,
      buzzed: buzzed.current,
      seededRoom,
    });
    if (!fresh.length) return;
    const nativeNotified = new Set(consumeNativeNotifiedIds());
    const alreadyNotified = fresh.every((id) => nativeNotified.has(id));
    void announceMission(state.lang, 'complete', { skipSystemNotification: alreadyNotified, skipBuzz: alreadyNotified });
  }, [state.alerts, state.lang, state.screen, state.records, state.liveRoomId, state.roomCode]);

  useEffect(() => {
    const challenge = state.coupleChallenge;
    if (!challenge || challenge.status !== 'pending') return;
    const you = state.players.find((player) => player.isYou);
    if (!you || challenge.targetId !== you.id) return;
    const key = `catch-${challenge.id}`;
    if (buzzed.current.has(key)) return;
    buzzed.current.add(key);
    void announceMission(state.lang, 'catch');
  }, [state.coupleChallenge, state.players, state.lang]);

  useEffect(() => watchAlertTitle(), []);

  useEffect(() => {
    if (!bannerWanted || !adsSupported) {
      void adService.hideBanner();
      return;
    }
    void adService.showBanner();
  }, [bannerWanted, adsSupported]);

  // Preload podium interstitial ahead of time in both couple and group modes.
  useEffect(() => {
    if (!adsSupported || adTier !== 'free' || state.roomAdFree) return;
    if (state.screen !== 'game' && state.screen !== 'summary' && state.screen !== 'vote') return;
    void adService.preloadInterstitial();
  }, [adsSupported, adTier, state.roomAdFree, state.screen]);

  // Local-only, non-blocking, strictly one-shot per-room interstitial on podium transition (identical in couple & group).
  useEffect(() => {
    if (state.screen !== 'podium') return;
    if (!adsSupported || adTier !== 'free' || state.roomAdFree) return;
    const roomKey = state.liveRoomId || state.roomCode || `local-${state.gameMode}`;
    void adService.showPodiumInterstitial(roomKey);
  }, [state.screen, adsSupported, adTier, state.roomAdFree, state.liveRoomId, state.roomCode, state.gameMode]);

  useEffect(() => {
    if (state.screen !== 'interstitial') return;
    dispatch({ type: 'dismiss-interstitial' });
  }, [state.screen, dispatch]);

  function finishGuide(hideNextTime: boolean) {
    setIntroDismissed(hideNextTime);
    setGuide(null);
  }

  return (
    <>
      <header className="topbar">
        {state.screen === 'home' || guide === 'intro' ? (
          <div className="brand" data-testid="brand-mark" aria-hidden="true">
            <img className="brand-logo" src={logoUrl} alt="" width={1024} height={1024} />
          </div>
        ) : (
          <Back label={t.back} onClick={() => dispatch({ type: 'back' })} />
        )}
        {state.playMode === 'online' && state.roomCode && LIVE_CODE_SCREENS.has(state.screen) && (
          <button
            type="button"
            className="room-code-badge"
            data-testid="live-room-code"
            data-copied={codeCopied ? 'true' : 'false'}
            aria-label={`${codeCopied ? t.copied : t.roomCodeLive}: ${state.roomCode}`}
            onClick={() => void copyLiveCode(state.roomCode, setCodeCopied)}
          >
            <span>{codeCopied ? t.copied : t.roomCodeLive}</span>
            <strong dir="ltr">{state.roomCode}</strong>
          </button>
        )}
        <div className="top-actions">
          {paidPlans && guide !== 'intro' && state.tier === 'free' && (
            <button type="button" className="ads-pill" data-testid="remove-ads" onClick={() => setOfferOpen(true)}>
              {t.removeAds}
            </button>
          )}
          {paidPlans && guide !== 'intro' && PROTOTYPE_MODE && (
            <button type="button" className="plan-reset" data-testid="plan-reset" onClick={() => dispatch({ type: 'reset-plan' })}>
              {t.planReset}
            </button>
          )}
          {native && state.screen === 'home' && guide === null && <HomeShare t={t} lang={state.lang} />}
          <LangToggle lang={state.lang} label={t.langLabel} dispatch={dispatch} />
        </div>
      </header>
      {guide === 'intro' ? (
        <GuideBody t={t} mode="intro" onDone={finishGuide} />
      ) : (
        <>
      {showsGameGuide(state.screen) && (
        <button type="button" className="guide-launch" data-testid="game-guide" onClick={() => setGuide('revisit')}>
          {t.gameGuide}
        </button>
      )}
      <main className="main" data-screen={state.screen} key={state.screen}>
        {state.screen === 'home' && <Home t={t} dispatch={dispatch} requireTerms={requireTerms} native={native} />}
        {state.screen === 'join' && <Join t={t} state={state} dispatch={dispatch} onScan={props.onScan} requireTerms={requireTerms} />}
        {state.screen === 'concept' && <Concept t={t} state={state} dispatch={dispatch} />}
        {state.screen === 'name' && <Name t={t} state={state} dispatch={dispatch} />}
        {state.screen === 'lobby' && <Lobby t={t} state={state} dispatch={dispatch} />}
        {state.screen === 'game' && (
          <Game
            t={t}
            state={state}
            now={props.now}
            dispatch={dispatch}
            onComplete={props.onComplete}
            onAccuse={() => setAccuseOpen(true)}
            onRewardOpenChange={setRewardOpen}
          />
        )}
        {state.screen === 'left' && <Left t={t} dispatch={dispatch} />}
        {state.screen === 'summary' && <Summary t={t} state={state} dispatch={dispatch} />}
        {state.screen === 'vote' && <Vote t={t} state={state} dispatch={dispatch} />}
        {state.screen === 'podium' && <Podium t={t} state={state} dispatch={dispatch} />}
      </main>
      {paidPlans && offerOpen && state.tier === 'free' && state.screen !== 'interstitial' && (
        <PlanOffer
          t={t}
          onFree={() => {
            dismissOffer();
            setOfferOpen(false);
          }}
          onBuy={(tier) => dispatch({ type: 'purchase', tier })}
        />
      )}
      {state.screen === 'game' && state.alerts.length > 0 && <CompletionNotice t={t} state={state} dispatch={dispatch} onGuess={setGuessOpen} />}
      {state.liveLost && (
        <div className="overlay overlay-center" data-testid="rejoin-overlay">
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="rejoin-title">
            <h2 id="rejoin-title">{t.reconnectTitle}</h2>
            <p>{t.reconnectBody}</p>
            <button type="button" className="btn btn-primary" data-testid="rejoin-btn" onClick={() => dispatch({ type: 'ask-rejoin' })}>
              {t.rejoin}
            </button>
          </div>
        </div>
      )}
      {state.screen === 'game' && accuseOpen && state.alerts.length === 0 && (
        <AccusationDialog t={t} state={state} dispatch={dispatch} onClose={() => setAccuseOpen(false)} />
      )}
      {state.alerts.length === 0 && dialog && (
        <Dialog
          title={dialog.title}
          body={dialog.body}
          confirmLabel={dialog.confirm}
          cancelLabel={t.cancel}
          tone={dialog.tone}
          testId="confirm-finish"
          onConfirm={() => dispatch({ type: 'confirm-finish', now: Date.now() })}
          onCancel={() => dispatch({ type: 'cancel-confirm' })}
        />
      )}
      {props.scanning && (
        <QrScanner
          label={t.scanning}
          failed={t.scanFailed}
          cancel={t.cancel}
          onClose={() => props.onScanClose?.()}
          onCode={(code) => {
            props.onScanClose?.();
            dispatch({ type: 'scan-join', code });
          }}
        />
      )}
      {guide === 'revisit' && <GuideBody t={t} mode="revisit" onDone={finishGuide} />}
      {pendingPlay && (
        <SafetyTerms
          t={t}
          onClose={() => setPendingPlay(null)}
          onAccept={() => {
            writeStorage(TERMS_KEY, '1');
            const run = pendingPlay;
            setPendingPlay(null);
            run();
          }}
        />
      )}
        </>
      )}
    </>
  );
}

function GuideBody({ t, mode, onDone }: { t: Copy; mode: 'intro' | 'revisit'; onDone: (hideNextTime: boolean) => void }) {
  const [hide, setHide] = useState(() => mode === 'revisit' && introDismissed());
  const content = (
    <>
      <h2 id="guide-title">{t.introTitle}</h2>
      <section className="guide-block" data-testid="guide-goal">
        <h3>{t.guideGoalTitle}</h3>
        {t.guideGoal.map((paragraph) => (
          <p key={paragraph} className="guide-copy">{paragraph}</p>
        ))}
      </section>
      <section className="guide-block" data-testid="guide-need">
        <h3>{t.guideNeedTitle}</h3>
        <ul className="guide-needs">
          {t.guideNeeds.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
      <section className="guide-block" data-testid="guide-prep">
        <h3>{t.guidePrepTitle}</h3>
        <ol className="guide-steps">
          {t.guideSteps.map((step, index) => (
            <li key={step}>
              <span className="guide-num" aria-hidden="true">{index + 1}</span>
              <p>{step}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="guide-block" data-testid="guide-play">
        <h3>{t.guidePlayTitle}</h3>
        <p className="guide-copy">{t.guidePlayLead}</p>
        <table className="guide-play-table" data-testid="guide-play-table">
          <thead>
            <tr>
              {t.guidePlayHead.map((head) => (
                <th key={head} scope="col">{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.guidePlayRows.map((row) => (
              <tr key={row.want}>
                <td data-col={t.guidePlayHead[0]}>{row.want}</td>
                <td data-col={t.guidePlayHead[1]}>{row.press}</td>
                <td data-col={t.guidePlayHead[2]}>{row.happens}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="guide-block" data-testid="guide-score">
        <h3>{t.guideScoreTitle}</h3>
        <table className="guide-score-table" data-testid="guide-score-table">
          <thead>
            <tr>
              <th scope="col">{t.guideScoreHead[0]}</th>
              <th scope="col">{t.guideScoreHead[1]}</th>
            </tr>
          </thead>
          <tbody>
            {t.guideScoreRows.map((row) => (
              <tr key={row.event}>
                <th scope="row">{row.event}</th>
                <td>
                  <b className={`guide-points ${row.tone}`} dir="ltr">{row.points}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="guide-block" data-testid="guide-end">
        <h3>{t.guideEndTitle}</h3>
        <p className="guide-copy">{t.guideEnd}</p>
      </section>
      <label className="guide-check">
        <input type="checkbox" data-testid="intro-hide" checked={hide} onChange={(event) => setHide(event.target.checked)} />
        {t.introHide}
      </label>
      <button
        type="button"
        className="btn btn-primary"
        data-testid={mode === 'intro' ? 'intro-continue' : 'guide-close'}
        onClick={() => onDone(hide)}
      >
        {mode === 'intro' ? t.introContinue : t.guideClose}
      </button>
    </>
  );
  if (mode === 'intro') {
    return (
      <main className="main">
        <section className="screen intro" data-testid="intro">
          {content}
        </section>
      </main>
    );
  }
  return (
    <div className="overlay overlay-center" data-testid="guide" role="presentation" onMouseDown={shieldBackdrop}>
      <div className="sheet guide-sheet" role="dialog" aria-modal="true" aria-labelledby="guide-title" onMouseDown={(event) => event.stopPropagation()}>
        {content}
      </div>
    </div>
  );
}

function LangToggle({ lang, label, dispatch }: { lang: Lang; label: string; dispatch: (action: Action) => void }) {
  return (
    <div className="langs" role="group" aria-label={label}>
      <button type="button" data-testid="lang-he" aria-pressed={lang === 'he'} onClick={() => dispatch({ type: 'lang', lang: 'he' })}>
        עברית
      </button>
      <button type="button" data-testid="lang-en" aria-pressed={lang === 'en'} onClick={() => dispatch({ type: 'lang', lang: 'en' })}>
        English
      </button>
    </div>
  );
}

function confirmCopy(t: Copy, kind: NonNullable<State['confirm']>): { title: string; body: string; confirm: string; tone: 'danger' | 'plain' } {
  if (kind === 'close') return { title: t.closeTitle, body: t.closeBody, confirm: t.closeConfirm, tone: 'danger' };
  if (kind === 'leave') return { title: t.leaveTitle, body: t.leaveBody, confirm: t.leaveConfirm, tone: 'plain' };
  if (kind === 'ready') return { title: t.readyTitle, body: t.readyBody, confirm: t.readyConfirm, tone: 'plain' };
  if (kind === 'back-lobby') return { title: t.backLobbyTitle, body: t.backLobbyBody, confirm: t.backLobbyConfirm, tone: 'plain' };
  if (kind === 'back-summary') return { title: t.backVoteTitle, body: t.backVoteBody, confirm: t.backVoteConfirm, tone: 'plain' };
  return { title: t.backHomeTitle, body: t.backHomeBody, confirm: t.backHomeConfirm, tone: 'plain' };
}

function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="back" data-testid="back-btn" onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </button>
  );
}

function SafetyTerms({ t, onAccept, onClose }: { t: Copy; onAccept: () => void; onClose: () => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <div className="overlay overlay-center" onMouseDown={shieldBackdrop}>
      <form
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="safety-title"
        data-testid="safety-terms"
        onSubmit={(event) => {
          event.preventDefault();
          if (checked) onAccept();
        }}
      >
        <h2 id="safety-title">{t.safetyTitle}</h2>
        <p className="lede" data-testid="safety-body">{t.safetyBody}</p>
        <label className="safety-check">
          <input
            type="checkbox"
            data-testid="terms-check"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>
            {t.safetyAgreeLead}
            <a href="./terms.html" data-testid="safety-terms-link">{t.terms}</a>
            {t.safetyAgreeMid}
            <a href="./privacy-policy.html" data-testid="safety-privacy-link">{t.privacy}</a>
          </span>
        </label>
        <div className="stack">
          <button type="submit" className="btn btn-primary" data-testid="safety-continue" disabled={!checked}>
            {t.safetyContinue}
          </button>
          <button type="button" className="btn btn-ghost" data-testid="safety-close" onClick={onClose}>
            {t.cancel}
          </button>
        </div>
      </form>
    </div>
  );
}

function Home({
  t,
  dispatch,
  requireTerms,
  native,
}: {
  t: Copy;
  dispatch: (action: Action) => void;
  requireTerms: (run: () => void) => void;
  native: boolean;
}) {
  const [privacyNote, setPrivacyNote] = useState(false);
  return (
    <section className="screen home">
      <div className="hero">
        <h1 className="hero-title" data-testid="brand">
          <img className="hero-logo" src={logoUrl} alt="Qovert" width={1024} height={1024} />
        </h1>
        <p className="slogan" data-testid="tagline">{sloganLines(t.tagline)}</p>
      </div>
      <div className="stack">
        {storedRoomId() && (
          <button type="button" className="btn btn-primary" data-testid="resume-active-game" onClick={() => dispatch({ type: 'resume-saved-room' })}>
            {t.resumeActiveGame}
          </button>
        )}
        <button type="button" className="btn btn-primary" data-testid="create-room" onClick={() => requireTerms(() => dispatch({ type: 'create' }))}>
          {t.createRoom}
        </button>
        <button type="button" className="btn btn-secondary" data-testid="join-room" onClick={() => dispatch({ type: 'open-join' })}>
          {t.joinRoom}
        </button>
        {native && (
          <div className="web-link" data-testid="home-web-link">
            <p className="caption">{t.webGameLink}</p>
            <p className="web-link-url" dir="ltr" data-testid="home-web-url">{PUBLIC_SITE}</p>
            <ShareButtons
              t={t}
              text={PUBLIC_SITE}
              url={PUBLIC_SITE}
              copyLabel={t.copyAction}
              shareLabel={t.shareAction}
              copyTestId="home-web-copy"
              shareTestId="home-web-share"
            />
          </div>
        )}
        <div className="legal-row">
          <a className="privacy-link" href="./privacy-policy.html" data-testid="privacy-link">{t.privacy}</a>
          <a className="privacy-link" href="./terms.html" data-testid="terms-link">{t.terms}</a>
          <button
            type="button"
            className="privacy-link"
            data-testid="privacy-settings"
            onClick={() => {
              void openPrivacyOptions().then((where) => {
                if (where === 'web') setPrivacyNote(true);
              });
            }}
          >
            {t.privacySettings}
          </button>
          <span className="privacy-link" data-testid="app-version" dir="ltr">v{APP_VERSION} ({APP_BUILD})</span>
        </div>
        {privacyNote && <p className="caption" data-testid="privacy-settings-note">{t.privacySettingsWeb}</p>}
      </div>
    </section>
  );
}

function Join({
  t,
  state,
  dispatch,
  onScan,
  requireTerms,
}: {
  t: Copy;
  state: State;
  dispatch: (action: Action) => void;
  onScan: () => void;
  requireTerms: (run: () => void) => void;
}) {
  return (
    <section className="screen">
      <h2>{t.joinTitle}</h2>
      <p className="lede">{t.joinHint}</p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          requireTerms(() => dispatch({ type: 'submit-join' }));
        }}
      >
        <label className="field">
          <span>{t.codeLabel}</span>
          <input
            data-testid="code-input"
            inputMode="numeric"
            dir="ltr"
            autoComplete="off"
            value={state.joinDraft}
            placeholder="482913"
            onChange={(event) => dispatch({ type: 'join-draft', value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              requireTerms(() => dispatch({ type: 'submit-join' }));
            }}
          />
        </label>
        {state.joinError && <p className="error">{t.codeError}</p>}
        <button type="button" className="btn btn-primary" data-testid="enter-room" onClick={() => requireTerms(() => dispatch({ type: 'submit-join' }))}>
          {t.enterRoom}
        </button>
        <button type="button" className="btn btn-secondary" data-testid="scan-btn" onClick={() => requireTerms(onScan)}>
          {t.scan}
        </button>
        <WhatsAppInvite code={state.joinDraft} lang={state.lang} t={t} disabled={!isRoomCode(state.joinDraft)} />
      </form>
    </section>
  );
}

function Concept({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const [picked] = useState(() => pickPromptIndexes(4));
  const placeholder = CONCEPT_PROMPTS[picked[0]][state.lang];
  const examples = picked.slice(1).map((index) => CONCEPT_PROMPTS[index][state.lang]);
  return (
    <section className="screen">
      <h2>{t.conceptTitle}</h2>
      <p className="lede" data-testid="concept-help">{t.conceptBody}</p>
      <div className="mode-picker" data-testid="mode-picker">
        <button type="button" className={`pill ${state.gameMode === 'group' ? 'on' : ''}`} data-testid="mode-group" aria-pressed={state.gameMode === 'group'} onClick={() => dispatch({ type: 'game-mode', mode: 'group' })}>
          {t.modeGroup}
        </button>
        <button type="button" className={`pill ${state.gameMode === 'couple' ? 'on' : ''}`} data-testid="mode-couple" aria-pressed={state.gameMode === 'couple'} onClick={() => dispatch({ type: 'game-mode', mode: 'couple' })}>
          {t.modeCouple}
        </button>
      </div>
      {state.gameMode === 'couple' && <p className="caption" data-testid="couple-note">{t.coupleNote}</p>}
      <SpicePicker t={t} spice={state.spice} onPick={(level) => dispatch({ type: 'spice', level })} />
      <label className="field">
        <span className="sr">{t.conceptTitle}</span>
        <textarea
          className="concept-box"
          data-testid="concept-input"
          dir="auto"
          maxLength={CONCEPT_MAX}
          rows={6}
          placeholder={placeholder}
          value={state.conceptText}
          onChange={(event) => dispatch({ type: 'concept-text', value: event.target.value })}
        />
        <span className="concept-count" data-testid="concept-count">
          {t.conceptLimit(CONCEPT_MAX, Math.max(0, CONCEPT_MAX - state.conceptText.length))}
        </span>
      </label>
      <div className="concept-actions">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="confirm-concept"
          disabled={state.conceptText.trim().length === 0}
          onClick={() => {
            if (state.conceptText.trim().length === 0) return;
            dispatch({ type: 'confirm-concept' });
          }}
        >
          {t.confirm}
        </button>
        <button type="button" className="btn btn-skip-concept" data-testid="skip-concept" onClick={() => dispatch({ type: 'skip-concept' })}>
          {t.skip}
        </button>
      </div>
      <div className="chips">
        {examples.map((example, index) => (
          <button
            key={picked[index + 1]}
            type="button"
            className="chip"
            data-testid={`chip-${index}`}
            onClick={() => dispatch({ type: 'concept-text', value: example })}
          >
            {example}
          </button>
        ))}
      </div>
    </section>
  );
}

function Name({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  const taken = new Set(state.takenAvatars);
  const empty = state.nameDraft.trim().length === 0;
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function submit() {
    if (!state.nameDraft.trim()) {
      setMissing(true);
      inputRef.current?.focus();
      return;
    }
    void prepareMissionAlerts();
    dispatch({ type: 'submit-name' });
  }

  return (
    <section className="screen">
      <h2>{t.nameTitle}</h2>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className={`field name-field${empty ? ' name-empty' : ''}`}>
          <span data-testid="name-label">{t.nameLabel}</span>
          <input
            ref={inputRef}
            data-testid="name-input"
            dir="auto"
            autoFocus
            autoComplete="nickname"
            maxLength={24}
            placeholder={t.nameEntry}
            aria-invalid={missing || undefined}
            value={state.nameDraft}
            onChange={(event) => {
              setMissing(false);
              dispatch({ type: 'name-draft', value: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              submit();
            }}
          />
        </label>
        <p className="lede">{t.nameHint}</p>
        {state.roomCode && <p className="code-note" dir="ltr">{t.joining(state.roomCode)}</p>}
        <div className="avatar-picker" data-testid="avatar-picker">
          <p>{t.pickIcon}</p>
          <div className="avatar-grid">
            {AVATARS.map((icon) => {
              const used = taken.has(icon);
              const selected = state.avatarChoice === icon;
              return (
                <button
                  key={icon}
                  type="button"
                  className={`avatar-btn${selected ? ' on' : ''}${used ? ' taken' : ''}`}
                  data-testid={`avatar-${icon}`}
                  aria-pressed={selected}
                  aria-disabled={used || undefined}
                  disabled={used}
                  onClick={() => dispatch({ type: 'avatar', icon })}
                >
                  <span aria-hidden="true">{icon}</span>
                  {used && <em>{t.iconTaken}</em>}
                </button>
              );
            })}
          </div>
        </div>
        {missing && <p className="error" data-testid="name-error">{t.nameMissing}</p>}
        {/* type="button": a sandboxed preview blocks form submit, so a submit button never runs. */}
        <button type="button" className="btn btn-primary" data-testid="name-continue" onClick={submit}>
          {t.continue}
        </button>
      </form>
    </section>
  );
}

function Lobby({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const [copied, setCopied] = useState(false);
  const joined = state.players.filter((player) => player.joined);
  const readyCount = joined.filter((player) => player.ready).length;
  const open = canStart(state.players, state.gameMode);
  const minPlayers = minPlayersForMode(state.gameMode);
  const you = state.players.find((player) => player.isYou);
  const link = publicJoinLink(state.roomCode);

  async function copyCode() {
    let copiedOk = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(state.roomCode);
      copiedOk = true;
    } catch {
      try {
        const area = document.createElement('textarea');
        area.value = state.roomCode;
        document.body.appendChild(area);
        area.select();
        copiedOk = document.execCommand('copy');
        area.remove();
      } catch {
        copiedOk = false;
      }
    }
    if (!copiedOk) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <section className="screen lobby">
      <h2>{t.lobbyTitle}</h2>
      <p className="spice-badge" data-testid="spice-badge">{t.spiceBadge(state.spice === 'family' ? t.spiceFamily : state.spice === 'bold' ? t.spiceBold : t.spiceFriends)}</p>
      {state.tier === 'vip' && state.role === 'host' && <p className="vip-room" data-testid="vip-room">{t.vipRoom}</p>}
      <div className="join-hero join-hero-compact">
        <div className="code-card">
          <span>{t.roomCode}</span>
          <strong data-testid="room-code" dir="ltr">{state.roomCode}</strong>
          <div className="code-actions">
            <button type="button" className="btn btn-secondary slim" data-testid="copy-code" onClick={() => void copyCode()}>
              {copied ? t.copied : t.copyCode}
            </button>
            <WhatsAppInvite code={state.roomCode} lang={state.lang} t={t} />
          </div>
        </div>
        <Qr value={link} label={t.qrLabel} hint={t.qrEnlarge} code={state.roomCode} closeLabel={t.qrClose} />
      </div>
      {isNativeApp() && (
        <div className="web-link" data-testid="native-join-link">
          <p className="caption" data-testid="join-url-note">{t.webLinkNote}</p>
          <p className="web-link-url" dir="ltr" data-testid="join-url">{PUBLIC_SITE}</p>
          <ShareButtons
            t={t}
            text={PUBLIC_SITE}
            url={PUBLIC_SITE}
            copyLabel={t.copyAction}
            shareLabel={t.shareAction}
            copyTestId="copy-join-url"
            shareTestId="share-join-url"
          />
        </div>
      )}
      <p className="caption">{t.scanToJoin}</p>
      <div className="roster-head">
        <h3>{t.inRoom(joined.length)}</h3>
        <p data-testid="ready-count">{t.readyCount(readyCount, joined.length)}</p>
      </div>
      {state.playMode === 'online' && !state.liveRoomId && !state.liveError && <p className="caption" data-testid="live-connecting">{t.liveConnecting}</p>}
      {state.liveError && (
        <p className="error" data-testid="live-error">
          {state.liveError === 'missing' ? t.liveMissing : state.liveError === 'offline' ? t.modeOfflineOnly : t.liveFailed}
        </p>
      )}
      <table className="roster" data-testid="player-list">
        <thead>
          <tr>
            <th scope="col">{t.playerColumn}</th>
            <th scope="col">{t.statusColumn}</th>
          </tr>
        </thead>
        <tbody>
          {joined.map((player) => {
            const name = displayName(player, state.lang);
            return (
              <tr key={player.id} data-ready={player.ready ? 'true' : 'false'} data-testid={`player-${player.id}`}>
                <td>
                  <div className="roster-name">
                    <Face player={player} />
                    <strong dir="auto">{name}</strong>
                    {(player.isYou || player.isHost) && (
                      <span className="badges">
                        {player.isYou && <em>{t.you}</em>}
                        {player.isHost && <em className="host">{t.host}</em>}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <span className={player.ready ? 'status is-ready' : 'status is-waiting'} data-testid={`status-${player.id}`}>
                    {player.ready ? t.statusReady : t.statusWaiting}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="dock">
        {state.role === 'host' ? (
          <>
            <button type="button" className="btn btn-primary" data-testid="start-btn" disabled={!open || (state.playMode === 'online' && !state.liveRoomId)} onClick={() => dispatch({ type: 'start', now: Date.now() })}>
              {t.start}
            </button>
            {!open && (
              <p className="caption" data-testid="start-blocked-msg">
                {joined.length < minPlayers
                  ? (state.gameMode === 'couple' ? t.startMinCouple : t.startMinGroup)
                  : t.startNeedReady}
              </p>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="ready-btn"
              disabled={you?.ready}
              onClick={() => dispatch({ type: 'ready' })}
            >
              {you?.ready ? t.readyDone : t.ready}
              {you?.ready ? ' ✓' : ''}
            </button>
            <p className="caption">{t.hostWillStart}</p>
          </>
        )}
      </div>
    </section>
  );
}

function Game({
  t,
  state,
  now,
  dispatch,
  onComplete,
  onAccuse: _onAccuse,
  onRewardOpenChange,
}: {
  t: Copy;
  state: State;
  now: number;
  dispatch: (action: Action) => void;
  onComplete: () => void;
  onAccuse: () => void;
  onRewardOpenChange: (open: boolean) => void;
}) {
  const [rewardBusy, setRewardBusy] = useState(false);
  const adTier = state.playMode === 'online' ? (state.roomAdFree ? 'vip' : 'free') : state.tier;
  const yours = state.records.filter((record) => record.playerId === 'you');
  const active = yours.find((record) => record.status === 'active');
  const shown = active;
  const done = yours.filter((record) => record.status === 'completed').length;
  const skips = yours.filter((record) => record.status === 'skipped').length;
  const self = shown ? isSelfMission(shown) : false;
  const target = !self && shown?.targetId ? state.players.find((player) => player.id === shown.targetId) : undefined;
  const targetName = target ? displayName(target, state.lang) : '';
  const liveLock = state.playMode === 'online' && !state.livePublished;
  const couple = state.gameMode === 'couple';
  const you = state.players.find((player) => player.isYou);
  const partner = state.players.find((player) => player.joined && !player.left && !player.isYou);
  const paused = Boolean(state.coupleChallenge);
  const finishLocked = couple && Boolean(you?.finishReady);
  const dialog = state.confirm !== null;
  const busy = (state.playMode !== 'online' && state.alerts.length > 0) || dialog || liveLock || paused || finishLocked || Boolean(state.pendingMissionAction);
  const [waitingSlow, setWaitingSlow] = useState(false);
  useEffect(() => {
    if (shown) {
      setWaitingSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setWaitingSlow(true), 5000);
    return () => window.clearTimeout(timer);
  }, [shown, state.retryMissionAsk]);
  const liveScores = standings(state.players, state.records, state.guesses);
  const skipWait = shown
    ? skipWaitMs(skips, shown.receivedAt, now, state.skipBypass, state.skipUnlockedId === shown.id)
    : 0;
  const skipLocked = Boolean(active) && skipWait > 0;

  return (
    <section className="screen">
      <div className="list-head">
        <h2>{t.yourMission}</h2>
        <span>{t.doneCount(done, skips)}</span>
      </div>
      {shown ? (
        <article className="dossier" data-concept={shown.concept ? 'true' : 'false'} data-family={shown.family} data-template={shown.templateId} data-testid="mission-card">
          <span className="stamp">{state.lang === 'he' ? 'סודי' : 'SECRET'}</span>
          <span className={`badge ${shown.difficulty}`} data-testid="mission-difficulty">
            {difficultyLabel(t, shown.difficulty)}
          </span>
          {shown.concept && Boolean(state.conceptText?.trim()) && <span className="concept-flag">{t.fromConcept}</span>}
          <p className="mission" data-testid="mission-text">
            {missionText(shown, state.lang, self ? '' : targetName)}
          </p>
          {self ? (
            <p className="solo-badge" data-testid="solo-badge">{t.soloBadge}</p>
          ) : (
            <p className="target" data-testid="mission-target">{target && <Face player={target} />} {t.target(targetName)}</p>
          )}
        </article>
      ) : (
        <div className="stack" data-testid="waiting-mission-box">
          <p className="lede" data-testid="next-mission">{waitingSlow ? t.waitingSlow : t.waitingMission}</p>
          {waitingSlow && (
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="retry-mission-btn"
              onClick={() => {
                setWaitingSlow(false);
                dispatch({ type: 'retry-mission' });
              }}
            >
              {t.retryNextMission}
            </button>
          )}
        </div>
      )}
      {couple && state.couplePush === 'catch' && !state.coupleChallenge && (
        <div className="couple-panel" data-testid="couple-catch-sending">
          <p data-testid="couple-waiting">{t.coupleWaiting}</p>
        </div>
      )}
      {couple && state.coupleBanner && (
        <p className="couple-banner" data-testid="couple-banner">
          {state.coupleBanner.kind === 'caught' ? t.coupleBannerCaught : t.coupleBannerEscaped}
        </p>
      )}
      {couple && state.coupleChallenge && (
        <div className="couple-panel" data-testid="couple-challenge">
          <p className="mission" data-testid="revealed-mission">{missionText(state.coupleChallenge, state.lang, '')}</p>
          {you?.id === state.coupleChallenge.targetId ? (
            <div className="stack">
              <button type="button" className="btn btn-primary" data-testid="caught-yes" onClick={() => dispatch({ type: 'couple-verdict', caught: true, now: Date.now() })}>
                {t.coupleCaughtYes}
              </button>
              <button type="button" className="btn btn-secondary" data-testid="caught-no" onClick={() => dispatch({ type: 'couple-verdict', caught: false, now: Date.now() })}>
                {t.coupleCaughtNo}
              </button>
            </div>
          ) : (
            <p data-testid="couple-waiting">{t.coupleWaiting}</p>
          )}
        </div>
      )}
      {state.liveError === 'failed' && <p className="error" role="alert" data-testid="action-error">{t.liveFailed}</p>}
      {state.guessError && <p className="error" role="alert" data-testid="guess-send-error">{t.guessSendFailed}</p>}
      <div className="stack game-actions">
        <button type="button" className="btn btn-primary" data-testid="complete-btn" disabled={!active || busy} onClick={onComplete}>
          {couple ? t.coupleDone : t.complete}
        </button>
        <button
          type="button"
          className={`btn btn-secondary skip-btn ${skipLocked ? 'locked' : 'unlocked'}`}
          data-testid="skip-btn"
          disabled={!active || busy || skipLocked}
          onClick={() => dispatch({ type: 'skip', now: Date.now() })}
        >
          <span data-testid="skip-label">{skipLocked ? `${t.skipMission} (${formatClock(skipWait)})` : t.skipMission}</span>
        </button>
        {skipLocked && hasAdSupport() && adTier === 'free' && !state.roomAdFree && (
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="skip-ad"
            disabled={busy || rewardBusy}
            onClick={() => {
              if (rewardBusy) return;
              setRewardBusy(true);
              onRewardOpenChange(true);
              void adService
                .showRewarded()
                .then((result) => {
                  if (result === 'rewarded') {
                    dispatch({ type: 'reward-skip', completed: true, now: Date.now() });
                  }
                })
                .finally(() => {
                  setRewardBusy(false);
                  onRewardOpenChange(false);
                });
            }}
          >
            {t.watchAdSkip}
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="impossible-btn"
          disabled={!active || busy}
          onClick={() => dispatch({ type: 'impossible', now: Date.now() })}
        >
          {t.impossible}
        </button>
        {couple && (
          <>
            {finishLocked ? (
              <div className="couple-panel" data-testid="couple-finish-locked">
                <p data-testid="couple-finish-waiting">{t.coupleFinishWaiting}</p>
                <p className="caption">{t.coupleFinishLockedNote}</p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  data-testid="couple-unfinish"
                  disabled={dialog}
                  onClick={() => dispatch({ type: 'couple-unfinish', now: Date.now() })}
                >
                  {t.coupleReturnToGame}
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost" data-testid="couple-finish" disabled={dialog} onClick={() => dispatch({ type: 'couple-finish', now: Date.now() })}>
                {t.coupleFinish}
              </button>
            )}
            {partner?.finishReady && !you?.finishReady && <p data-testid="partner-finish">{t.coupleFinishPartner}</p>}
            <p className="couple-scores" data-testid="couple-scores">
              {state.players.filter((player) => player.joined && !player.left).map((player) => {
                const row = liveScores.find((item) => item.playerId === player.id);
                const scoreVal = state.playMode === 'online' ? (player.score ?? row?.score ?? 0) : (row?.score ?? 0);
                return t.coupleScore(displayName(player, state.lang), scoreVal);
              }).join(' · ')}
            </p>
          </>
        )}
        <p className="caption">{t.skipRule}</p>
        {!couple && you?.finishReady && <p className="caption" data-testid="end-waiting">{t.endWaiting}</p>}
        {!couple && (
        <button type="button" className="btn btn-ghost" data-testid="finish-btn" disabled={dialog || Boolean(you?.finishReady)} onClick={() => dispatch({ type: 'ask-finish' })}>
          {state.role === 'host' ? t.endGame : t.finish}
        </button>
        )}
        <button type="button" className="btn btn-ghost" data-testid="leave-room" disabled={dialog} onClick={() => dispatch({ type: 'ask-leave' })}>
          {t.leaveRoom}
        </button>
        {PROTOTYPE_MODE && state.playMode !== 'online' && !couple && (
          <button
            type="button"
            className={`pill ${state.skipBypass ? 'on' : ''}`}
            data-testid="fast-forward"
            data-prototype="true"
            aria-pressed={state.skipBypass}
            onClick={() => dispatch({ type: 'fast-forward' })}
          >
            {t.fastForward}
          </button>
        )}
      </div>
    </section>
  );
}

function Left({ t, dispatch }: { t: Copy; dispatch: (action: Action) => void }) {
  return (
    <section className="screen center-copy">
      <img className="hero-logo left-logo" src={logoUrl} alt="" width={1024} height={1024} />
      <h2>{t.leftTitle}</h2>
      <p className="lede">{t.leftBody}</p>
      <button type="button" className="btn btn-primary" data-testid="play-again" onClick={() => dispatch({ type: 'home' })}>
        {t.home}
      </button>
    </section>
  );
}

function Summary({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const summarySyncing = state.playMode === 'online' && state.gameMode !== 'couple' && state.role !== 'host' && !state.revealedSynced;
  const played = playedMissions(state.records);
  const yours = played.filter((record) => record.playerId === 'you' && record.status === 'completed').length;
  const hasVotes = (state.playMode === 'online' && state.gameMode !== 'couple' ? votingItems(state.records) : reviewMissions(state.records)).length > 0;
  return (
    <section className="screen">
      <h2>{t.summaryTitle}</h2>
      <p className="lede">{t.summaryBody}</p>
      <p className="score-line" data-testid="your-completed">{t.youCompleted(yours)}</p>
      <h3>{t.allMissions}</h3>
      {summarySyncing ? (
        <p className="caption" data-testid="summary-syncing">{t.voteSyncing}</p>
      ) : played.length === 0 ? (
        <p className="lede">{t.noMissions}</p>
      ) : (
        <ul className="mission-log" data-testid="mission-log">
          {played.map((record) => {
            const owner = state.players.find((player) => player.id === record.playerId);
            const self = isSelfMission(record);
            const target = self || !record.targetId ? undefined : state.players.find((player) => player.id === record.targetId);
            const mark = summaryMark(record, state.guesses);
            const guesses = state.guesses.filter((guess) => guess.missionId === record.id);
            return (
              <li key={record.id}>
                <div>
                  <strong><Named player={owner} lang={state.lang} /></strong>
                  <p>
                    {missionText(record, state.lang, target ? displayName(target, state.lang) : '')}
                    {self && <span className="solo-badge" data-testid="log-solo">{t.soloBadge}</span>}
                  </p>
                </div>
                <div className="log-meta">
                  <span className={`badge ${record.difficulty}`}>{difficultyLabel(t, record.difficulty)}</span>
                  <span className={`log-status ${mark}`} data-testid={`log-status-${record.id}`}>{summaryLabel(t, mark)}</span>
                </div>
                {guesses.length > 0 && (
                  <p className="caption" data-testid={`log-guess-${record.id}`}>
                    {guesses.map((guess) => {
                      const guesser = state.players.find((player) => player.id === guess.guesserId);
                      return t.guessBy(guesser ? displayName(guesser, state.lang) : guess.who);
                    }).join(' · ')}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.playMode === 'online' && state.gameMode !== 'couple' && state.role !== 'host' ? (
        <p className="caption" data-testid="vote-waiting">{t.voteWaiting}</p>
      ) : (
      <button
        type="button"
        className="btn btn-primary"
        data-testid="start-voting"
        onClick={() => dispatch({ type: 'start-voting' })}
      >
        {hasVotes ? t.startVoting : t.toPodium}
      </button>
      )}
    </section>
  );
}

function Vote({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const liveVote = state.playMode === 'online' && state.gameMode !== 'couple';
  const missions = liveVote ? votingItems(state.records) : reviewMissions(state.records);
  const current = missions[state.voteIndex];
  const impossible = current?.status === 'impossible';
  const sims = state.players.filter((player) => player.isSim && player.joined && !player.left && !(impossible && player.id === current?.playerId));
  const [shown, setShown] = useState(0);
  const voter = state.players.find((player) => player.isYou);
  const youOwnClaim = Boolean(impossible && voter && current?.playerId === voter.id);

  const caughtNow = current ? isCaught(current, state.guesses) : false;
  useEffect(() => {
    setShown(0);
    if (!state.pendingChoice && !caughtNow && !youOwnClaim) return;
    const timers = sims.map((_, index) => window.setTimeout(() => setShown(index + 1), 280 * (index + 1)));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [state.voteIndex, state.pendingChoice, sims.length, caughtNow, youOwnClaim]);

  if ((liveVote && !state.revealedSynced) || !current) {
    return (
      <section className="screen" data-testid="vote-syncing">
        <h2>{t.voteTitle}</h2>
        <p className="caption" data-testid="vote-waiting">{t.voteSyncing}</p>
      </section>
    );
  }
  const owner = state.players.find((player) => player.id === current.playerId);
  const self = isSelfMission(current);
  const target = self || !current.targetId ? undefined : state.players.find((player) => player.id === current.targetId);
  const result = state.pendingChoice ? tally(state.pendingChoice, sims.map((player) => player.id), current.id) : null;
  const revealed = result ? result.simVotes.slice(0, shown) : [];
  const ready = Boolean(result) && shown >= sims.length;
  const ownerReady = youOwnClaim && shown >= sims.length;
  const last = state.voteIndex >= missions.length - 1;
  const pendingGuess = state.guesses.some((guess) => guess.missionId === current.id && guess.caught === null);
  const caught = isCaught(current, state.guesses);
  const showVote = !caught && !pendingGuess && !youOwnClaim;
  const mine = voter ? state.ballots.find((ballot) => ballot.voterId === voter.id && ballot.itemIndex === state.voteIndex) : undefined;
  const youOwnMission = Boolean(voter && current.playerId === voter.id);
  const voters = votersForItem(state.players, current);
  const votedCount = new Set(
    state.ballots
      .filter((ballot) => ballot.itemIndex === state.voteIndex && ballot.voterId !== current.playerId)
      .map((ballot) => ballot.voterId),
  ).size;
  const allVoted = voters.length === 0 ? true : everyoneVoted(voters, state.ballots, state.voteIndex);
  const approveLabel = impossible ? t.impossibleYes : t.approve;
  const rejectLabel = impossible ? t.impossibleNo : t.reject;
  const claimVotes = [
    ...(state.pendingChoice && !youOwnClaim ? [state.pendingChoice] : []),
    ...sims.map((player) => simVote(current.id, player.id)),
  ];
  const claimVoid = impossible && claimVotes.every((vote) => vote === 'approve');

  return (
    <section className="screen">
      <div className="list-head">
        <h2>{t.voteTitle}</h2>
          <span dir="ltr">{t.voteProgress(state.voteIndex + 1, missions.length)}</span>
      </div>
      <p className="lede">{t.voteHint}</p>
      {(state.role === 'host' || !liveVote) && (
        <button type="button" className="btn btn-approve-all" data-testid="approve-all" onClick={() => dispatch({ type: 'approve-all' })}>
          {t.approveAll}
        </button>
      )}
      <article className="dossier" data-testid="vote-card">
        <span className={`badge ${current.difficulty}`}>{difficultyLabel(t, current.difficulty)}</span>
        <p className="who"><Face player={owner} size="lg" /> {t.whoseMission(owner ? displayName(owner, state.lang) : '')}</p>
        <p className="mission" data-testid="vote-mission">
          {!self && <Face player={target} size="lg" />} {missionText(current, state.lang, target ? displayName(target, state.lang) : '')}
        </p>
        {self && <p className="solo-badge" data-testid="solo-badge">{t.soloBadge}</p>}
        {impossible && <p className="solo-badge" data-testid="impossible-flag">{t.impossibleReported}</p>}
        <AccusationList t={t} state={state} missionId={current.id} />
        {caught && shown >= sims.length && <p className="verdict rejected" data-testid="caught-settled">{t.statusCaught}</p>}
      </article>
      <GuessReview t={t} state={state} mission={current} owner={owner} youOwnMission={youOwnMission} eligibleCount={voters.length} dispatch={dispatch} />
      {caught && !liveVote && (
        <div className="tally" data-testid="catch-tally">
          <ul>
            <li className="no">
              <span>{t.you}</span>
              <b>✕</b>
            </li>
            {sims.slice(0, shown).map((player) => {
              const vote = simVote(current.id, `${player.id}:caught`);
              return (
                <li key={player.id} className={vote === 'approve' ? 'no' : 'yes'}>
                  <span><Named player={player} lang={state.lang} size="lg" /></span>
                  <b>{vote === 'approve' ? '✕' : '✓'}</b>
                </li>
              );
            })}
          </ul>
          {shown >= sims.length && (
            <>
              <p data-testid="catch-vote-line">{t.catchVoteLine(sims.length + 1, sims.length + 1)}</p>
              <p className="caption">−1</p>
            </>
          )}
          <button type="button" className="btn btn-primary" data-testid="vote-next" disabled={shown < sims.length} onClick={() => dispatch({ type: 'next-vote' })}>
            {last ? t.seePodium : t.nextMission}
          </button>
        </div>
      )}
      {youOwnClaim && !liveVote && (
        <div className="stack" data-testid="impossible-wait">
          <p className="caption">{t.impossibleWaiting}</p>
          <button type="button" className="btn btn-primary" data-testid="vote-next" disabled={!ownerReady} onClick={() => dispatch({ type: 'next-vote' })}>
            {last ? t.seePodium : t.nextMission}
          </button>
        </div>
      )}
      {showVote && !state.pendingChoice && !liveVote && (
        <div className="pair">
          <button type="button" className="btn btn-mint" data-testid="approve-btn" onClick={() => dispatch({ type: 'choose', choice: 'approve' })}>
            {approveLabel}
          </button>
          <button type="button" className="btn btn-reject" data-testid="reject-btn" onClick={() => dispatch({ type: 'choose', choice: 'reject' })}>
            {rejectLabel}
          </button>
        </div>
      )}
      {showVote && state.pendingChoice && !liveVote && (
        <div className="tally" data-testid="tally">
          <ul>
              <li className={state.pendingChoice === 'approve' ? 'yes' : 'no'}>
              <span>{t.you}</span>
              <b>{state.pendingChoice === 'approve' ? '✓' : '✕'}</b>
            </li>
            {revealed.map((vote) => {
              const player = sims.find((item) => item.id === vote.id);
              return (
                <li key={vote.id} className={vote.vote === 'approve' ? 'yes' : 'no'}>
                  <span><Named player={player} lang={state.lang} size="lg" /></span>
                  <b>{vote.vote === 'approve' ? '✓' : '✕'}</b>
                </li>
              );
            })}
          </ul>
          {ready && result && (
            <>
              <p>{t.yesNo(result.approves, result.rejects)}</p>
              <p className={`verdict ${impossible ? (claimVoid ? 'voided' : 'rejected') : result.result}`}>
                {impossible ? (claimVoid ? t.impossibleVoided : t.impossiblePenalty) : result.result === 'approved' ? t.approved : t.rejected}
              </p>
              <p className="caption">
                {impossible ? (claimVoid ? '0' : '−1') : result.result === 'approved' ? `+${missionAward(current)}` : '0'}
              </p>
            </>
          )}
          <button type="button" className="btn btn-primary" data-testid="vote-next" disabled={!ready} onClick={() => dispatch({ type: 'next-vote' })}>
            {last ? t.seePodium : t.nextMission}
          </button>
        </div>
      )}
      {liveVote && (
        <div className="stack" data-testid="live-vote">
          <p className="caption" data-testid={youOwnMission && !caught ? 'owner-vote-wait' : 'vote-waiting'}>
            {caught
              ? t.statusCaught
              : pendingGuess
                ? t.catchVotePendingHint
                : youOwnMission
                  ? (impossible ? t.impossibleWaiting : t.ownMissionWaiting(votedCount, voters.length))
                  : `${t.voteWaiting} (${t.voteProgressCount(votedCount, voters.length)})`}
          </p>
          {!youOwnMission && (
          <div className="pair">
            <button
              type="button"
              className="btn btn-mint"
              data-testid="approve-btn"
              data-caught-blocked={caught ? 'true' : undefined}
              data-pending-catch={pendingGuess ? 'true' : undefined}
              disabled={Boolean(mine) || caught || pendingGuess}
              onClick={() => dispatch({ type: 'choose', choice: 'approve' })}
            >
              {approveLabel}
            </button>
            <button
              type="button"
              className="btn btn-reject"
              data-testid="reject-btn"
              data-caught-blocked={caught ? 'true' : undefined}
              data-pending-catch={pendingGuess ? 'true' : undefined}
              disabled={Boolean(mine) || caught || pendingGuess}
              onClick={() => dispatch({ type: 'choose', choice: 'reject' })}
            >
              {rejectLabel}
            </button>
          </div>
          )}
          {state.role === 'host' && (
            <button type="button" className="btn btn-primary" data-testid="vote-next" disabled={(!allVoted || pendingGuess) && !caught} onClick={() => dispatch({ type: 'next-vote' })}>
              {last ? t.seePodium : t.voteAdvance}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Podium({ t, state, dispatch }: { t: Copy; state: State; dispatch: (action: Action) => void }) {
  const serverBoard = state.playMode === 'online' && state.serverPodium?.standings.length ? state.serverPodium.standings : null;
  const board = serverBoard
    ? serverBoard.map((row) => ({
        playerId: row.playerId,
        approved: row.approved,
        skips: row.skips,
        caught: row.caught,
        misses: row.misses,
        score: row.score,
        rank: row.rank,
      }))
    : standings(state.players, state.records, state.guesses);
  const first = board[0];
  const second = board[1];
  const third = board[2];
  const [storyOpen, setStoryOpen] = useState(false);
  const card = useMemo(
    () => storyCard(state.players, state.records, state.guesses, state.lang),
    [state.players, state.records, state.guesses, state.lang],
  );
  return (
    <section className="screen podium-screen" data-testid="podium" data-podium-source={serverBoard ? 'server' : 'local'}>
      <h2 data-testid="podium-title">{t.podium}</h2>
      <p className="lede podium-hint" data-testid="podium-hint">{t.podiumHint}</p>
      {state.gameMode === 'couple' && first && (
        <p data-testid="couple-winner">
          {second && first.score === second.score
            ? t.coupleTie
            : t.coupleWinner(displayName(state.players.find((player) => player.id === first.playerId) ?? state.players[0], state.lang))}
        </p>
      )}
      <button type="button" className="btn btn-secondary" data-testid="share-instagram" onClick={() => setStoryOpen(true)}>
        {t.shareInstagram}
      </button>
      {storyOpen && <StoryModal t={t} card={card} onClose={() => setStoryOpen(false)} />}
      <DetectiveBadge state={state} />
      <div className="pyramid" dir="ltr">
        {second && <Place place={second} state={state} t={t} tone="silver" />}
        {first && <Place place={first} state={state} t={t} tone="gold" featured />}
        {third && <Place place={third} state={state} t={t} tone="bronze" />}
      </div>
      <h3>{t.fullRanking}</h3>
      <div className="board-scroll">
      <table className="board">
        <thead>
          <tr>
            <th>#</th>
            <th>{state.lang === 'he' ? 'שם' : 'Name'}</th>
            <th>{t.colApproved}</th>
            <th>{t.colSkips}</th>
            <th>{t.colCaught}</th>
            <th>{t.colMisses}</th>
            <th>{t.colScore}</th>
          </tr>
        </thead>
        <tbody>
          {board.map((row) => {
            const player = state.players.find((item) => item.id === row.playerId);
            return (
              <tr key={row.playerId} data-testid={`score-${row.playerId}`}>
                <td data-col="#">{row.rank}</td>
                <td data-col={state.lang === 'he' ? 'שם' : 'Name'}>
                  <Named player={player} lang={state.lang} />
                  {(() => {
                    const serverEntry = serverBoard?.find((entry) => entry.playerId === row.playerId);
                    const counts = serverEntry ? serverEntry.difficulties : approvedDifficulties(state.records, row.playerId, state.guesses);
                    const line = t.difficultySummary(counts.easy, counts.medium, counts.hard);
                    return line ? (
                      <div className="difficulty-line" data-testid={`difficulty-${row.playerId}`}>
                        {line.split(' · ').map((bit) => (
                          <span key={bit} className="diff-bit">{bit}</span>
                        ))}
                      </div>
                    ) : null;
                  })()}
                </td>
                <td data-col={t.colApproved}>{row.approved}</td>
                <td data-col={t.colSkips}>{row.skips}</td>
                <td data-col={t.colCaught} data-testid={`caught-${row.playerId}`}>{row.caught}</td>
                <td data-col={t.colMisses} data-testid={`misses-${row.playerId}`}>{row.misses}</td>
                <td data-col={t.colScore} dir="ltr">{formatScore(row.score)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <button type="button" className="btn btn-primary" data-testid="play-again" onClick={() => dispatch({ type: 'home' })}>
        {t.playAgain}
      </button>
      {isNativeApp() ? (
        <div className="share-bar" data-testid="native-share-bar">
          <ShareButtons
            t={t}
            text={viralShareText(state.lang)}
            copyLabel={t.podiumCopyLink}
            shareLabel={t.shareAction}
            copyTestId="podium-copy"
            shareTestId="podium-share"
          />
        </div>
      ) : (
        <a className="play-cta" data-testid="play-cta" href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">
          {t.playCta}
        </a>
      )}
    </section>
  );
}

function Place({
  place,
  state,
  t,
  tone,
  featured,
}: {
  place: ReturnType<typeof standings>[number];
  state: State;
  t: Copy;
  tone: 'gold' | 'silver' | 'bronze';
  featured?: boolean;
}) {
  const player = state.players.find((item) => item.id === place.playerId);
  return (
    <article className={`pod ${tone} ${featured ? 'featured' : ''}`}>
      <span>{t.place(Math.min(place.rank, 3))}</span>
      <strong><Named player={player} lang={state.lang} size="lg" /></strong>
      <b dir="ltr">{formatScore(place.score)}</b>
    </article>
  );
}

function accusationMissionId(state: State): string {
  const alertId = state.alerts[0]?.missionId;
  if (alertId && !alertId.startsWith('done-')) return alertId;
  const completed = state.records.filter((record) => record.status === 'completed' && record.playerId !== 'you');
  return completed.at(-1)?.id ?? alertId ?? 'done-manual';
}

function AccusationDialog({
  t,
  state,
  dispatch,
  onClose,
}: {
  t: Copy;
  state: State;
  dispatch: (action: Action) => void;
  onClose: () => void;
}) {
  const [who, setWho] = useState('');
  const [what, setWhat] = useState('');
  const [error, setError] = useState(false);
  const others = state.players.filter((player) => player.joined && !player.left && !player.isYou);
  return (
    <div className="overlay overlay-center" data-testid="accuse-dialog" onMouseDown={shieldBackdrop}>
      <form className="sheet guess-sheet" role="dialog" aria-modal="true" onSubmit={(event) => event.preventDefault()} onMouseDown={(event) => event.stopPropagation()}>
        <h2>{t.guessTitle}</h2>
        <label htmlFor="accuse-who">{t.guessWho}</label>
        <input id="accuse-who" data-testid="accuse-who" value={who} maxLength={40} autoComplete="off" onChange={(event) => { setWho(event.target.value); setError(false); }} />
        {others.length > 0 && (
          <div className="guess-chips">
            {others.map((player) => (
              <button key={player.id} type="button" className="chip" onClick={() => { setWho(displayName(player, state.lang)); setError(false); }}>
                {displayName(player, state.lang)}
              </button>
            ))}
          </div>
        )}
        <label htmlFor="accuse-what">{t.guessWhat}</label>
        <textarea id="accuse-what" data-testid="accuse-what" value={what} maxLength={500} rows={3} onChange={(event) => { setWhat(event.target.value); setError(false); }} />
        {error && <p className="error">{t.guessMissing}</p>}
        <div className="stack">
          <button
            type="button"
            className="btn btn-primary"
            data-testid="accuse-submit"
            onClick={() => {
              if (!who.trim() || !what.trim()) {
                setError(true);
                return;
              }
              dispatch({ type: 'submit-guess', missionId: accusationMissionId(state), who, what, now: Date.now() });
              onClose();
            }}
          >
            {t.guessSubmit}
          </button>
          <button type="button" className="btn btn-ghost" data-testid="accuse-cancel" onClick={onClose}>{t.cancel}</button>
        </div>
      </form>
    </div>
  );
}

function CompletionNotice({ t, state, dispatch, onGuess }: { t: Copy; state: State; dispatch: (action: Action) => void; onGuess: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  function setGuess(next: boolean) {
    setOpen(next);
    onGuess(next);
  }
  const [who, setWho] = useState('');
  const [what, setWhat] = useState('');
  const [error, setError] = useState(false);
  const missionId = state.alerts[0]?.missionId ?? '';
  const others = state.players.filter((player) => player.joined && !player.left && !player.isYou);
  // Completion notice stays open until the player explicitly taps "קיבלתי" / "אני יודע מי זה!" / "עליתי עליך".

  if (open) {
    return (
      <div className="overlay overlay-center" onMouseDown={shieldBackdrop}>
        <form
          className="sheet guess-sheet"
          role="dialog"
          aria-modal="true"
          data-testid="guess-form"
          onSubmit={(event) => event.preventDefault()}
        >
          <h2>{t.guessTitle}</h2>
          <label htmlFor="guess-who">{t.guessWho}</label>
          <input
            id="guess-who"
            data-testid="guess-who"
            value={who}
            maxLength={40}
            autoComplete="off"
            onChange={(event) => {
              setWho(event.target.value);
              setError(false);
            }}
            onMouseDown={(event) => event.stopPropagation()}
          />
          {others.length > 0 && (
            <div className="guess-chips">
              {others.map((player) => (
                <button
                  key={player.id}
                  type="button"
                  className="chip"
                  data-testid={`guess-chip-${player.id}`}
                  onClick={() => {
                    setWho(displayName(player, state.lang));
                    setError(false);
                  }}
                >
                  <Face player={player} size="sm" />
                  {displayName(player, state.lang)}
                </button>
              ))}
            </div>
          )}
          <label htmlFor="guess-what">{t.guessWhat}</label>
          <textarea
            id="guess-what"
            data-testid="guess-what"
            value={what}
            maxLength={500}
            rows={3}
            placeholder={t.guessFree}
            onChange={(event) => {
              setWhat(event.target.value);
              setError(false);
            }}
            onMouseDown={(event) => event.stopPropagation()}
          />
          <p className="caption">{t.guessFree}</p>
          {error && <p className="error" data-testid="guess-error">{t.guessMissing}</p>}
          <div className="stack">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="guess-submit"
              onClick={() => {
                if (!who.trim() || !what.trim()) {
                  setError(true);
                  return;
                }
                dispatch({ type: 'submit-guess', missionId, who, what, now: Date.now() });
              }}
            >
              {t.guessSubmit}
            </button>
            <button type="button" className="btn btn-ghost" data-testid="guess-cancel" onClick={() => { setGuess(false); setError(false); }}>
              {t.cancel}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="mission-toast" data-testid="mission-toast">
      <div className="sheet" role="status" aria-live="polite" aria-labelledby="alert-text">
        <div className="sheet-mark" aria-hidden="true">✓</div>
        <h2 id="alert-text" data-testid="alert-text">{t.popup}</h2>
        <div className="stack">
          {state.gameMode !== 'couple' && (
          <button
            type="button"
            className="btn know-who"
            data-testid="know-who"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setGuess(true);
            }}
          >
            {t.knowWho}
          </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            data-testid="alert-ok"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              dispatch({ type: 'dismiss-alert', now: Date.now() });
            }}
          >
            {t.ok}
          </button>
          {state.gameMode === 'couple' && !state.players.find((player) => player.isYou)?.finishReady && (
          <button
            type="button"
            className="btn btn-secondary catch-you"
            data-testid="catch-you-alert"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              dispatch({ type: 'couple-catch', missionId, now: Date.now() });
              dispatch({ type: 'dismiss-alert', now: Date.now() });
            }}
          >
            {t.caughtYou}
          </button>
          )}
        </div>
      </div>
    </div>
  );
}

function AccusationList({ t, state, missionId }: { t: Copy; state: State; missionId: string }) {
  const rows = state.guesses.filter((guess) => guess.missionId === missionId);
  if (!rows.length) return null;
  return (
    <div className="accusation-list">
      {rows.map((guess) => {
        const guesser = state.players.find((player) => player.id === guess.guesserId);
        const name = guesser ? displayName(guesser, state.lang) : '';
        return (
          <div key={guess.id} className="accusation" data-testid={`accusation-${guess.id}`}>
            <p data-testid="guess-accuser">{t.accuserLine(name)}</p>
            <p data-testid="guess-suspect">{t.accusationLine(guess.who, guess.what)}</p>
          </div>
        );
      })}
    </div>
  );
}

function DetectiveBadge({ state }: { state: State }) {
  const found = detectivesOfTheNight(state.players, state.guesses, state.lang);
  if (!found) return null;
  return (
    <article className="detective-badge" data-testid="detective-badge">
      <p>{detectiveLine(state.lang, found.names, found.count)}</p>
    </article>
  );
}

function GuessReview({
  t,
  state,
  mission,
  owner,
  youOwnMission,
  eligibleCount,
  dispatch,
}: {
  t: Copy;
  state: State;
  mission: State['records'][number];
  owner: State['players'][number] | undefined;
  youOwnMission: boolean;
  eligibleCount: number;
  dispatch: (action: Action) => void;
}) {
  const rows = state.guesses.filter((guess) => guess.missionId === mission.id);
  if (!rows.length) return null;
  const liveGroup = state.playMode === 'online' && state.gameMode !== 'couple';
  return (
    <section className="guess-review" data-testid="guess-review">
      <h3>{t.guessesTitle}</h3>
      {rows.map((guess) => {
        const guesser = state.players.find((player) => player.id === guess.guesserId);
        const match = namesMatch(guess.who, owner);
        const guesserName = guesser ? displayName(guesser, state.lang) : '';
        const votesMap = guess.votes ?? {};
        const castCount = Object.keys(votesMap).filter((voterId) => voterId !== mission.playerId).length;
        const myVote = votesMap['you'];
        const isOpen = guess.caught === null;
        const pickedCaught = liveGroup ? (myVote === 'caught' || guess.caught === true) : guess.caught === true;
        const pickedClear = liveGroup ? (myVote === 'clear' || guess.caught === false) : guess.caught === false;
        return (
          <article key={guess.id} className={`guess-card${match ? ' match' : ''}`} data-testid={`guess-${guess.id}`} data-match={match ? 'true' : 'false'}>
            <p className="guess-of" data-testid="guess-accuser">{t.accuserLine(guesserName)}</p>
            <p className="guess-words" data-testid="guess-suspect">{t.accusationLine(guess.who, guess.what)}</p>
            {match && <p className="match-note">{t.guessMatch}</p>}
            {liveGroup && isOpen && (
              <p className="caption" data-testid={`catch-progress-${guess.id}`}>
                {t.catchVoteProgress(castCount, eligibleCount)}
              </p>
            )}
            {liveGroup && youOwnMission ? (
              <p className="caption" data-testid="owner-catch-wait">
                {t.ownCatchWaiting(castCount, eligibleCount)}
              </p>
            ) : (
              <div className="pair">
                <button
                  type="button"
                  className={`btn btn-reject${pickedCaught ? ' picked' : ''}`}
                  data-testid={`caught-${guess.id}`}
                  aria-pressed={pickedCaught}
                  disabled={liveGroup && (Boolean(myVote) || !isOpen)}
                  onClick={() => dispatch({ type: 'judge-guess', id: guess.id, caught: true })}
                >
                  {t.caught}
                </button>
                <button
                  type="button"
                  className={`btn btn-ghost${pickedClear ? ' picked' : ''}`}
                  data-testid={`clear-${guess.id}`}
                  aria-pressed={pickedClear}
                  disabled={liveGroup && (Boolean(myVote) || !isOpen)}
                  onClick={() => dispatch({ type: 'judge-guess', id: guess.id, caught: false })}
                >
                  {t.notCaught}
                </button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

function Dialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  tone,
  testId,
  titleId = 'dialog-title',
}: {
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel?: () => void;
  tone?: 'danger' | 'plain';
  testId: string;
  titleId?: string;
}) {
  return (
    <div className="overlay overlay-center" onMouseDown={shieldBackdrop}>
      <div className={`sheet ${tone ?? ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-mark" aria-hidden="true">✓</div>
        <h2 id={titleId} data-testid={titleId}>{title}</h2>
        {body && <p>{body}</p>}
        <div className="stack">
          <button
            type="button"
            className="btn btn-primary"
            data-testid={testId}
            autoFocus
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
          {cancelLabel && onCancel && (
            <button type="button" className="btn btn-secondary" data-testid="cancel-finish" onClick={onCancel}>
              {cancelLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Qr({
  value,
  label,
  hint,
  code,
  closeLabel,
}: {
  value: string;
  label: string;
  hint: string;
  code: string;
  closeLabel: string;
}) {
  const [svg, setSvg] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    QRCode.toString(value, {
      type: 'svg',
      margin: 1,
      width: 800,
      color: { dark: '#102433', light: '#ffffff' },
    })
      .then((markup) => {
        if (live) setSvg(markup.replace(/^<\?xml[^>]*>\s*/i, ''));
      })
      .catch(() => {
        if (live) setSvg('');
      });
    return () => {
      live = false;
    };
  }, [value]);
  return (
    <>
      <button type="button" className="qr-launch" data-testid="qr" data-join-url={value} aria-label={label} onClick={() => setOpen(true)}>
        <span className="qr" role="img" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
        <span className="qr-hint">{hint}</span>
      </button>
      {open && createPortal(
        <div className="overlay qr-modal" data-testid="qr-modal" onMouseDown={() => setOpen(false)}>
          <div
            className="sheet qr-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button type="button" className="qr-x" data-testid="qr-close" aria-label={closeLabel} onClick={() => setOpen(false)}>✕</button>
            <div className="qr qr-large" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="qr-modal-code" dir="ltr" data-testid="qr-modal-code">{code}</p>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function ShareButtons({
  t,
  text,
  url,
  copyLabel,
  shareLabel,
  copyTestId,
  shareTestId,
}: {
  t: Copy;
  text: string;
  url?: string;
  copyLabel: string;
  shareLabel: string;
  copyTestId: string;
  shareTestId: string;
}) {
  const [toast, setToast] = useState<string | null>(null);
  function flash(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(null), 1600);
  }
  return (
    <>
      <div className="share-actions">
        <button
          type="button"
          className="btn btn-secondary slim"
          data-testid={copyTestId}
          onClick={() => {
            void copyText(text).then((ok) => {
              if (ok) flash(t.copiedBang);
            });
          }}
        >
          {copyLabel}
        </button>
        <button
          type="button"
          className="btn btn-secondary slim"
          data-testid={shareTestId}
          onClick={() => {
            void shareOrCopy({ title: 'Qovert', text, url }).then((result) => {
              if (result === 'copied') flash(t.copiedBang);
            });
          }}
        >
          {shareLabel}
        </button>
      </div>
      {toast && (
        <p className="share-toast" role="status" data-testid="share-toast">
          {toast}
        </p>
      )}
    </>
  );
}

function HomeShare({ t, lang }: { t: Copy; lang: Lang }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="home-share">
      <button
        type="button"
        className="home-share-btn"
        data-testid="home-share"
        aria-label={t.homeShare}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path fill="currentColor" d="M18 16.1a2.9 2.9 0 0 0-2 .8l-7.1-4.1a2.7 2.7 0 0 0 0-1.6L16 7.1a3 3 0 1 0-.9-1.8L8 9.4a3 3 0 1 0 0 5.2l7.1 4.1a3 3 0 1 0 2.9-2.6Z" />
        </svg>
      </button>
      {open && (
        <div className="home-share-pop" data-testid="home-share-pop" role="group" aria-label={t.homeShare}>
          <ShareButtons
            t={t}
            text={viralShareText(lang)}
            copyLabel={t.copyAction}
            shareLabel={t.shareAction}
            copyTestId="home-copy"
            shareTestId="home-share-go"
          />
        </div>
      )}
    </div>
  );
}

function sloganLines(text: string) {
  const parts = text.split(/\.\s+/).filter((part) => part.length > 0);
  if (parts.length < 2) return <span>{text}</span>;
  return (
    <>
      <span>{parts[0]}.</span>
      <span>{parts.slice(1).join('. ')}</span>
    </>
  );
}

function summaryLabel(t: Copy, mark: 'free-skip' | 'skipped' | 'caught' | 'guessed' | 'completed' | 'impossible' | 'voided'): string {
  if (mark === 'free-skip') return t.statusFreeSkip;
  if (mark === 'skipped') return t.statusSkipped;
  if (mark === 'caught') return t.statusCaught;
  if (mark === 'guessed') return t.statusGuessed;
  if (mark === 'impossible') return t.statusImpossible;
  if (mark === 'voided') return t.statusVoided;
  return t.statusCompleted;
}

function difficultyLabel(t: Copy, difficulty: Difficulty): string {
  if (difficulty === 'easy') return t.easy;
  if (difficulty === 'medium') return t.medium;
  return t.hard;
}

function formatScore(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

