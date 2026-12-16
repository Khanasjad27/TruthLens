import React from 'react';
import {
  ArrowRight,
  Play,
  Crosshair,
  Share2,
  BarChart3,
  Layers,
} from 'lucide-react';
import { MainAppPage, type AuthUser } from '../types';
import { FeedNavbar } from '../components/FeedNavbar';
import { Globe3D } from '../components/Globe3D';
import { GlassLayers3D, GlassNetwork3D, GlassShield3D } from '../components/GlassIcons3D';
import { MethodologyWorkflow } from '../components/MethodologyWorkflow';
import { useLanguage } from '../context/LanguageContext';

interface HomePageProps {
  setPage: (page: MainAppPage) => void;
  onOpenIngestModal?: () => void;
  backendOnline?: boolean;
  claimsCount?: number;
  evidenceCount?: number;
  currentUser?: AuthUser | null;
}

export const HomePage: React.FC<HomePageProps> = ({
  setPage,
  currentUser = null,
}) => {
  const { tr } = useLanguage();
  const globeWrapRef = React.useRef<HTMLDivElement | null>(null);
  const brandWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [introPhase, setIntroPhase] = React.useState<'intro' | 'moving' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done';
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || window.scrollY > 80) {
      return 'done';
    }
    return 'intro';
  });
  const [introOffsets, setIntroOffsets] = React.useState<{
    ready: boolean;
    globeTransform: string;
    brandTransform: string;
  }>({
    ready: false,
    globeTransform: 'translate3d(0px, 0px, 0px) scale(1)',
    brandTransform: 'translate3d(0px, 0px, 0px) scale(1)',
  });

  React.useLayoutEffect(() => {
    if (introPhase !== 'intro') return;
    const globeEl = globeWrapRef.current;
    const brandEl = brandWrapRef.current;
    if (!globeEl || !brandEl) {
      setIntroPhase('done');
      return;
    }

    const globeRect = globeEl.getBoundingClientRect();
    const brandRect = brandEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const targetGlobeCenterY = vh / 2 - Math.min(36, vh * 0.055);
    const globeDx = Math.round(vw / 2 - (globeRect.left + globeRect.width / 2));
    const globeDy = Math.round(targetGlobeCenterY - (globeRect.top + globeRect.height / 2));

    const brandScale = vw < 640 ? 1.32 : 1.52;
    const rawBrandCenterY = targetGlobeCenterY + globeRect.height * 0.46 + 18;
    const targetBrandCenterY = Math.min(vh - 44, rawBrandCenterY);
    const brandDx = Math.round(vw / 2 - (brandRect.left + brandRect.width / 2));
    const brandDy = Math.round(targetBrandCenterY - (brandRect.top + brandRect.height / 2));

    setIntroOffsets({
      ready: true,
      globeTransform: `translate3d(${globeDx}px, ${globeDy}px, 0) scale(1)`,
      brandTransform: `translate3d(${brandDx}px, ${brandDy}px, 0) scale(${brandScale})`,
    });
  }, []);

  React.useEffect(() => {
    if (introPhase === 'done') return;
    const moveTimer = window.setTimeout(() => {
      setIntroPhase('moving');
    }, 2000);
    const doneTimer = window.setTimeout(() => {
      setIntroPhase('done');
    }, 3400);
    return () => {
      window.clearTimeout(moveTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  const introHidden = introPhase === 'intro';

  const globeIntroStyle: React.CSSProperties | undefined =
    introPhase === 'done'
      ? undefined
      : introPhase === 'intro'
      ? {
          opacity: introOffsets.ready ? 1 : 0,
          transform: introOffsets.globeTransform,
          transition: 'none',
        }
      : {
          opacity: 1,
          transform: 'translate3d(0px, 0px, 0) scale(1)',
          transition: 'transform 1350ms cubic-bezier(0.16, 1, 0.3, 1)',
        };

  const brandIntroStyle: React.CSSProperties | undefined =
    introPhase === 'done'
      ? undefined
      : introPhase === 'intro'
      ? {
          opacity: introOffsets.ready ? 1 : 0,
          transform: introOffsets.brandTransform,
          transformOrigin: 'center center',
          transition: 'none',
        }
      : {
          opacity: 1,
          transform: 'translate3d(0px, 0px, 0) scale(1)',
          transformOrigin: 'center center',
          transition: 'transform 1350ms cubic-bezier(0.16, 1, 0.3, 1)',
        };

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const pipelineModules: Array<{
    id: MainAppPage;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'live_claims',
      title: 'Claim detection',
      subtitle: 'Spot misleading claims early',
      icon: <Crosshair className="w-[18px] h-[18px] text-[var(--ln-accent)]" />,
    },
    {
      id: 'investigation',
      title: 'Origin tracing',
      subtitle: 'Trace where a rumour started',
      icon: <Share2 className="w-[18px] h-[18px] text-[var(--ln-accent)]" />,
    },
    {
      id: 'spread_intelligence',
      title: 'Spread intelligence',
      subtitle: 'See how fast a story is moving',
      icon: <BarChart3 className="w-[18px] h-[18px] text-[var(--ln-accent)]" />,
    },
    {
      id: 'evidence_review',
      title: 'Evidence review',
      subtitle: 'Check sources against fact-checks',
      icon: <Layers className="w-[18px] h-[18px] text-[var(--ln-accent)]" />,
    },
  ];

  const capabilityCards: Array<{
    page: MainAppPage;
    title: string;
    description: string;
    graphic: React.ReactNode;
  }> = [
    {
      page: 'dashboard',
      title: 'Step-by-step workflow',
      description:
        'Separate stages flag suspicious claims, trace their path, and prepare sourced replies.',
      graphic: <GlassLayers3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'investigation',
      title: 'Clear reasoning',
      description:
        'See why a claim was flagged, which outlets shared it, and which records support the finding.',
      graphic: <GlassNetwork3D className="w-[74px] h-[74px] shrink-0" />,
    },
    {
      page: 'counter_narrative',
      title: 'Human review first',
      description:
        'Analysts inspect the evidence and sign off before any correction goes out.',
      graphic: <GlassShield3D className="w-[74px] h-[74px] shrink-0" />,
    },
  ];

  return (
    <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] relative overflow-x-hidden flex flex-col">
      {/* Dark sculpted horizon wave curves behind the hero and globe */}
      <div
        className={`ln-wave pointer-events-none absolute inset-x-0 top-[200px] h-[420px] overflow-hidden transition-opacity duration-700 ease-out ${
          introHidden ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 1440 420" preserveAspectRatio="none" className="w-full h-full">
          <defs>
            <linearGradient id="tlWaveDeep" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" style={{ stopColor: 'var(--ln-wave-a)' }} stopOpacity="0.35" />
              <stop offset="48%" style={{ stopColor: 'var(--ln-wave-b)' }} stopOpacity="0.88" />
              <stop offset="100%" style={{ stopColor: 'var(--ln-wave-c)' }} stopOpacity="0.65" />
            </linearGradient>
            <linearGradient id="tlWaveCrest" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#14E6B8" stopOpacity="0" />
              <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#14E6B8" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path
            d="M0,210 C290,155 510,275 840,175 C1110,95 1280,220 1440,145 L1440,420 L0,420 Z"
            fill="url(#tlWaveDeep)"
          />
          <path
            d="M0,255 C340,295 620,150 930,220 C1160,272 1320,175 1440,205"
            fill="none"
            stroke="url(#tlWaveCrest)"
            strokeWidth="1.5"
          />
          <path
            d="M0,305 C390,220 710,320 1050,245 C1240,202 1350,255 1440,225"
            fill="none"
            stroke="url(#tlWaveCrest)"
            strokeWidth="1"
            opacity="0.65"
          />
        </svg>
      </div>

      {/* Top Navigation */}
      <FeedNavbar
        onSelectPage={setPage}
        brandRef={brandWrapRef}
        brandStyle={brandIntroStyle}
        introHidden={introHidden}
      />

      <main className="relative z-10 max-w-[1320px] w-full mx-auto px-5 sm:px-8 flex-1">
        {/* Viewport 1: Exact Reference Image 1 Hero Composition */}
        <div className="min-h-[calc(100vh-76px)] flex flex-col justify-center py-6 sm:py-8">
          <section className="grid grid-cols-1 lg:grid-cols-12 items-center gap-6 lg:gap-4">
            {/* Left Typography + CTAs */}
            <div
              className={`lg:col-span-6 space-y-5 ${
                introHidden
                  ? 'opacity-0 translate-y-2 pointer-events-none'
                  : 'opacity-100 translate-y-0 transition-[opacity,transform] duration-[1100ms] ease-out'
              }`}
            >
              <h1 className="text-[42px] sm:text-[54px] xl:text-[62px] font-bold leading-[1.05] tracking-[-0.025em] text-[var(--ln-heading)]">
                {tr('See the story behind')}
                <br />
                {tr('the')} <span className="text-[var(--ln-accent)]">{tr('signal.')}</span>
              </h1>

              <p className="text-[16px] sm:text-[17.5px] leading-[1.6] text-[var(--ln-body)] max-w-[505px] font-normal">
                {tr('Follow how a rumour spreads, check the evidence behind it, and trace where it started.')}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => setPage(currentUser ? 'dashboard' : 'auth')}
                  className="px-6 py-3 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] font-semibold text-[14.5px] inline-flex items-center gap-2.5 shadow-[0_10px_28px_-6px_rgba(20,230,184,0.45)] transition-all cursor-pointer"
                >
                  <span>{tr('Explore the platform')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                

                <button
                  type="button"
                  onClick={() => scrollTo('methodology')}
                  className="px-5 py-3 rounded-lg border border-[var(--ln-line-strong)] bg-[var(--ln-chip)] hover:bg-[var(--ln-chip-hover)] text-[var(--ln-heading)] font-medium text-[14.5px] inline-flex items-center gap-2.5 backdrop-blur-md transition-all cursor-pointer"
                >
                  <span className="w-5 h-5 rounded-full bg-[var(--ln-line)] flex items-center justify-center">
                    <Play className="w-2.5 h-2.5 text-[var(--ln-accent)] fill-[var(--ln-accent)] ml-0.5" />
                  </span>
                  <span>{tr('View methodology')}</span>
                </button>
              </div>
            </div>

            {/* Right Interactive 3D Crystal Globe */}
            <div className="lg:col-span-6 flex items-center justify-center lg:justify-end relative">
              <div
                ref={globeWrapRef}
                style={globeIntroStyle}
                className={`relative flex items-center justify-center will-change-transform ${
                  introHidden ? 'pointer-events-none' : ''
                }`}
              >
                <div
                  className="pointer-events-none absolute w-[360px] h-[360px] rounded-full bg-[#14E6B8]/12 blur-[75px]"
                  aria-hidden="true"
                />
                <Globe3D revolving />
              </div>
            </div>
          </section>

          {/* 4-Column Horizontal Feature Strip */}
          <section
            aria-label="Core Intelligence Modules"
            className={`mt-6 hero-glass-card rounded-xl px-3 sm:px-5 py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--ln-line)] ${
              introHidden
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 transition-opacity duration-[1100ms] ease-out'
            }`}
          >
            {pipelineModules.map((mod) => (
              <button
                key={mod.id}
                type="button"
                onClick={() => setPage(mod.id)}
                className="group flex items-start gap-3.5 px-4 py-2 text-left rounded-lg lg:rounded-none hover:bg-[var(--ln-hover)] transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full bg-[#14E6B8]/10 border border-[#14E6B8]/30 flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-[#14E6B8]/20 transition-colors">
                  {mod.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-[14.5px] font-semibold text-[var(--ln-heading)] group-hover:text-[var(--ln-accent)] transition-colors">
                    {tr(mod.title)}
                  </div>
                  <div className="text-[12.5px] leading-snug text-[var(--ln-muted)] mt-0.5">
                    {tr(mod.subtitle)}
                  </div>
                </div>
              </button>
            ))}
          </section>

          {/* 3-Column Glass Card Row */}
          <section
            className={`mt-5 grid grid-cols-1 md:grid-cols-3 gap-5 ${
              introHidden
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 transition-opacity duration-[1100ms] ease-out'
            }`}
          >
            {capabilityCards.map((card) => (
              <button
                key={card.title}
                type="button"
                onClick={() => setPage(card.page)}
                className="group hero-glass-card rounded-xl px-6 py-5 flex items-center gap-5 text-left hover:border-[#14E6B8]/40 transition-all cursor-pointer"
              >
                {card.graphic}
                <div className="min-w-0">
                  <h2 className="text-[17px] font-semibold text-[var(--ln-heading)] group-hover:text-[var(--ln-accent)] transition-colors">
                    {tr(card.title)}
                  </h2>
                  <p className="text-[13px] leading-[1.5] text-[var(--ln-body)] mt-1.5">
                    {tr(card.description)}
                  </p>
                </div>
              </button>
            ))}
          </section>
        </div>

        <MethodologyWorkflow />
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-[var(--ln-line)] bg-[var(--ln-footer)]">
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--ln-muted)]">
          <span>TruthLens</span>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => scrollTo('methodology')}
              className="hover:text-[var(--ln-heading)] cursor-pointer"
            >
              {tr('Methodology')}
            </button>
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="hover:text-[var(--ln-accent)] cursor-pointer"
            >
              {tr('Live Claims')}
            </button>
            <button
              type="button"
              onClick={() => setPage('evidence_review')}
              className="hover:text-[var(--ln-accent)] cursor-pointer"
            >
              {tr('Evidence Corpus')}
            </button>
            <button
              type="button"
              onClick={() => setPage('admin')}
              className="hover:text-[var(--ln-accent)] cursor-pointer"
            >
              {tr('Django Admin')}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
