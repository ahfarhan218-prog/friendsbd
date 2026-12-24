// Dedicated Moderator Tools pages (P2, 2026-12-09).
//
// DESTINATION-GAP FIX (P1): five P1 cards pointed at /admin or
// /admin/approvals, which are protectAdmin (admin-only) — a moderator
// granted one of those tools saw its card but was bounced to /home on open.
// The registry now points those cards at /mod-tools/<key> instead, and
// this runner renders the matching dedicated page under protectStaff.
// The page itself is NOT the permission check: the runner only renders a
// tool the server-returned list contains for this caller, and every
// endpoint the tool calls enforces its own tool key server-side, so a
// moderator who guesses a URL still gets the denied state here and 403s
// from the API. /admin stays admin-only — nothing about it was opened.
//
// The runner holds no tool labels or descriptions of its own (those live
// in the server registry and in each tool's own component, which only
// renders when the server says this caller may use that tool).

import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchModTools, ModTool } from '../services/modTools';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';
import { ToolDenied, ToolLoading, ToolShell } from './modtools/common';
import { ModQueueTool, ReportDashboardTool, DuelDisputeTool, ChallengeDisputeTool } from './modtools/queueTools';
import { BannedListTool, WarningSystemTool, BulkActionTool, MemberJoinApprovalTool, OnlineMembersTool } from './modtools/userTools';
import { ContentSearchTool, WordFilterTool, ActivityLogTool, AnnouncementTool, SmileyReviewTool } from './modtools/contentTools';
import { VerifiedReviewTool, DepositApproveTool, QuizQuestionReviewTool, RpRewardApprovalTool } from './modtools/reviewTools';
import { ShoutModerationTool, BanAppealReviewTool, LiveQuizManageTool, IpDeviceLookupTool, ModActivityStatsTool, SignupAlertTool } from './modtools/taskTools';

const TOOL_COMPONENTS: Record<string, React.ComponentType> = {
  'mod-queue': ModQueueTool,
  'word-filter': WordFilterTool,
  'banned-list': BannedListTool,
  'activity-log': ActivityLogTool,
  'rp-reward-approval': RpRewardApprovalTool,
  'content-search': ContentSearchTool,
  'warning-system': WarningSystemTool,
  'bulk-action': BulkActionTool,
  'deposit-approve': DepositApproveTool,
  'verified-review': VerifiedReviewTool,
  'member-join-approval': MemberJoinApprovalTool,
  'quiz-question-review': QuizQuestionReviewTool,
  'challenge-dispute-review': ChallengeDisputeTool,
  'duel-dispute-settlement': DuelDisputeTool,
  'report-dashboard': ReportDashboardTool,
  'online-members': OnlineMembersTool,
  'announcement': AnnouncementTool,
  'smiley-review': SmileyReviewTool,
  'shout-moderation': ShoutModerationTool,
  'ban-appeal-review': BanAppealReviewTool,
  'live-quiz-manage': LiveQuizManageTool,
  'ip-device-lookup': IpDeviceLookupTool,
  'mod-activity-stats': ModActivityStatsTool,
  'signup-alert': SignupAlertTool,
};

const ModToolRunner: React.FC = () => {
  const { tool: toolKey } = useParams<{ tool: string }>();
  const navigate = useNavigate();
  const [tools, setTools] = useState<ModTool[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchModTools();
        if (!cancelled) setTools(list);
      } catch (err: any) {
        if (cancelled) return;
        if (err?.status === 403) setDenied(true);
        else setLoadError(err?.message || 'Could not load Moderator Tools.');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (denied) {
    return (
      <ToolShell title="Moderator Tools" subtitle="The tools you have permission to use — nothing else is listed here.">
        <ToolDenied />
      </ToolShell>
    );
  }

  if (loadError) {
    return (
      <ToolShell title="Moderator Tools" subtitle="The tools you have permission to use — nothing else is listed here.">
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-6 shadow-sm text-center">
          <p className="text-sm font-bold text-slate-700">{loadError}</p>
          <button onClick={() => window.location.reload()} className="mt-5 px-5 py-3 rounded-xl bg-blue-600 text-white font-black text-sm min-h-[48px]">Try Again</button>
        </div>
      </ToolShell>
    );
  }

  if (tools === null) {
    return (
      <ToolShell title="Moderator Tools" subtitle="The tools you have permission to use — nothing else is listed here.">
        <ToolLoading label="LOADING TOOL..." />
      </ToolShell>
    );
  }

  const permitted = (QUIZ_SYSTEM_HIDDEN && (toolKey === 'quiz-question-review' || toolKey === 'live-quiz-manage')) ? undefined : tools.find((t) => t.key === toolKey);
  if (!permitted) {
    return (
      <ToolShell title="Moderator Tools" subtitle="The tools you have permission to use — nothing else is listed here.">
        <ToolDenied />
      </ToolShell>
    );
  }

  const Component = TOOL_COMPONENTS[toolKey || ''];
  if (!Component) {
    return (
      <ToolShell title="Moderator Tools" subtitle="The tools you have permission to use — nothing else is listed here.">
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-6 shadow-sm text-center">
          <p className="text-sm font-bold text-slate-600">This tool is not available yet.</p>
          <button onClick={() => navigate('/mod-tools')} className="mt-5 px-5 py-3 rounded-xl bg-blue-600 text-white font-black text-sm min-h-[48px]">Back to Moderator Tools</button>
        </div>
      </ToolShell>
    );
  }

  return <Component />;
};

export default ModToolRunner;
