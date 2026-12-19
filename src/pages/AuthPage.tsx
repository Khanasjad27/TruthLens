import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Building2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Upload,
  X,
} from 'lucide-react';
import type { AuthUser, MainAppPage } from '../types';
import { TruthLensEyeMark } from '../components/GlassIcons3D';
import { LanguageDropdown } from '../components/LanguageDropdown';
import { useLanguage } from '../context/LanguageContext';

interface AuthPageProps {
  initialError?: string;
  onAuthenticated: (user: AuthUser, expiresAt?: number | null) => void;
  onNavigate: (page: MainAppPage) => void;
}

const GoogleGIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3.01c-1.08.72-2.46 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28V6.61H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4-3.11Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.27 6.61l4 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
    />
  </svg>
);

async function compressIdCardImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WEBP).');
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
  if (rawUrl.length <= 280_000) {
    return rawUrl;
  }
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxEdge = 760;
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not process the uploaded image.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('Unsupported image format.'));
    img.src = rawUrl;
  });
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialError = '',
  onAuthenticated,
  onNavigate,
}) => {
  const { tr } = useLanguage();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [organization, setOrganization] = useState('');
  const [profession, setProfession] = useState('');
  const [location, setLocation] = useState('');
  const [isJournalist, setIsJournalist] = useState(false);
  const [idCardPhoto, setIdCardPhoto] = useState('');
  const [idCardFileName, setIdCardFileName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState(initialError);

  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  useEffect(() => {
    fetch('/api/auth/config', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.google_enabled === 'boolean') {
          setGoogleEnabled(data.google_enabled);
        }
      })
      .catch(() => setGoogleEnabled(false));
  }, []);

  const switchMode = (nextMode: 'signin' | 'register') => {
    setMode(nextMode);
    setError('');
  };

  const handleIdCardChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const encoded = await compressIdCardImage(file);
      setIdCardPhoto(encoded);
      setIdCardFileName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Could not load ID card photo.'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError(tr('Enter your email address and password.'));
      return;
    }

    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError(tr('Please enter your full name (at least 2 characters).'));
        return;
      }
      if (isJournalist) {
        if (!idCardPhoto) {
          setError(tr('Please upload your ID card photo.'));
          return;
        }
        if (phoneNumber.trim().length < 7) {
          setError(tr('Please enter a valid phone number.'));
          return;
        }
        if (location.trim().length < 2) {
          setError(tr('Please enter your location (city or state).'));
          return;
        }
        if (profession.trim().length < 2) {
          setError(tr('Please enter your profession (e.g. Investigative Reporter).'));
          return;
        }
        if (organization.trim().length < 2) {
          setError(tr('Please enter your workplace or organization.'));
          return;
        }
      }
      if (password.length < 8) {
        setError(tr('Password must be at least 8 characters long.'));
        return;
      }
      if (password !== confirmPassword) {
        setError(tr('Passwords do not match.'));
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? {
              name: name.trim(),
              email: cleanEmail,
              password,
              is_journalist: isJournalist,
              id_card_photo: isJournalist ? idCardPhoto : '',
              phone_number: isJournalist ? phoneNumber.trim() : '',
              location: isJournalist ? location.trim() : '',
              profession: isJournalist ? profession.trim() : '',
              organization: isJournalist ? organization.trim() : '',
            }
          : { email: cleanEmail, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || data?.error || tr('Unable to complete request. Please try again.'));
        return;
      }
      if (data?.user) {
        onAuthenticated(data.user as AuthUser, typeof data.expires_at === 'number' ? data.expires_at : null);
      }
    } catch {
      setError(tr('Unable to reach the authentication server. Please verify the backend is running.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleContinue = () => {
    setError('');
    window.location.href = '/api/auth/google/start';
  };

  return (
    <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] relative overflow-x-hidden flex flex-col">
      {/* Subtle sculpted horizon wave curves matching landing theme */}
      <div
        className="ln-wave pointer-events-none absolute inset-x-0 top-[220px] h-[420px] overflow-hidden opacity-75"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 1440 420"
          preserveAspectRatio="none"
          className="w-full h-full"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M-60,310 C220,165 560,210 880,145 C1150,90 1320,175 1500,115 L1500,420 L-60,420 Z"
            fill="var(--ln-wave-a)"
            opacity="0.7"
          />
          <path
            d="M-60,360 C310,235 660,295 1020,215 C1240,165 1380,220 1500,185 L1500,420 L-60,420 Z"
            fill="var(--ln-wave-b)"
            opacity="0.7"
          />
        </svg>
      </div>

      {/* Minimal Top Bar */}
      <header className="relative z-20 w-full border-b border-[var(--ln-line)] bg-[var(--ln-bar)] backdrop-blur-md">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--ln-body)] hover:text-[var(--ln-heading)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{tr('Back to home')}</span>
            </button>
            <span className="h-4 w-px bg-[var(--ln-line)] hidden sm:inline-block" />
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="hidden sm:flex items-center gap-2 cursor-pointer focus:outline-none"
            >
              <TruthLensEyeMark className="w-7 h-7 shrink-0" />
              <span className="text-[17px] font-bold tracking-tight text-[var(--ln-heading)]">
                Truth<span className="text-[var(--ln-accent)]">Lens</span>
              </span>
            </button>
          </div>
          <LanguageDropdown variant="hero" />
        </div>
      </header>

      {/* Main Centered Auth Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-[440px]">
          <div className="hero-glass-card rounded-2xl p-6 sm:p-8 border border-[var(--ln-line-strong)]">
            <div className="space-y-6">
                {/* Brand & Heading */}
                <div className="text-center space-y-2">
                  <div className="inline-flex items-center justify-center gap-2 mb-1 sm:hidden">
                    <TruthLensEyeMark className="w-7 h-7" />
                    <span className="text-[18px] font-bold tracking-tight text-[var(--ln-heading)]">
                      Truth<span className="text-[var(--ln-accent)]">Lens</span>
                    </span>
                  </div>
                  <h1 className="text-[22px] sm:text-[24px] font-bold tracking-tight text-[var(--ln-heading)]">
                    {mode === 'signin' ? tr('Sign in to TruthLens') : tr('Create your account')}
                  </h1>
                  <p className="text-[13.5px] text-[var(--ln-body)] leading-relaxed">
                    {mode === 'signin'
                      ? tr('Access live claim verification, evidence review, and investigation tools.')
                      : tr('Register to manage claims, review evidence, and track breaking stories.')}
                  </p>
                </div>

                {/* Segmented Mode Tabs */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--ln-panel)] border border-[var(--ln-line)]">
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className={`py-2 rounded-lg text-[13.5px] font-semibold transition-all cursor-pointer ${
                      mode === 'signin'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--ln-body)] hover:text-[var(--ln-heading)]'
                    }`}
                  >
                    {tr('Sign in')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`py-2 rounded-lg text-[13.5px] font-semibold transition-all cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--ln-body)] hover:text-[var(--ln-heading)]'
                    }`}
                  >
                    {tr('Create account')}
                  </button>
                </div>

                {/* Error Alert */}
                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-700 dark:text-rose-300 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{error}</span>
                  </div>
                )}

                {/* Google OAuth Button */}
                <div>
                  <button
                    type="button"
                    onClick={handleGoogleContinue}
                    className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-50 text-[#0B1924] border border-slate-300 font-semibold text-[14px] inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
                  >
                    <GoogleGIcon className="w-4 h-4 shrink-0" />
                    <span>{tr('Continue with Google')}</span>
                  </button>
                  {googleEnabled === false && (
                    <p className="mt-1.5 text-[11.5px] text-[var(--ln-muted)] text-center">
                      {tr('Google Sign-In activates once GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are added to .env.')}
                    </p>
                  )}
                </div>

                {/* Divider */}
                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-[var(--ln-line)]" />
                  <span className="mx-3 text-[11.5px] text-[var(--ln-muted)]">
                    {tr('or continue with email')}
                  </span>
                  <div className="flex-grow border-t border-[var(--ln-line)]" />
                </div>

                {/* Local Sign In / Registration Form */}
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                  {mode === 'register' && (
                    <>
                      <div className="space-y-1.5">
                        <label htmlFor="auth-name" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                          {tr('Full name')}
                        </label>
                        <input
                          id="auth-name"
                          type="text"
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={tr('First name Middle name Last name')}
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                        />
                      </div>

                      {/* Journalist Verification Toggle */}
                      <div className="rounded-xl border border-[var(--ln-line-strong)] bg-[var(--ln-panel)] p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-[var(--ln-heading)] flex items-center gap-1.5">
                              <BadgeCheck className="w-4 h-4 text-[var(--ln-accent)] shrink-0" />
                              <span>{tr('Register as a Journalist')}</span>
                            </div>
                            <p className="text-[11.5px] text-[var(--ln-muted)] mt-0.5">
                              {isJournalist
                                ? tr('Grants Professional Journalist access right away; credentials also go to Admin for profession badge approval.')
                                : tr('Default account grants immediate General Citizen access.')}
                            </p>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={isJournalist}
                            aria-label="Register as a journalist"
                            onClick={() => {
                              setIsJournalist((prev) => !prev);
                              setError('');
                            }}
                            className={`relative w-12 h-6 rounded-full border transition-colors cursor-pointer flex items-center px-1 shrink-0 ${
                              isJournalist
                                ? 'bg-[var(--accent-primary)]/25 border-[var(--accent-primary)] justify-end'
                                : 'bg-black/20 border-[var(--ln-line-strong)] justify-start'
                            }`}
                          >
                            <span
                              className={`w-4 h-4 rounded-full transition-colors ${
                                isJournalist ? 'bg-[var(--accent-primary)]' : 'bg-[var(--ln-muted)]'
                              }`}
                            />
                          </button>
                        </div>

                        {isJournalist && (
                          <div className="pt-3 border-t border-[var(--ln-line)] space-y-3.5">
                            {/* 1. ID Card Photo Upload */}
                            <div className="space-y-1.5">
                              <label htmlFor="auth-id-photo" className="block text-[12px] font-medium text-[var(--ln-strong)]">
                                {tr('ID Card Photo')} *
                              </label>
                              {idCardPhoto ? (
                                <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <img
                                      src={idCardPhoto}
                                      alt="Uploaded ID card"
                                      className="w-12 h-9 rounded object-cover border border-[var(--ln-line-strong)] shrink-0"
                                    />
                                    <div className="min-w-0">
                                      <div className="text-[12.5px] font-medium text-[var(--ln-heading)] truncate">
                                        {idCardFileName || tr('ID card uploaded')}
                                      </div>
                                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                        {tr('Attached for admin review')}
                                      </div>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIdCardPhoto('');
                                      setIdCardFileName('');
                                    }}
                                    className="p-1 text-[var(--ln-muted)] hover:text-rose-400 cursor-pointer"
                                    aria-label="Remove ID card photo"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <label
                                  htmlFor="auth-id-photo"
                                  className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-lg border border-dashed border-[var(--ln-line-strong)] hover:border-[var(--accent-primary)] text-[13px] text-[var(--ln-body)] hover:text-[var(--ln-heading)] cursor-pointer transition-colors"
                                >
                                  <Upload className="w-4 h-4 text-[var(--ln-accent)]" />
                                  <span>{tr('Upload Press / Workplace ID card photo')}</span>
                                  <input
                                    id="auth-id-photo"
                                    type="file"
                                    accept="image/*"
                                    onChange={handleIdCardChange}
                                    className="sr-only"
                                  />
                                </label>
                              )}
                            </div>

                            {/* 2 & 3. Phone Number + Location */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label htmlFor="auth-phone" className="block text-[12px] font-medium text-[var(--ln-strong)]">
                                  {tr('Phone Number')} *
                                </label>
                                <div className="relative">
                                  <input
                                    id="auth-phone"
                                    type="tel"
                                    value={phoneNumber}
                                    onChange={(e) => setPhoneNumber(e.target.value)}
                                    placeholder="+91 98765 43210"
                                    className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <Phone className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <label htmlFor="auth-location" className="block text-[12px] font-medium text-[var(--ln-strong)]">
                                  {tr('Location')} *
                                </label>
                                <div className="relative">
                                  <input
                                    id="auth-location"
                                    type="text"
                                    value={location}
                                    onChange={(e) => setLocation(e.target.value)}
                                    placeholder={tr('e.g. Mumbai, Maharashtra')}
                                    className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <MapPin className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                </div>
                              </div>
                            </div>

                            {/* 4 & 5. Profession + Workplace / Organization */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <label htmlFor="auth-profession" className="block text-[12px] font-medium text-[var(--ln-strong)]">
                                  {tr('Profession')} *
                                </label>
                                <div className="relative">
                                  <input
                                    id="auth-profession"
                                    type="text"
                                    value={profession}
                                    onChange={(e) => setProfession(e.target.value)}
                                    placeholder={tr('e.g. Investigative Reporter')}
                                    className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <Briefcase className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <label htmlFor="auth-org" className="block text-[12px] font-medium text-[var(--ln-strong)]">
                                  {tr('Workplace or Organization')} *
                                </label>
                                <div className="relative">
                                  <input
                                    id="auth-org"
                                    type="text"
                                    value={organization}
                                    onChange={(e) => setOrganization(e.target.value)}
                                    placeholder={tr('e.g. PTI / News Desk')}
                                    className="w-full px-3 py-2 pl-9 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[13.5px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <Building2 className="w-3.5 h-3.5 text-[var(--ln-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="auth-email" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                      {tr('Email address')}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@organization.org"
                        className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                      />
                      <Mail className="w-4 h-4 text-[var(--ln-muted)] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="auth-password" className="block text-[12.5px] font-medium text-[var(--ln-strong)]">
                      {tr('Password')}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? tr('At least 8 characters') : tr('Enter your password')}
                        className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? tr('Hide password') : tr('Show password')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--ln-muted)] hover:text-[var(--ln-heading)] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {mode === 'register' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-confirm-password"
                        className="block text-[12.5px] font-medium text-[var(--ln-strong)]"
                      >
                        {tr('Confirm password')}
                      </label>
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={tr('Re-enter your password')}
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--ln-panel)] border border-[var(--ln-line-strong)] text-[14px] text-[var(--ln-heading)] placeholder:text-[var(--ln-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-[var(--accent-fg)] font-semibold text-[14.5px] inline-flex items-center justify-center gap-2 shadow-[0_10px_28px_-6px_rgba(var(--accent-rgb),0.4)] transition-all cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{mode === 'signin' ? tr('Signing in...') : tr('Creating account...')}</span>
                      </>
                    ) : (
                      <>
                        <span>{mode === 'signin' ? tr('Sign in') : tr('Create account')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Bottom Switch Link */}
                <p className="text-center text-[13px] text-[var(--ln-body)]">
                  {mode === 'signin' ? (
                    <>
                      {tr("Don't have an account?")}{' '}
                      <button
                        type="button"
                        onClick={() => switchMode('register')}
                        className="text-[var(--ln-accent)] font-semibold hover:underline cursor-pointer"
                      >
                        {tr('Create one')}
                      </button>
                    </>
                  ) : (
                    <>
                      {tr('Already have an account?')}{' '}
                      <button
                        type="button"
                        onClick={() => switchMode('signin')}
                        className="text-[var(--ln-accent)] font-semibold hover:underline cursor-pointer"
                      >
                        {tr('Sign in')}
                      </button>
                    </>
                  )}
                </p>

                {mode === 'signin' && (
                  <div className="rounded-xl border border-[#14E6B8]/30 bg-[#14E6B8]/8 px-3.5 py-2.5 text-[12px] text-[var(--ln-body)] flex items-start gap-2.5">
                    <BadgeCheck className="w-4 h-4 text-[var(--ln-accent)] shrink-0 mt-0.5" />
                    <div className="leading-snug">
                      <span className="font-semibold text-[var(--ln-heading)]">{tr('Note:')} </span>
                      {tr('To register as a journalist, click')}{' '}
                      <button
                        type="button"
                        onClick={() => {
                          switchMode('register');
                          setIsJournalist(true);
                        }}
                        className="font-semibold text-[var(--ln-accent)] hover:underline cursor-pointer"
                      >
                        {tr('Create account')}
                      </button>{' '}
                      {tr('and continue registration with the "Register as a Journalist" option enabled.')}
                    </div>
                  </div>
                )}
              </div>
          </div>
        </div>
      </main>
    </div>
  );
};
