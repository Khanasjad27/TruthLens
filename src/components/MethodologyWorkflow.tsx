import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useScroll,
  useSpring,
} from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  GitBranch,
  Layers,
  Lock,
  Pause,
  Play,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface WorkflowStep {
  step: string;
  shortTitle: string;
  title: string;
  metric: string;
  summary: string;
  inputLabel: string;
  actionLabel: string;
  outputLabel: string;
  icon: React.FC<{ className?: string }>;
}

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    step: '01',
    shortTitle: 'Detect claim',
    title: 'Claim detection and framing',
    metric: 'Severity score and confidence',
    summary:
      'Incoming RSS feeds, GDELT articles, and analyst uploads are scanned for checkable statements. The detector flags urgency cues, made-up numbers, and misattributed quotes, then picks a topic.',
    inputLabel: 'New post or link arrives from feeds or upload',
    actionLabel: 'Extracts the core statement and checks urgency or exaggeration cues',
    outputLabel: 'Tags topic, severity level, and confidence score (0.00 to 1.00)',
    icon: Crosshair,
  },
  {
    step: '02',
    shortTitle: 'Trace origin',
    title: 'Grouping variants and origin tracing',
    metric: 'Shared claim ID and timeline',
    summary:
      'Different wordings of the same rumour are matched and grouped under one claim ID. Neo4j connects each outlet sighting in order so analysts can see where the story appeared first.',
    inputLabel: 'Multiple re-worded posts circulating across outlets',
    actionLabel: 'Matches meaning to group variants under a single Neo4j claim node',
    outputLabel: 'Orders sightings by time to point to the earliest source found',
    icon: Share2,
  },
  {
    step: '03',
    shortTitle: 'Estimate spread',
    title: 'Spread risk and reach estimate',
    metric: 'Growth rate and 6-hour projection',
    summary:
      'Using early posting speed and cross-platform links, the spread model estimates how quickly a rumour is moving and projects likely reach over the next 6 hours.',
    inputLabel: 'Posting frequency and platform connections over time',
    actionLabel: 'Calculates reproduction speed and uncontained spread trajectory',
    outputLabel: 'Compares projected 6-hour reach with and without a timely correction',
    icon: BarChart3,
  },
  {
    step: '04',
    shortTitle: 'Check evidence',
    title: 'Evidence matching and refusal checks',
    metric: 'Source lookup and review gate',
    summary:
      'Semantic search pulls related reports from fact-checkers like WHO, Reuters, Snopes, and PolitiFact. If no strong match exists, TruthLens holds back instead of guessing a reply.',
    inputLabel: 'Grouped claim sent to semantic fact-check index',
    actionLabel: 'Retrieves closely matching published verification articles',
    outputLabel: 'Drafts a sourced reply for human approval, or reports an evidence gap',
    icon: Layers,
  },
];

const SAFEGUARDS = [
  {
    title: 'Audit trail',
    icon: Lock,
    description:
      'Each step records a SHA-256 linked event in Neo4j so analysts can check any claim history later with verify-chain.',
  },
  {
    title: 'No guessed answers',
    icon: ShieldCheck,
    description:
      'When search turns up too little verified evidence, TruthLens states the gap instead of inventing citations.',
  },
  {
    title: 'Clear reply format',
    icon: GitBranch,
    description:
      'Drafted replies open with verified facts, show where the rumour breaks from them, and close with a short takeaway.',
  },
];

