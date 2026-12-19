/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  GitBranch,
  Globe,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-react';
import { EarthCanvas } from './components/EarthCanvas';
import { SolarSystemView, type CelestialBodyId } from './components/SolarSystemView';
import { BlankPage } from './components/BlankPage';

const VALID_BODY_IDS = new Set<CelestialBodyId>([
  'sun',
  'mercury',
  'venus',
  'earth',
  'mars',
  'ceres',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
  'haumea',
  'makemake',
  'eris',
]);

type RouteState =
  | { view: 'landing' }
  | { view: 'solar' }
  | { view: 'blank'; bodyId: CelestialBodyId };

type FxState =
  | 'idle'
  | 'zoom-out-landing'
  | 'zoom-out-planet'
  | 'enter-solar'
  | 'enter-planet';

// Keep these durations in sync with the transition CSS in src/index.css.
// Leaving and arriving overlap: the route swaps to Solar System while the
// planet backdrop is still pulling back underneath the arriving solar scene.
const FX_LEAVE_SWAP_MS = 430;
const FX_ENTER_SOLAR_MS = 700;
const FX_ENTER_PLANET_MS = 760;
// Keep the fallback well past the 700ms `solar-arrive` animation.
const FX_ENTER_SOLAR_FALLBACK_MS = FX_ENTER_SOLAR_MS + 1900;
// Back can leave native fullscreen a few hundred ms before or after history
// traversal (browser exit animation), so keep treating nearby exits as Back.
const NAV_FULLSCREEN_GRACE_MS = 1500;

type KeyboardLockApi = {
  lock?: (keys?: string[]) => Promise<void>;
  unlock?: () => void;
};

function getKeyboardLock(): KeyboardLockApi | undefined {
  return (navigator as Navigator & { keyboard?: KeyboardLockApi }).keyboard;
}

