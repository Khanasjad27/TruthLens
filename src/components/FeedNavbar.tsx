import React from 'react';
import { ArrowRight } from 'lucide-react';
import { MainAppPage } from '../types';
import { TruthLensEyeMark } from './GlassIcons3D';
import { LanguageDropdown } from './LanguageDropdown';
import { useLanguage } from '../context/LanguageContext';

interface FeedNavbarProps {
  onSelectPage: (page: MainAppPage) => void;
  brandRef?: React.RefObject<HTMLDivElement | null>;
  brandStyle?: React.CSSProperties;
  introHidden?: boolean;
}

export const FeedNavbar: React.FC<FeedNavbarProps> = ({
  onSelectPage,
  brandRef,
  brandStyle,
  introHidden = false,
}) => {
  const { tr } = useLanguage();

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <header
      className={`sticky top-0 z-40 w-full border-b transition-[background-color,border-color,backdrop-filter] duration-[1100ms] ease-out ${
        introHidden
          ? 'border-transparent bg-transparent backdrop-blur-none'
          : 'border-[var(--ln-line)] bg-[var(--ln-bar)] backdrop-blur-md'
      }`}
    >
      <div className="max-w-[1320px] mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        {/* Left: Brand + Tagline + Methodology */}
        <div className="flex items-center min-w-0">
          <div ref={brandRef} style={brandStyle} className="shrink-0 will-change-transform">
            <button
              type="button"
              onClick={() => onSelectPage('home')}
              className="flex items-center gap-2.5 cursor-pointer focus:outline-none"
            >
              <TruthLensEyeMark className="w-8 h-8 shrink-0" />
              <span className="text-[19px] font-bold tracking-tight text-[var(--ln-heading)]">
                Truth<span className="text-[var(--ln-accent)]">Lens</span>
              </span>
            </button>
          </div>
          <nav
            aria-label="Primary"
            className={`hidden md:flex items-center min-w-0 transition-opacity duration-[1100ms] ease-out ${
              introHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <span className="hidden lg:inline-block h-5 w-px bg-[var(--ln-line)] mx-4 shrink-0" />
            <span className="hidden lg:inline-block text-[13.5px] font-normal text-[var(--ln-body)] truncate">
              {tr('Misinformation Intelligence Platform')}
            </span>
            <span className="h-5 w-px bg-[var(--ln-line)] mx-4 shrink-0" />
            <button
              type="button"
              onClick={() => scrollToSection('methodology')}
              className="px-3 py-1.5 rounded-lg text-[13.5px] font-medium text-[var(--ln-nav)] hover:text-[var(--ln-heading)] hover:bg-[var(--ln-hover)] transition-colors cursor-pointer shrink-0"
            >
              {tr('Methodology')}
            </button>
          </nav>
        </div>

        {/* Right: Language Selector + Launch CTA */}
        <div
          className={`flex items-center gap-2.5 shrink-0 transition-opacity duration-[1100ms] ease-out ${
            introHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <LanguageDropdown variant="hero" />
          <button
            type="button"
            onClick={() => onSelectPage('auth')}
            className="inline-flex items-center px-3 sm:px-4 py-2 rounded-lg text-[13.5px] font-medium text-[var(--ln-strong)] hover:text-[var(--ln-heading)] border border-[var(--ln-line-strong)] hover:border-[var(--ln-line-strong)] bg-[var(--ln-hover)] transition-colors cursor-pointer"
          >
            {tr('Sign in')}
          </button>
          <button
            type="button"
            onClick={() => onSelectPage('dashboard')}
            className="px-4.5 py-2 rounded-lg text-[13.5px] font-semibold bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] inline-flex items-center gap-1.5 shadow-[0_0_24px_-6px_rgba(20,230,184,0.45)] transition-all cursor-pointer"
          >
            <span>{tr('Get started')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