export const MethodologyWorkflow: React.FC = () => {
  const { tr } = useLanguage();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 82%', 'center 42%'],
  });
  const lineScale = useSpring(scrollYProgress, {
    stiffness: 110,
    damping: 22,
    restDelta: 0.001,
  });

  useEffect(() => {
    if (!autoPlay) return;
    const id = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % WORKFLOW_STEPS.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, [autoPlay]);

  const active = WORKFLOW_STEPS[activeIndex];
  const ActiveIcon = active.icon;

  return (
    <section
      ref={sectionRef}
      id="methodology"
      className="pt-16 pb-20 border-t border-[var(--ln-line)] space-y-10"
    >
      {/* Scroll-triggered heading & simple intro */}
      <motion.div
        initial={{ opacity: 0, y: 22 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col md:flex-row md:items-end justify-between gap-4"
      >
        <div className="max-w-2xl space-y-3">
          <div className="text-[11px] font-mono-code uppercase tracking-[0.18em] text-[var(--ln-accent)] font-semibold">
            {tr('Methodology')}
          </div>
          <h2 className="text-3xl sm:text-[34px] font-bold tracking-tight text-[var(--ln-heading)]">
            {tr('How TruthLens checks a claim')}
          </h2>
          <p className="text-[15px] leading-relaxed text-[var(--ln-body)]">
            {tr('Click any stage below to see how one claim moves from intake to human review. Every step follows a fixed four-stage LangGraph workflow.')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAutoPlay((v) => !v)}
          className="self-start md:self-auto px-3.5 py-2 rounded-lg border border-[var(--ln-line-strong)] bg-[var(--ln-chip)] hover:bg-[var(--ln-chip-hover)] text-[13px] font-medium text-[var(--ln-heading)] inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          {autoPlay ? (
            <>
              <Pause className="w-3.5 h-3.5 text-[var(--ln-accent)]" />
              <span>{tr('Pause walkthrough')}</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 text-[var(--ln-accent)] fill-[var(--ln-accent)]" />
              <span>{tr('Play walkthrough')}</span>
            </>
          )}
        </button>
      </motion.div>

      {/* Horizontal Connected Progress Track (scroll-animated) */}
      <div className="relative hidden md:block px-8">
        <div className="h-px w-full bg-[var(--ln-line)] relative">
          <motion.div
            style={{ scaleX: lineScale, transformOrigin: 'left center' }}
            className="h-[2px] -top-[0.5px] w-full bg-[var(--accent-primary)] relative"
          />
        </div>
        <div className="grid grid-cols-4 gap-4 -mt-3 relative z-10">
          {WORKFLOW_STEPS.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const isPassed = idx < activeIndex;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => {
                  setAutoPlay(false);
                  setActiveIndex(idx);
                }}
                className="flex flex-col items-center gap-2 group cursor-pointer focus:outline-none"
              >
                <span
                  className={`w-6 h-6 rounded-full border text-[11px] font-mono-code font-semibold flex items-center justify-center transition-all ${
                    isSelected
                      ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-fg)] scale-110'
                      : isPassed
                      ? 'bg-[var(--accent-primary)]/20 border-[var(--accent-primary)]/60 text-[var(--ln-accent)]'
                      : 'bg-[var(--ln-panel)] border-[var(--ln-line-strong)] text-[var(--ln-muted)] group-hover:border-[var(--accent-primary)]/60'
                  }`}
                >
                  {item.step}
                </span>
                <span
                  className={`text-[12.5px] font-medium transition-colors ${
                    isSelected
                      ? 'text-[var(--ln-accent)]'
                      : 'text-[var(--ln-body)] group-hover:text-[var(--ln-heading)]'
                  }`}
                >
                  {tr(item.shortTitle)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Split Workflow Panel */}
      <motion.div
        initial={{ opacity: 0, y: 26 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch"
      >
        {/* Left: Interactive Stage List */}
        <div className="lg:col-span-5 flex flex-col gap-3">
          {WORKFLOW_STEPS.map((item, idx) => {
            const Icon = item.icon;
            const isActive = idx === activeIndex;
            return (
              <motion.button
                key={item.step}
                type="button"
                initial={{ opacity: 0, x: -16 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.45,
                  delay: idx * 0.07,
                  ease: [0.22, 1, 0.36, 1],
                }}
                onClick={() => {
                  setAutoPlay(false);
                  setActiveIndex(idx);
                }}
                className={`relative text-left rounded-xl p-4 border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                  isActive
                    ? 'hero-glass-card border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/10'
                    : 'hero-glass-card border-[var(--ln-line)] hover:border-[var(--ln-line-strong)]'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                      isActive
                        ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-fg)]'
                        : 'bg-[var(--accent-primary)]/10 border-[var(--accent-primary)]/25 text-[var(--ln-accent)]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-mono-code">
                      <span className={isActive ? 'text-[var(--ln-accent)] font-semibold' : 'text-[var(--ln-muted)]'}>
                        {tr('Stage')} {item.step}
                      </span>
                    </div>
                    <div className="text-[15px] font-semibold text-[var(--ln-heading)] mt-0.5">
                      {tr(item.title)}
                    </div>
                    <div className="text-[12.5px] text-[var(--ln-muted)] mt-0.5 line-clamp-1">
                      {tr(item.metric)}
                    </div>
                  </div>
                </div>
                <ChevronRight
                  className={`w-4 h-4 shrink-0 transition-transform ${
                    isActive ? 'text-[var(--ln-accent)] translate-x-0.5' : 'text-[var(--ln-muted)]'
                  }`}
                />
              </motion.button>
            );
          })}
        </div>

        {/* Right: Live Selected Stage Inspector */}
        <div className="lg:col-span-7 hero-glass-card rounded-xl p-6 sm:p-7 border border-[var(--ln-line-strong)] flex flex-col justify-between">
          <AnimatePresence mode="wait">
            <motion.div
              key={active.step}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              className="space-y-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ln-line)] pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 flex items-center justify-center text-[var(--ln-accent)] shrink-0">
                    <ActiveIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--ln-accent)] font-semibold">
                      {tr('Stage')} {active.step}
                    </div>
                    <h3 className="text-xl font-bold text-[var(--ln-heading)]">
                      {tr(active.title)}
                    </h3>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md border border-[var(--ln-line)] bg-[var(--ln-panel)] text-[11.5px] font-mono-code text-[var(--ln-muted)]">
                  {tr(active.metric)}
                </span>
              </div>

              <p className="text-[15px] leading-relaxed text-[var(--ln-body)]">
                {tr(active.summary)}
              </p>

              {/* Simple Input -> Check -> Result Strip */}
              <div className="rounded-lg border border-[var(--ln-line)] bg-[var(--ln-panel)]/50 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--ln-line)]">
                <div className="p-4 space-y-1.5">
                  <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--ln-muted)]">
                    {tr('1. Input')}
                  </div>
                  <p className="text-[13px] leading-snug text-[var(--ln-strong)]">
                    {tr(active.inputLabel)}
                  </p>
                </div>

                <div className="p-4 space-y-1.5 bg-[var(--accent-primary)]/[0.04]">
                  <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--ln-accent)]">
                    {tr('2. Check')}
                  </div>
                  <p className="text-[13px] leading-snug text-[var(--ln-heading)]">
                    {tr(active.actionLabel)}
                  </p>
                </div>

                <div className="p-4 space-y-1.5">
                  <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--ln-muted)] flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-[var(--ln-accent)]" />
                    <span>{tr('3. Result')}</span>
                  </div>
                  <p className="text-[13px] leading-snug text-[var(--ln-strong)]">
                    {tr(active.outputLabel)}
                  </p>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Bottom Step Navigation */}
          <div className="flex items-center justify-between gap-3 pt-6 mt-6 border-t border-[var(--ln-line)]">
            <span className="text-xs text-[var(--ln-muted)] font-mono-code">
              {tr('Step')} {activeIndex + 1} / {WORKFLOW_STEPS.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAutoPlay(false);
                  setActiveIndex((prev) => (prev - 1 + WORKFLOW_STEPS.length) % WORKFLOW_STEPS.length);
                }}
                className="px-3 py-1.5 rounded-lg border border-[var(--ln-line-strong)] bg-[var(--ln-chip)] hover:bg-[var(--ln-chip-hover)] text-xs font-medium text-[var(--ln-heading)] transition-colors cursor-pointer"
              >
                {tr('Previous')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoPlay(false);
                  setActiveIndex((prev) => (prev + 1) % WORKFLOW_STEPS.length);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>{tr('Next step')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Scroll-revealed Safeguards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {SAFEGUARDS.map((item, idx) => {
          const Icon = item.icon;
          return (
            <motion.div
              key={item.title}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{
                duration: 0.45,
                delay: idx * 0.08,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="hero-glass-card rounded-xl p-5 flex items-start gap-3.5"
            >
              <Icon className="w-5 h-5 text-[var(--ln-accent)] shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-[var(--ln-heading)]">
                  {tr(item.title)}
                </h4>
                <p className="text-xs leading-relaxed text-[var(--ln-muted)] mt-1">
                  {tr(item.description)}
                </p>
              </div>
            </motion.div>
          );
        })}
      </div>
    </section>
  );
};