function isCoarsePointerDevice(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function getRouteFromHash(): RouteState {
  const hash = window.location.hash;
  if (hash.startsWith('#blank/')) {
    const rawId = hash.slice('#blank/'.length) as CelestialBodyId;
    if (VALID_BODY_IDS.has(rawId)) {
      return { view: 'blank', bodyId: rawId };
    }
  }
  if (hash === '#solar') {
    return { view: 'solar' };
  }
  return { view: 'landing' };
}

const TRUSTED_TEAMS: string[] = [];

const FEATURE_CARDS = [
  {
    icon: GitBranch,
    title: 'Kelas: 9D',
    description:
      '',
  },
  {
    icon: BarChart3,
    title: 'Wali kelas: Saudia Nurbaity Suhendi S.Pd',
    description:
      '',
  },
  {
    icon: Users,
    title: 'Nama: Riffat Zaki Arrabani',
    description:
      '',
  },
  {
    icon: Zap,
    title: 'Tanggal lahir: 5 Juli 2011',
    description:
      '',
  },
  {
    icon: ShieldCheck,
    title: 'Alamat: jl. Sigma No 10 Cigadung, Bandung',
    description:
      '',
  },
  {
    icon: Globe,
    title: 'Hobby: Basket, Robotik',
    description:
    '',
  },
];

const SOCIAL_LOGOS = [
  {
    name: 'TikTok',
    src: './assets/aistudio/1000009010_c0cb072a.jpg',
    fitClass: 'object-cover',
  },
  {
    name: 'Instagram',
    src: './assets/aistudio/1000009011_bc83dd7f.jpg',
    fitClass: 'object-cover',
  },
  {
    name: 'YouTube',
    src: './assets/aistudio/1000009008_52bfe0be.webp',
    fitClass: 'object-contain p-2',
  },
];

export default function App() {
  const [route, setRoute] = useState<RouteState>(getRouteFromHash);
  const [fx, setFx] = useState<FxState>('idle');
  const [solarReady, setSolarReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = useRef(false);
  const explicitExitRef = useRef(false);
  const pendingNativeExitRef = useRef(false);
  const nativeExitTimerRef = useRef<number | null>(null);
  const pendingRestoreRef = useRef(false);
  const nativeLostRef = useRef(false);
  const lastNavigationAtRef = useRef(0);
  const fxRef = useRef<FxState>('idle');
  const fxTimerRef = useRef<number | null>(null);

  const clearNativeExitTimer = useCallback(() => {
    if (nativeExitTimerRef.current !== null) {
      window.clearTimeout(nativeExitTimerRef.current);
      nativeExitTimerRef.current = null;
    }
  }, []);

  const lockEscapeKey = useCallback(() => {
    const keyboard = getKeyboardLock();
    if (!keyboard?.lock) return;
    // Keyboard Lock keeps Esc inside the page while native fullscreen is
    // active, so modal -> fullscreen -> back Escape ordering still works.
    keyboard
      .lock(['Escape'])
      .then(() => {
        if (!document.fullscreenElement || !isFullscreenRef.current) {
          try {
            keyboard.unlock?.();
          } catch {
            // Ignore unlock errors after the native fullscreen already ended.
          }
        }
      })
      .catch(() => {
        // Keyboard Lock is an enhancement; the fullscreenchange fallback still
        // lets Escape leave fullscreen.
      });
  }, []);

  const unlockEscapeKey = useCallback(() => {
    try {
      getKeyboardLock()?.unlock?.();
    } catch {
      // Keyboard Lock is an enhancement; ignore unsupported/failed unlocks.
    }
  }, []);

  const leavePageFullscreen = useCallback(() => {
    clearNativeExitTimer();
    pendingNativeExitRef.current = false;
    pendingRestoreRef.current = false;
    nativeLostRef.current = false;
    if (!isFullscreenRef.current) return;
    isFullscreenRef.current = false;
    setIsFullscreen(false);
  }, [clearNativeExitTimer]);

  const requestNativeFullscreen = useCallback(
    (fromGesture: boolean) => {
      if (!isFullscreenRef.current || document.fullscreenElement) {
        if (fromGesture) pendingRestoreRef.current = false;
        return;
      }
      const request = document.documentElement.requestFullscreen;
      if (!request) {
        pendingRestoreRef.current = false;
        return;
      }
      if (fromGesture) pendingRestoreRef.current = false;
      try {
        const result = request.call(document.documentElement);
        if (result && typeof result.then === 'function') {
          result
            .then(() => {
              if (isFullscreenRef.current && document.fullscreenElement) {
                nativeLostRef.current = false;
                pendingRestoreRef.current = false;
                lockEscapeKey();
              }
            })
            .catch(() => {
              // Retry on the next user gesture when a navigation dropped it.
            });
        }
      } catch {
        // Fullscreen API unavailable/blocked: page-level mode still applies.
      }
    },
    [lockEscapeKey],
  );

  const armNativeRestore = useCallback(() => {
    if (!isFullscreenRef.current) return;
    nativeLostRef.current = true;
    pendingRestoreRef.current = true;
    requestNativeFullscreen(false);
  }, [requestNativeFullscreen]);

  const enterFullscreen = useCallback(async () => {
    clearNativeExitTimer();
    pendingNativeExitRef.current = false;
    pendingRestoreRef.current = false;
    nativeLostRef.current = false;
    isFullscreenRef.current = true;
    setIsFullscreen(true);
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
      if (document.fullscreenElement && isFullscreenRef.current) {
        lockEscapeKey();
      }
    } catch {
      // Page-level fullscreen still works when the Fullscreen API is blocked.
    }
  }, [clearNativeExitTimer, lockEscapeKey]);

  const exitFullscreen = useCallback(async () => {
    clearNativeExitTimer();
    pendingNativeExitRef.current = false;
    pendingRestoreRef.current = false;
    nativeLostRef.current = false;
    isFullscreenRef.current = false;
    setIsFullscreen(false);
    unlockEscapeKey();
    if (!document.fullscreenElement) {
      explicitExitRef.current = false;
      return;
    }
    explicitExitRef.current = true;
    try {
      await document.exitFullscreen();
    } catch {
      // The page-level fullscreen mode still works without the Fullscreen API.
    } finally {
      explicitExitRef.current = false;
    }
  }, [clearNativeExitTimer, unlockEscapeKey]);

  // Navigating (in-app Back, browser Back, or solar/planet transitions) must
  // never drop the page-level fullscreen mode. If the browser left native
  // fullscreen as part of Back, remember that and re-enter it on the next
  // user gesture.
  const markNavigation = useCallback(() => {
    lastNavigationAtRef.current = Date.now();
    if (!isFullscreenRef.current) return;
    if (pendingNativeExitRef.current) {
      pendingNativeExitRef.current = false;
      nativeLostRef.current = true;
      clearNativeExitTimer();
    }
    if (nativeLostRef.current && !document.fullscreenElement) {
      armNativeRestore();
    }
  }, [armNativeRestore, clearNativeExitTimer]);

  // Track native fullscreen exits. Back/navigation exits keep our mode active;
  // only an explicit toggle/Escape exit or an unexplained desktop exit (Esc
  // without Keyboard Lock, browser UI) leaves page-level fullscreen.
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (document.fullscreenElement) {
        clearNativeExitTimer();
        pendingNativeExitRef.current = false;
        pendingRestoreRef.current = false;
        nativeLostRef.current = false;
        return;
      }

      unlockEscapeKey();

      if (explicitExitRef.current) {
        explicitExitRef.current = false;
        pendingNativeExitRef.current = false;
        clearNativeExitTimer();
        return;
      }

      if (!isFullscreenRef.current) {
        pendingNativeExitRef.current = false;
        clearNativeExitTimer();
        return;
      }

      nativeLostRef.current = true;

      if (Date.now() - lastNavigationAtRef.current <= NAV_FULLSCREEN_GRACE_MS) {
        armNativeRestore();
        return;
      }

      // Touch-first browsers use Back to leave native fullscreen. Keep the
      // page-level mode (and restore native fullscreen on the next gesture)
      // instead of treating it like Escape.
      if (isCoarsePointerDevice()) {
        return;
      }

      // Desktop: give a nearly simultaneous Back/popstate a moment to arrive
      // before treating the native exit as Escape/browser UI.
      pendingNativeExitRef.current = true;
      clearNativeExitTimer();
      nativeExitTimerRef.current = window.setTimeout(() => {
        nativeExitTimerRef.current = null;
        if (!pendingNativeExitRef.current) return;
        pendingNativeExitRef.current = false;
        leavePageFullscreen();
      }, 450);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      clearNativeExitTimer();
      unlockEscapeKey();
    };
  }, [
    armNativeRestore,
    clearNativeExitTimer,
    leavePageFullscreen,
    unlockEscapeKey,
  ]);

  // While our page-level mode is on, a tap is the next chance to re-enter
  // native fullscreen if a Back navigation dropped it. Skip the explicit
  // "exit fullscreen" button so exiting still works.
  useEffect(() => {
    if (!isFullscreen) return;
    const handleGesture = (event: PointerEvent) => {
      if (!pendingRestoreRef.current || document.fullscreenElement) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('button[aria-label="Keluar dari mode layar penuh"]')
      ) {
        return;
      }
      requestNativeFullscreen(true);
    };
    window.addEventListener('pointerdown', handleGesture, true);
    return () => {
      window.removeEventListener('pointerdown', handleGesture, true);
    };
  }, [isFullscreen, requestNativeFullscreen]);

  // Esc leaves fullscreen from the main page and solar view. Subject pages own
  // their Escape order (modal -> fullscreen -> navigate back).
  useEffect(() => {
    if (!isFullscreen || route.view === 'blank') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void exitFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exitFullscreen, isFullscreen, route.view]);

  const applyFx = useCallback((next: FxState) => {
    fxRef.current = next;
    setFx(next);
  }, []);

  const clearFxTimer = useCallback(() => {
    if (fxTimerRef.current !== null) {
      window.clearTimeout(fxTimerRef.current);
      fxTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      if (fxTimerRef.current !== null) {
        window.clearTimeout(fxTimerRef.current);
        fxTimerRef.current = null;
      }
    },
    [],
  );

  // Called by SolarSystemView when its `solar-arrive` animation finishes.
  // Ending the phase on the real animation (instead of a parallel timer)
  // keeps the arrival from being cut short when mounting the 3D scene takes a
  // few frames; the fallback timer covers skipped animation events.
  const handleSolarEnterSettled = useCallback(() => {
    if (fxRef.current !== 'enter-solar') return;
    clearFxTimer();
    applyFx('idle');
  }, [applyFx, clearFxTimer]);

  // Called by SolarSystemView once its 3D scene has finished building. The
  // handoff animations (backdrop melt + solar arrival) only start at that
  // moment, so they always play visibly from frame zero instead of being
  // skipped while the scene was still mounting.
  const handleSolarSceneReady = useCallback(() => {
    setSolarReady(true);
  }, []);

  // Landing -> Solar System: zoom out from the Earth backdrop first, then
  // bring the Solar System into view.
  const openSolarSystem = useCallback(() => {
    if (fxRef.current !== 'idle') return;
    markNavigation();
    clearFxTimer();
    applyFx('zoom-out-landing');
    fxTimerRef.current = window.setTimeout(() => {
      setSolarReady(false);
      setRoute({ view: 'solar' });
      if (window.location.hash !== '#solar') {
        window.history.pushState({ view: 'solar' }, '', '#solar');
      }
      applyFx('enter-solar');
      fxTimerRef.current = window.setTimeout(() => {
        if (fxRef.current === 'enter-solar') applyFx('idle');
        fxTimerRef.current = null;
      }, FX_ENTER_SOLAR_FALLBACK_MS);
    }, FX_LEAVE_SWAP_MS);
  }, [applyFx, clearFxTimer, markNavigation]);

  // Called by SolarSystemView after its camera has flown into the clicked planet.
  const openBlankPageForBody = useCallback(
    (bodyId: CelestialBodyId) => {
      markNavigation();
      clearFxTimer();
      setRoute({ view: 'blank', bodyId });
      const targetHash = `#blank/${bodyId}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState({ view: 'blank', bodyId }, '', targetHash);
      }
      applyFx('enter-planet');
      fxTimerRef.current = window.setTimeout(() => {
        applyFx('idle');
        fxTimerRef.current = null;
      }, FX_ENTER_PLANET_MS);
    },
    [applyFx, clearFxTimer, markNavigation],
  );

  const backToLanding = useCallback(() => {
    markNavigation();
    clearFxTimer();
    applyFx('idle');
    setSolarReady(false);
    setRoute({ view: 'landing' });
    if (window.location.hash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
  }, [applyFx, clearFxTimer, markNavigation]);

  // Planet -> Solar System: zoom out from the planet backdrop and fade the
  // page away before revealing the Solar System.
  const backFromBlank = useCallback(() => {
    if (fxRef.current !== 'idle') return;
    markNavigation();
    clearFxTimer();
    applyFx('zoom-out-planet');
    fxTimerRef.current = window.setTimeout(() => {
      setSolarReady(false);
      setRoute({ view: 'solar' });
      if (window.location.hash !== '#solar') {
        window.history.pushState({ view: 'solar' }, '', '#solar');
      }
      applyFx('enter-solar');
      fxTimerRef.current = window.setTimeout(() => {
        if (fxRef.current === 'enter-solar') applyFx('idle');
        fxTimerRef.current = null;
      }, FX_ENTER_SOLAR_FALLBACK_MS);
    }, FX_LEAVE_SWAP_MS);
  }, [applyFx, clearFxTimer, markNavigation]);

  useEffect(() => {
    const handlePopState = () => {
      markNavigation();
      clearFxTimer();
      applyFx('idle');
      setSolarReady(false);
      setRoute(getRouteFromHash());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [applyFx, clearFxTimer, markNavigation]);

  const earthStageClass =
    fx === 'zoom-out-landing' || fx === 'zoom-out-planet'
      ? 'earth-stage earth-stage--zoom-out'
      : fx === 'enter-solar'
        ? solarReady
          ? 'earth-stage earth-stage--behind-solar'
          : 'earth-stage earth-stage--zoom-out'
        : route.view === 'solar'
          ? 'earth-stage earth-stage--hidden'
          : fx === 'enter-planet'
            ? 'earth-stage earth-stage--enter'
            : 'earth-stage';

  return (
    <div
      className="relative min-h-screen text-slate-50 selection:bg-emerald-400/30 selection:text-emerald-100"
      data-view-transition={fx}
      data-page-fullscreen={isFullscreen}
    >
      <div className={earthStageClass}>
        <EarthCanvas
          paused={route.view === 'solar'}
          bodyId={route.view === 'blank' ? route.bodyId : 'earth'}
        />
      </div>

      {route.view === 'solar' && (
        <SolarSystemView
          paused={false}
          onBack={backToLanding}
          onInteractBody={openBlankPageForBody}
          onSceneReady={handleSolarSceneReady}
          onEnterSettled={handleSolarEnterSettled}
          className={
            fx === 'enter-solar'
              ? solarReady
                ? 'solar-stage--enter'
                : 'solar-stage--pending'
              : undefined
          }
        />
      )}

      {route.view === 'blank' ? (
        <div
          className={`page-stage ${
            fx === 'zoom-out-planet'
              ? 'page-stage--leave'
              : fx === 'enter-planet'
                ? 'page-stage--enter'
                : ''
          }`}
        >
          <BlankPage
            key={route.bodyId}
            bodyId={route.bodyId}
            isFullscreen={isFullscreen}
            onEnterFullscreen={enterFullscreen}
            onExitFullscreen={exitFullscreen}
            onBackToSolar={backFromBlank}
            onBackToLanding={backToLanding}
          />
        </div>
      ) : route.view === 'landing' ? (
        <div
          className={`page-stage relative z-10 w-full pointer-events-none ${
            fx === 'zoom-out-landing' ? 'page-stage--leave' : ''
          }`}
        >
        {/* Top Bar (3-zone contract) */}
        <header className="fixed top-0 left-0 w-full z-50 bg-[#03050c]/85 border-b border-white/[0.06] pointer-events-auto">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8 h-[72px] flex items-center justify-between gap-8">
            <a
              href="#hero"
              className="inline-flex items-center gap-2.5 text-slate-50 font-bold text-lg tracking-tight whitespace-nowrap shrink-0"
            >
              <svg
                className="w-3.5 h-3.5 fill-emerald-400"
                viewBox="0 0 100 100"
                aria-hidden="true"
              >
                <polygon points="50,12 90,85 10,85" />
              </svg>
              <span>Ascend</span>
            </a>

            <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-white/70">
              <a
                href="#features"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Biodata
              </a>
              <a
                href="#solutions"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Profil
              </a>
              <button
                type="button"
                onClick={openSolarSystem}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Learning
              </button>
              <a
                href="#cta"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Arsip
              </a>
            </nav>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={isFullscreen ? exitFullscreen : enterFullscreen}
                aria-label={
                  isFullscreen
                    ? 'Keluar dari mode layar penuh'
                    : 'Masuk ke mode layar penuh'
                }
                aria-pressed={isFullscreen}
                title={
                  isFullscreen
                    ? 'Keluar dari layar penuh (Esc)'
                    : 'Layar penuh: tampilkan halaman tanpa elemen browser'
                }
                className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 rounded-full border text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  isFullscreen
                    ? 'bg-emerald-400 border-emerald-300 text-emerald-950 hover:bg-emerald-300'
                    : 'bg-white/[0.08] border-white/15 text-white hover:bg-white/[0.15] hover:border-white/30'
                }`}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
                </span>
              </button>

              <button
                type="button"
                onClick={openSolarSystem}
                className="px-4 py-2 rounded-full bg-white/[0.08] border border-white/15 text-white text-sm font-semibold hover:bg-white/[0.15] hover:border-white/30 transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Solar System
              </button>
            </div>
          </div>
        </header>

        {/* Hero Section */}
        <section
          id="hero"
          className="min-h-screen flex flex-col items-center justify-start pt-36 md:pt-40 text-center relative"
        >
          <div className="max-w-[1240px] mx-auto px-6 md:px-8">
            <h1
              className="text-4xl sm:text-6xl md:text-[4.6rem] font-extrabold leading-[1.06] tracking-[-0.035em] mb-6 max-w-4xl mx-auto"
              style={{ textWrap: 'balance' }}
            >
              Me N My Milestone,
              <br />
              <span className="bg-gradient-to-br from-emerald-300 to-emerald-500 bg-clip-text text-transparent">
                Riffat Zaki Arrabani
              </span>
            </h1>

            <p className="text-base md:text-lg text-slate-100/75 max-w-[600px] mx-auto mb-10 leading-relaxed">
             
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-16">
              <button
                type="button"
                onClick={openSolarSystem}
                className="pointer-events-auto w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-500 text-emerald-950 font-bold text-sm shadow-[0_0_28px_rgba(52,211,153,0.4)] hover:shadow-[0_0_40px_rgba(52,211,153,0.65)] hover:-translate-y-0.5 transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
              >
                <span>Mulai Belajar</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="h-[36vh] w-full" aria-hidden="true" />
        </section>

        {/* Trusted Teams Strip */}
        <section className="py-16 md:py-20 text-center">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8">
            <p className="type-label-quiet text-white/50 mb-8">
            
            </p>
            <div className="flex items-center justify-center gap-8 md:gap-14 flex-wrap">
              {TRUSTED_TEAMS.map((team) => (
                <span
                  key={team}
                  className="text-xl font-bold text-white/35 hover:text-white/85 transition-colors"
                >
                  {team}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Platform & Feature Grid */}
        <section id="features" className="min-h-screen py-24 md:py-32">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] gap-12 items-start">
              <div>
                <p className="type-label text-emerald-300 mb-3">
             Kelas
                </p>
                <h2
                  className="text-3xl md:text-5xl font-extrabold leading-[1.12] tracking-tight mb-5 max-w-xl"
                  style={{ textWrap: 'balance' }}
                >
                  Identitas Kelas & Biodata
                </h2>
                <p className="text-base md:text-lg text-slate-100/70 max-w-xl leading-relaxed">
                  Biodata
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {FEATURE_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={openSolarSystem}
                      className="pointer-events-auto text-left bg-[#0d1424]/80 border border-white/10 rounded-2xl p-7 hover:border-emerald-400/45 hover:-translate-y-1 transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-400"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-400/25 flex items-center justify-center text-emerald-300 mb-5">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h3 className="text-lg font-bold text-white mb-2">{card.title}</h3>
                      <p className="text-sm text-slate-100/65 leading-relaxed">
                        {card.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Momentum & Funnel Section */}
        <section id="solutions" className="min-h-screen py-24 md:py-32 flex items-center">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8 w-full">
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-12 lg:gap-16 items-center">
              <div className="pointer-events-auto bg-[#0d1424]/85 border border-white/10 rounded-2xl p-4 sm:p-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.8)]">
                <div className="overflow-hidden rounded-xl border border-white/10 bg-slate-950">
                  <img
                    src="./assets/aistudio/1795819091127_abb4ab29.jpg"
                    alt="Riffat Zaki Arrabani"
                    referrerPolicy="no-referrer"
                    className="w-full aspect-[16/10] object-cover object-[50%_25%] block"
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-5 px-1">
                  <div>
                    <p className="type-label text-emerald-300 mb-1">
                      Me N My Milestone
                    </p>
                    <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                      Riffat Zaki Arrabani
                    </h2>
                    <p className="text-xs text-white/60 mt-0.5">
                      Kelas 9D · Bandung
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={openSolarSystem}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-500 text-emerald-950 font-bold text-sm shadow-[0_0_28px_rgba(52,211,153,0.4)] hover:shadow-[0_0_40px_rgba(52,211,153,0.65)] hover:-translate-y-0.5 transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
                  >
                    <span>Buka Solar System</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Social Media Logos Card */}
              <div className="pointer-events-auto text-left w-full bg-[#0d1424]/85 border border-white/10 rounded-2xl p-6 sm:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.8)]">
                <div className="mb-6">
                  <p className="type-label text-emerald-300 mb-1">
                    Social Media
                  </p>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                    TikTok, Instagram &amp; YouTube
                  </h2>
                </div>

                <div className="grid grid-cols-3 gap-4 sm:gap-6 py-2">
                  {SOCIAL_LOGOS.map((logo) => (
                    <div
                      key={logo.name}
                      className="flex flex-col items-center text-center"
                    >
                      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center">
                        <img
                          src={logo.src}
                          alt={logo.name}
                          referrerPolicy="no-referrer"
                          className={`w-full h-full ${logo.fitClass}`}
                        />
                      </div>
                      <span className="text-sm font-bold text-white mt-3">
                        {logo.name}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-6 pt-5 border-t border-white/[0.08] flex items-center justify-between gap-4 text-xs text-white/60">
                  <span>Riffat Zaki Arrabani</span>
                  <span className="type-meta text-emerald-300">Kelas 9D</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA Card */}
        <section id="cta" className="min-h-[85vh] flex items-center py-24">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8 w-full flex justify-start">
            <div className="pointer-events-auto bg-[#0d1424]/85 border border-white/12 rounded-3xl p-10 md:p-14 max-w-[680px] w-full text-center shadow-[0_30px_70px_-15px_rgba(0,0,0,0.85)]">
              <p className="type-label text-emerald-300 mb-3">
                Me N My Milestone
              </p>
              <h2
                className="text-3xl md:text-5xl font-extrabold leading-[1.1] tracking-tight mb-5"
                style={{ textWrap: 'balance' }}
              >
                Jelajahi Semua Mata Pelajaran
              </h2>
              <p className="text-base text-slate-100/70 leading-relaxed mb-9 max-w-lg mx-auto">
                Pilih planet atau matahari di Solar System untuk melihat, membaca, dan menambahkan tugas Kelas 9D.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={openSolarSystem}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-500 text-emerald-950 font-bold text-sm shadow-[0_0_28px_rgba(52,211,153,0.4)] hover:shadow-[0_0_40px_rgba(52,211,153,0.65)] hover:-translate-y-0.5 transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
                >
                  <span>Buka Solar System</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="relative z-20 border-t border-white/[0.06] bg-[#010206]/90 py-10">
          <div className="max-w-[1240px] mx-auto px-6 md:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
            <a
              href="#hero"
              className="pointer-events-auto inline-flex items-center gap-2.5 text-slate-50 font-bold text-lg tracking-tight whitespace-nowrap shrink-0"
            >
              <svg
                className="w-3.5 h-3.5 fill-emerald-400"
                viewBox="0 0 100 100"
                aria-hidden="true"
              >
                <polygon points="50,12 90,85 10,85" />
              </svg>
              <span>Ascend</span>
            </a>

            <div className="text-xs text-slate-500">
              © 2026 Ascend Technologies. All rights reserved.
            </div>
          </div>
        </footer>
      </div>
      ) : null}

      {fx !== 'idle' && (
        <div
          className="fixed inset-0 z-[900]"
          aria-hidden="true"
          data-transition-overlay={fx}
        />
      )}
    </div>
  );
}
