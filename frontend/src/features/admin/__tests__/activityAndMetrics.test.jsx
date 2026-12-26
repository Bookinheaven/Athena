import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TooltipProvider } from '@/components/ui/tooltip';
import adminService from '../../../../services/adminService.js';
import { getSessionOutcome, computeSessionMetrics } from '../utils/sessionMetrics';
import { OverviewTab } from '../tabs/OverviewTab';
import { ActivityTab } from '../tabs/ActivityTab';

describe('Admin metrics & presence system', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies abandoned sessions even when backend status is completed', () => {
    expect(getSessionOutcome({ status: 'completed', completionType: 'abandoned' })).toBe('abandoned');
    expect(getSessionOutcome({ status: 'active' })).toBe('active');
    expect(getSessionOutcome({ status: 'completed', completionType: 'completed' })).toBe('completed');
    expect(getSessionOutcome({ status: 'completed' })).toBe('completed');
  });

  it('never double-counts outcomes and sums percentages to 100%', () => {
    const sessions = [
      ...Array.from({ length: 44 }, (_, i) => ({
        id: `c-${i}`,
        status: 'completed',
        completionType: 'completed',
        totalDuration: 1500,
        focus: 4,
        timestamp: new Date().toISOString(),
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `a-${i}`,
        status: 'completed',
        completionType: 'abandoned',
        totalDuration: 600,
        focus: 2,
        timestamp: new Date().toISOString(),
      })),
    ];

    const m = computeSessionMetrics(sessions);
    expect(m.total).toBe(50);
    expect(m.completed).toBe(44);
    expect(m.abandoned).toBe(6);
    expect(m.active).toBe(0);
    expect(m.completed + m.active + m.abandoned).toBe(m.total);
    expect(Math.round(m.completedPct + m.activePct + m.abandonedPct)).toBe(100);
    expect(m.completionRate).toBe(88);
  });

  it('prefers server-side summary totals over page-1 session slice', () => {
    const m = computeSessionMetrics(
      [{ id: '1', status: 'completed', totalDuration: 1500, timestamp: new Date().toISOString() }],
      {
        totalSessions: 240,
        completedSessions: 200,
        activeSessions: 10,
        abandonedSessions: 30,
        totalFocusSeconds: 360000,
        avgFocusRating: 4.3,
      }
    );
    expect(m.total).toBe(240);
    expect(m.completed).toBe(200);
    expect(m.active).toBe(10);
    expect(m.abandoned).toBe(30);
    expect(m.avgFocus).toBe('4.3');
    expect(m.totalHours).toBe('100.0');
  });

  it('adminService.getActivity and revokeAuthSession call expected endpoints', async () => {
    const spy = vi.spyOn(adminService, 'request').mockResolvedValue({ success: true });
    await adminService.getActivity({ page: 2, limit: 20, status: 'active', clientType: 'electron' });
    expect(spy).toHaveBeenCalledWith(
      '/admin/activity?page=2&limit=20&status=active&clientType=electron',
      { method: 'GET' }
    );

    await adminService.revokeAuthSession('sid-123');
    expect(spy).toHaveBeenCalledWith('/admin/activity/sessions/sid-123/revoke', {
      method: 'POST',
    });
  });

  it('renders OverviewTab full-width with accurate outcomes and live presence', () => {
    const sessions = [
      { id: '1', status: 'completed', completionType: 'completed', totalDuration: 1800, focus: 5, timestamp: new Date().toISOString() },
      { id: '2', status: 'completed', completionType: 'abandoned', totalDuration: 600, focus: 2, timestamp: new Date().toISOString() },
    ];
    const activityData = {
      presenceSummary: { working: 1, online: 2, idle: 1, offline: 3, activeDevices: 4, signInsToday: 5 },
      users: [
        {
          id: 'u-1',
          fullName: 'Ada Lovelace',
          username: 'ada',
          email: 'ada@example.com',
          presenceStatus: 'working',
          activeTaskTitle: 'Designing analytical engine',
          routeLabel: 'Focus',
          lastSeenAt: new Date().toISOString(),
        },
      ],
      signInHistory: [
        {
          id: 'as-1',
          userName: 'Ada Lovelace',
          clientType: 'electron',
          deviceLabel: 'Desktop Client on Linux',
          state: 'active',
          createdAt: new Date().toISOString(),
        },
      ],
    };

    const html = renderToString(
      <TooltipProvider>
        <OverviewTab
          stats={{ totalUsers: 7, verifiedEmails: 6, activeUsers: 7, totalFocusSessions: 2, activeFocusSessions: 0 }}
          userSessions={sessions}
          activityData={activityData}
          onNavigateTab={vi.fn()}
          onAddUser={vi.fn()}
          onInspectUser={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(html).toContain('w-full');
    expect(html).not.toContain('max-w-6xl');
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('Designing analytical engine');
    expect(html).toContain('Desktop Client on Linux');
    expect(html.replace(/<!--\s*-->/g, '')).toContain('50% completed');
    expect(html.replace(/<!--\s*-->/g, '')).toContain('50% abandoned');
  });

  it('renders ActivityTab with Working, Online, Idle, Offline KPIs and sign-in history', () => {
    const activityData = {
      presenceSummary: { working: 1, online: 1, idle: 0, offline: 1, activeDevices: 1, signInsToday: 2 },
      users: [
        {
          id: 'u-1',
          fullName: 'Grace Hopper',
          username: 'grace',
          email: 'grace@example.com',
          presenceStatus: 'working',
          activeTaskTitle: 'Compiler debugging',
          clientType: 'web',
          deviceLabel: 'Chrome on Linux',
          activeDeviceCount: 1,
          lastSeenAt: new Date().toISOString(),
          lastLogin: new Date().toISOString(),
        },
        {
          id: 'u-2',
          fullName: 'Alan Turing',
          username: 'alan',
          email: 'alan@example.com',
          presenceStatus: 'offline',
          lastSeenAt: null,
          lastLogin: null,
        },
      ],
      signInHistory: [
        {
          id: 'sess-1',
          userName: 'Grace Hopper',
          username: 'grace',
          userEmail: 'grace@example.com',
          clientType: 'web',
          deviceLabel: 'Chrome on Linux',
          state: 'active',
          rememberMe: true,
          createdAt: new Date().toISOString(),
          lastActiveAt: new Date().toISOString(),
        },
      ],
      pagination: { page: 1, limit: 40, total: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
    };

    const html = renderToString(
      <TooltipProvider>
        <ActivityTab
          activityData={activityData}
          currentUserId="u-admin"
          onRefresh={vi.fn()}
          onInspectUser={vi.fn()}
          onRevokeSession={vi.fn()}
          historyFilters={{ page: 1, limit: 40, status: 'all', clientType: 'all' }}
          onChangeHistoryFilters={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(html).toContain('Activity &amp; Presence');
    expect(html).toContain('Working Now');
    expect(html).toContain('Compiler debugging');
    expect(html).toContain('Alan Turing');
    expect(html).toContain('Chrome on Linux');
    expect(html).toContain('Revoke');
  });
});
