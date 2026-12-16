import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { UnclaimedNewsItem } from '../types';

interface AdminUnclaimedNewsPanelProps {
  onSessionExpired: () => void;
  initialItems?: UnclaimedNewsItem[];
  onItemsUpdated?: (items: UnclaimedNewsItem[]) => void;
}

const safeUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : '');

export const AdminUnclaimedNewsPanel: React.FC<AdminUnclaimedNewsPanelProps> = ({
  onSessionExpired,
  initialItems = [],
  onItemsUpdated,
}) => {
  const [items, setItems] = useState<UnclaimedNewsItem[]>(initialItems);
  const [loading, setLoading] = useState(initialItems.length === 0);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [search, setSearch] = useState('');

  // Selected item & editable report builder state
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedEvIds, setSelectedEvIds] = useState<string[]>([]);
  const [verdict, setVerdict] = useState<'marked_claim' | 'marked_authentic'>('marked_claim');
  const [reportTitle, setReportTitle] = useState('');
  const [reportSummary, setReportSummary] = useState('');
  const [reportBody, setReportBody] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const loadItems = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/review-queue/items', { credentials: 'include' });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || 'Could not load unclaimed news queue.');
        return;
      }
      const next = Array.isArray(data.items) ? data.items : [];
      setItems(next);
      onItemsUpdated?.(next);
    } catch {
      setError('Unable to reach backend review queue.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadItems();
  }, []);

  const activeItem = items.find((i) => i.id === activeId) || null;

  const openInspector = (item: UnclaimedNewsItem) => {
    setActiveId(item.id);
    setFeedback('');
    setError('');
    const preSelected = item.admin_report?.selected_evidence_ids?.length
      ? item.admin_report.selected_evidence_ids
      : item.evidences.map((e) => e.id);
    setSelectedEvIds(preSelected);

    const nextVerdict: 'marked_claim' | 'marked_authentic' =
      item.status === 'marked_authentic'
        ? 'marked_authentic'
        : item.vote_counts.authentic > item.vote_counts.claim
        ? 'marked_authentic'
        : 'marked_claim';
    setVerdict(nextVerdict);

    if (item.admin_report) {
      setReportTitle(item.admin_report.title);
      setReportSummary(item.admin_report.summary);
      setReportBody(item.admin_report.body);
    } else {
      setReportTitle('');
      setReportSummary('');
      setReportBody('');
    }
  };

  const toggleEvidence = (evId: string) => {
    setSelectedEvIds((prev) =>
      prev.includes(evId) ? prev.filter((x) => x !== evId) : [...prev, evId],
    );
  };

  const handleGenerateDraft = async () => {
    if (!activeItem) return;
    setError('');
    setDrafting(true);
    try {
      const res = await fetch(
        `/api/admin/review-queue/items/${encodeURIComponent(activeItem.id)}/draft-report`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            selected_evidence_ids: selectedEvIds,
            verdict,
          }),
        },
      );
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || 'Could not generate report draft.');
        return;
      }
      if (data.draft) {
        setReportTitle(data.draft.report_title || '');
        setReportSummary(data.draft.report_summary || '');
        setReportBody(data.draft.report_body || '');
        if (Array.isArray(data.draft.selected_evidence_ids)) {
          setSelectedEvIds(data.draft.selected_evidence_ids);
        }
      }
    } catch {
      setError('Unable to reach backend to generate report draft.');
    } finally {
      setDrafting(false);
    }
  };

  const handlePublishReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem) return;
    setError('');
    setFeedback('');
    if (reportTitle.trim().length < 4 || reportSummary.trim().length < 8 || reportBody.trim().length < 12) {
      setError('Generate or enter a report title, executive summary, and body before publishing.');
      return;
    }
    setPublishing(true);
    try {
      const res = await fetch(
        `/api/admin/review-queue/items/${encodeURIComponent(activeItem.id)}/finalize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            verdict,
            selected_evidence_ids: selectedEvIds,
            report_title: reportTitle.trim(),
            report_summary: reportSummary.trim(),
            report_body: reportBody.trim(),
          }),
        },
      );
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || 'Could not publish verdict & report.');
        return;
      }
      if (Array.isArray(data.items)) {
        setItems(data.items);
        onItemsUpdated?.(data.items);
      }
      setFeedback(
        verdict === 'marked_claim'
          ? 'Marked as Verified Claim and published report to TruthLens.'
          : 'Marked as Authentic News and published report to TruthLens.',
      );
    } catch {
      setError('Unable to reach backend to publish report.');
    } finally {
      setPublishing(false);
    }
  };

  const filtered = items.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [item.headline, item.topic, item.source, item.status]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  if (activeItem) {
    const href = safeUrl(activeItem.url);
    const vc = activeItem.vote_counts;
    return (
      <div className="space-y-4">
        <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
          <div className="bg-[#417690] text-white px-5 py-3 flex items-center justify-between gap-3">
            <h1 className="text-[16px] font-medium truncate">
              Review Unclaimed News &amp; Generate Report
            </h1>
            <button
              type="button"
              onClick={() => setActiveId(null)}
              className="text-xs text-white/90 hover:text-white underline cursor-pointer shrink-0"
            >
              Back to Unclaimed News list
            </button>
          </div>

          <div className="p-5 space-y-5 text-[13px] text-[#333333]">
            {error && (
              <div className="rounded border border-[#ba2121]/40 bg-[#ffefef] px-3 py-2 text-[#ba2121] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {feedback && (
              <div className="rounded border border-[#b5d6b5] bg-[#dfd] px-3 py-2 text-[#1d5e1d] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{feedback}</span>
              </div>
            )}

            {/* News Headline & Vote Summary */}
            <div className="p-4 rounded border border-[#e5e5e5] bg-[#fafafa] space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                <span className="px-2 py-0.5 rounded bg-[#edf5f9] border border-[#79aec8]/50 text-[#205067] font-semibold">
                  {activeItem.topic || 'Live News'}
                </span>
                <span className="text-[#666666]">{activeItem.source || 'Live Feed'}</span>
                {activeItem.status === 'marked_claim' ? (
                  <span className="px-2 py-0.5 rounded bg-[#ffefef] text-[#ba2121] font-semibold">
                    Marked as Claim
                  </span>
                ) : activeItem.status === 'marked_authentic' ? (
                  <span className="px-2 py-0.5 rounded bg-[#e7f7e7] text-[#1d5e1d] font-semibold">
                    Marked Authentic
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-[#fff8dc] text-[#8a6d00] font-semibold">
                    Pending Admin Review
                  </span>
                )}
              </div>

              <h2 className="text-[16px] font-semibold text-[#111111] leading-snug">
                {activeItem.headline}
              </h2>

              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-[#417690] hover:underline"
                >
                  <span>Open original URL</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}

              <div className="pt-2 flex flex-wrap gap-3 text-[12px] font-medium">
                <span className="px-2.5 py-1 rounded bg-white border border-[#dddddd]">
                  Total Pro Votes: <strong>{vc.total}</strong>
                </span>
                <span className="px-2.5 py-1 rounded bg-[#ffefef] border border-[#ba2121]/30 text-[#ba2121]">
                  Vote Claim: <strong>{vc.claim}</strong>
                </span>
                <span className="px-2.5 py-1 rounded bg-[#e7f7e7] border border-[#1d5e1d]/30 text-[#1d5e1d]">
                  Vote Authentic: <strong>{vc.authentic}</strong>
                </span>
                <span className="px-2.5 py-1 rounded bg-[#fff8dc] border border-[#d6b656]/50 text-[#7a5d00]">
                  Needs Check: <strong>{vc.needs_review}</strong>
                </span>
              </div>
            </div>

            {/* Step 1: Select Submitted Journalist Evidence */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] font-semibold text-[#222222]">
                    1. Select Submitted Journalist Evidence ({activeItem.evidences.length})
                  </h3>
                  <p className="text-[12px] text-[#666666]">
                    Check one or more journalist submissions below to include them in the generated report.
                  </p>
                </div>
                {activeItem.evidences.length > 0 && (
                  <div className="flex items-center gap-2 text-[12px]">
                    <button
                      type="button"
                      onClick={() => setSelectedEvIds(activeItem.evidences.map((e) => e.id))}
                      className="text-[#417690] hover:underline cursor-pointer"
                    >
                      Select all
                    </button>
                    <span className="text-[#cccccc]">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedEvIds([])}
                      className="text-[#417690] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {activeItem.evidences.length === 0 ? (
                <div className="p-4 rounded border border-[#e5e5e5] bg-[#fafafa] text-[#666666] text-[12.5px]">
                  No journalist evidence has been submitted for this headline yet. You can still author and publish an admin report directly below.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeItem.evidences.map((ev) => {
                    const checked = selectedEvIds.includes(ev.id);
                    const evHref = safeUrl(ev.source_url);
                    return (
                      <label
                        key={ev.id}
                        className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#edf5f9] border-[#417690]'
                            : 'bg-white border-[#e2e2e2] hover:border-[#cccccc]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEvidence(ev.id)}
                          className="mt-1 cursor-pointer accent-[#417690]"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className="font-semibold text-[#111111]">{ev.author_name}</span>
                            {ev.author_badge && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#e7f3fa] text-[#205067] text-[11px] font-medium">
                                <Award className="w-3 h-3" />
                                <span>{ev.author_badge}</span>
                              </span>
                            )}
                            {ev.author_org && (
                              <span className="text-[#666666]">· {ev.author_org}</span>
                            )}
                            <span
                              className={`ml-auto px-2 py-0.5 rounded text-[11px] font-semibold ${
                                ev.stance === 'supports_claim'
                                  ? 'bg-[#ffefef] text-[#ba2121]'
                                  : ev.stance === 'supports_authentic'
                                  ? 'bg-[#e7f7e7] text-[#1d5e1d]'
                                  : 'bg-[#f0f0f0] text-[#555555]'
                              }`}
                            >
                              {ev.stance === 'supports_claim'
                                ? 'Supports Claim'
                                : ev.stance === 'supports_authentic'
                                ? 'Supports Authentic'
                                : 'Context'}
                            </span>
                          </div>
                          <p className="text-[#333333] leading-relaxed">{ev.summary}</p>
                          {evHref && (
                            <a
                              href={evHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[11.5px] text-[#417690] hover:underline"
                            >
                              <span>{evHref}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: Verdict Selection + Generate & Modify Editable Report */}
            <form onSubmit={handlePublishReport} className="space-y-4 pt-3 border-t border-[#eeeeee]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-[#222222]">2. Mark News Decision:</span>
                  <button
                    type="button"
                    onClick={() => setVerdict('marked_claim')}
                    className={`px-3 py-1.5 rounded border text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      verdict === 'marked_claim'
                        ? 'bg-[#ffefef] border-[#ba2121] text-[#ba2121]'
                        : 'bg-white border-[#cccccc] text-[#444444]'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Mark as Claim (Misinformation)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVerdict('marked_authentic')}
                    className={`px-3 py-1.5 rounded border text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      verdict === 'marked_authentic'
                        ? 'bg-[#e7f7e7] border-[#1d5e1d] text-[#1d5e1d]'
                        : 'bg-white border-[#cccccc] text-[#444444]'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Mark as Authentic News</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleGenerateDraft()}
                  disabled={drafting}
                  className="px-3.5 py-1.5 rounded bg-[#79aec8] hover:bg-[#417690] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                  <span>Generate Report from Selected Evidence ({selectedEvIds.length})</span>
                </button>
              </div>

              <div className="space-y-3 bg-[#fafafa] border border-[#e5e5e5] rounded p-4">
                <div className="space-y-1">
                  <label htmlFor="adm-rep-title" className="block text-[12px] font-semibold text-[#333333]">
                    Report Title (editable): *
                  </label>
                  <input
                    id="adm-rep-title"
                    type="text"
                    value={reportTitle}
                    onChange={(e) => setReportTitle(e.target.value)}
                    placeholder="Click 'Generate Report from Selected Evidence' or type a title…"
                    className="w-full px-3 py-2 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="adm-rep-summary" className="block text-[12px] font-semibold text-[#333333]">
                    Executive Conclusion (editable): *
                  </label>
                  <textarea
                    id="adm-rep-summary"
                    rows={2}
                    value={reportSummary}
                    onChange={(e) => setReportSummary(e.target.value)}
                    placeholder="Concise conclusion summarizing votes & selected evidence…"
                    className="w-full px-3 py-2 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="adm-rep-body" className="block text-[12px] font-semibold text-[#333333]">
                    Full Consolidated Evidence Report (modify if needed): *
                  </label>
                  <textarea
                    id="adm-rep-body"
                    rows={8}
                    value={reportBody}
                    onChange={(e) => setReportBody(e.target.value)}
                    placeholder="Consolidated evidence findings, citations, and admin reasoning…"
                    className="w-full px-3 py-2 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] font-mono leading-relaxed focus:outline-none focus:border-[#417690]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="px-4 py-2 rounded border border-[#cccccc] bg-white hover:bg-[#f2f2f2] text-[13px] text-[#333333] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="px-5 py-2 rounded bg-[#417690] hover:bg-[#205067] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {publishing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {verdict === 'marked_claim'
                      ? 'Submit Report & Mark as Claim'
                      : 'Submit Report & Mark Authentic'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[20px] font-normal text-[#333333] inline-flex items-center gap-2">
          <Scale className="w-5 h-5 text-[#417690]" />
          <span>Unclaimed News &amp; Journalist Evidence Review</span>
        </h1>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search headline, topic, status…"
            className="px-3 py-1.5 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690] w-56"
          />
          <button
            type="button"
            onClick={() => void loadItems()}
            disabled={loading}
            className="px-3 py-1.5 rounded border border-[#cccccc] bg-white hover:bg-[#f2f2f2] text-[12.5px] text-[#333333] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded border border-[#ba2121]/40 bg-[#ffefef] px-3.5 py-2.5 text-[13px] text-[#ba2121]">
          {error}
        </div>
      )}

      <div className="bg-white border border-[#e2e2e2] rounded overflow-x-auto">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead>
            <tr className="bg-[#f6f6f6] border-b border-[#e2e2e2] text-[12px] font-semibold text-[#555555] uppercase tracking-wider">
              <th className="py-2.5 px-3">Live Unclaimed News / Topic</th>
              <th className="py-2.5 px-3">Pro Votes</th>
              <th className="py-2.5 px-3">Submitted Evidence</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eeeeee]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#777777]">
                  {loading
                    ? 'Loading live unclaimed news & journalist evidence…'
                    : 'No live unclaimed news items recorded yet.'}
                </td>
              </tr>
            ) : (
              filtered.map((item, idx) => (
                <tr
                  key={item.id}
                  className={idx % 2 === 1 ? 'bg-[#fafafa] hover:bg-[#f2f7fa]' : 'bg-white hover:bg-[#f2f7fa]'}
                >
                  <td className="py-2.5 px-3 max-w-md">
                    <div className="font-semibold text-[#205067] leading-snug">{item.headline}</div>
                    <div className="text-[11.5px] text-[#666666] mt-0.5">
                      {item.topic || 'Live News'} · {item.source || 'Feed'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap text-[12px]">
                    <div className="font-semibold text-[#222222]">{item.vote_counts.total} total</div>
                    <div className="text-[11px] text-[#666666]">
                      <span className="text-[#ba2121]">{item.vote_counts.claim} Claim</span>
                      {' · '}
                      <span className="text-[#1d5e1d]">{item.vote_counts.authentic} Auth</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded bg-[#edf5f9] text-[#205067] text-[12px] font-semibold">
                      {item.evidence_count} submitted
                    </span>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {item.status === 'marked_claim' ? (
                      <span className="px-2 py-0.5 rounded bg-[#ffefef] text-[#ba2121] text-[11.5px] font-semibold">
                        Marked Claim
                      </span>
                    ) : item.status === 'marked_authentic' ? (
                      <span className="px-2 py-0.5 rounded bg-[#e7f7e7] text-[#1d5e1d] text-[11.5px] font-semibold">
                        Marked Authentic
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-[#fff8dc] text-[#8a6d00] text-[11.5px] font-medium">
                        Unclaimed
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openInspector(item)}
                      className="px-3 py-1 rounded bg-[#417690] hover:bg-[#205067] text-white text-[12px] font-medium cursor-pointer"
                    >
                      Review &amp; Report
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
