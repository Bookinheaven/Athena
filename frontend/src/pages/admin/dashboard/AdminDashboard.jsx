import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../contexts/AuthContext';
import adminService from '../../../../services/adminService';
import toast from 'react-hot-toast';
import { Clock, UserPlus, Palette, RefreshCw, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@contexts/ThemeContext';
import { WindowControls, useElectronWindowState } from '@/components/Desktop/WindowControls';

// Extracted Components
import { SessionDetailModal } from '../../../features/admin/components/SessionDetailModal';
import { UserDetailModal } from '../../../features/admin/components/UserDetailModal';
import { UserFormModal } from '../../../features/admin/components/UserFormModal';
import { AdminSidebar } from '../../../features/admin/components/AdminSidebar';

// Tabs
import { OverviewTab } from '../../../features/admin/tabs/OverviewTab';
import { ActivityTab } from '../../../features/admin/tabs/ActivityTab';
import { UsersTab } from '../../../features/admin/tabs/UsersTab';
import { SessionsTab } from '../../../features/admin/tabs/SessionsTab';
import { SettingsTab } from '../../../features/admin/tabs/SettingsTab';
import { DeveloperDataTab } from '../../../features/admin/tabs/DeveloperDataTab';
import { ReleasesTab } from '../../../features/admin/tabs/ReleasesTab';
import { getSessionOutcome } from '../../../features/admin/utils/sessionMetrics';

const Dashboard = () => {
  const [users, setUsers] = useState([]);
  const [lastLoginUsers, setLastLoginUsers] = useState([]);
  const [filteredUsers, setFilteredUsers] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  
  // Modals state
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  const [showUserDetails, setShowUserDetails] = useState(false);
  const [showSessionDetails, setShowSessionDetails] = useState(false);
  const [selectedSession, setSelectedSession] = useState(null);
  const [devDataTargetUserId, setDevDataTargetUserId] = useState(null);
  const [sessionUserFilter, setSessionUserFilter] = useState(null);
  const [userDetailInitialTab, setUserDetailInitialTab] = useState('overview');
  
  // Data state
  const [userSessions, setUserSessions] = useState([]);
  const [sessionsSummary, setSessionsSummary] = useState(null);
  const [activityData, setActivityData] = useState(null);
  const [activityError, setActivityError] = useState('');
  const [isActivityLoading, setIsActivityLoading] = useState(false);
  const [historyFilters, setHistoryFilters] = useState({
    page: 1,
    limit: 40,
    status: 'all',
    clientType: 'all',
  });
  const [isLoading, setIsLoading] = useState(true);
  const [usersError, setUsersError] = useState('');
  const [usersPagination, setUsersPagination] = useState({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [newUser, setNewUser] = useState({
    username: '', fullName: '', email: '', password: '', type: 'user',
  });
  const [editUser, setEditUser] = useState({
    id: '', username: '', fullName: '', email: '', type: 'user',
  });

  const navigate = useNavigate();
  const { user } = useAuth();
  const { setShowThemeModal } = useTheme();
  const { isDesktop } = useElectronWindowState();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [rawUsers, setRawUsers] = useState([]);
  const [addUserError, setAddUserError] = useState('');

  const fetchActivity = useCallback(async (filters = historyFilters) => {
    setIsActivityLoading(true);
    setActivityError('');
    try {
      const data = await adminService.getActivity(filters);
      if (data?.success) {
        setActivityData(data);
      }
    } catch (error) {
      console.error('Error fetching activity:', error);
      setActivityError(error?.message || 'Failed to load activity & presence');
    } finally {
      setIsActivityLoading(false);
    }
  }, [historyFilters]);

  const fetchSessions = useCallback(async (fallbackPool = []) => {
    try {
      const data = await adminService.getSessions({ page: 1, limit: 100 });
      if (data.success && Array.isArray(data.sessions)) {
        setSessionsSummary(data.summary || null);
        const pool = fallbackPool.length > 0 ? fallbackPool : rawUsers;
        const transformedSessions = data.sessions.map((session) => {
          let resolvedName = session.userName;
          if (!resolvedName || resolvedName === 'Unknown User') {
            const found = pool.find((u) => (u.id || u._id) === session.userId);
            if (found) resolvedName = found.fullName || found.username;
            else if (user && (user.id === session.userId || user._id === session.userId)) {
              resolvedName = user.fullName || user.username;
            }
          }

          const duration = session.durationSeconds || (session.totalFocusMinutes ? session.totalFocusMinutes * 60 : 0) || session.plannedDurationSeconds || session.userSettings?.totalFocusDuration || session.totalDuration || 0;
          const breakDuration = (session.totalBreakMinutes ? session.totalBreakMinutes * 60 : 0) || session.userSettings?.breakDuration || session.breakDuration || 0;
          const breaksNumber = session.breakSegmentsCompleted || session.breaksNumber || session.userSettings?.breaksNumber || 0;
          const isAbandoned = session.status === 'abandoned' || session.completionType === 'abandoned';
          const isDone = !isAbandoned && (session.status === 'completed' || session.completionType === 'completed' || Boolean(session.isDone));
          const timestamp = session.startedAt || session.createdAt || session.timestamp;

          let todos = [];
          if (Array.isArray(session.todos)) {
            todos = session.todos;
          } else if (typeof session.todos === 'string') {
            try { todos = JSON.parse(session.todos); } catch (e) { todos = []; }
          } else if (Array.isArray(session.userData?.todos)) {
            todos = session.userData.todos;
          }

          return {
            id: session.id || session._id,
            sessionId: session.clientSessionId || session.sessionId,
            userId: session.userId,
            userName: resolvedName || 'Unknown User',
            userEmail: session.userEmail || '',
            title: session.title || 'Focus Session',
            status: session.status || 'completed',
            completionType: session.completionType,
            isDone,
            timestamp,
            totalDuration: duration,
            breakDuration,
            breaksNumber,
            autoStartBreaks: session.userSettings?.autoStartBreaks || false,
            todos,
            notes: session.notes || session.userData?.notes || '',
            mood: session.mood || session.sessionFeedback?.mood || 'neutral',
            focus: session.focus || session.sessionFeedback?.focus || 4,
            distractions: session.distractions || session.sessionFeedback?.distractions || '',
            history: session.history || [],
          };
        });
        setUserSessions(transformedSessions);
      }
    } catch (error) {
      console.error('Error fetching sessions:', error);
      toast.error('Failed to load sessions');
    }
  }, [rawUsers, user]);

  const fetchUsers = async (targetPage = usersPagination.page, targetLimit = usersPagination.limit) => {
    setIsLoading(true);
    setUsersError('');
    try {
      const data = await adminService.getUsers({ page: targetPage, limit: targetLimit });
      if (data.success && Array.isArray(data.users)) {
        setRawUsers(data.users);
        // Include ALL users (including the current admin) so counts & Recent Activity are accurate
        const sortedUsers = [...data.users].sort((a, b) => {
          const dateA = a?.lastLogin ? new Date(a.lastLogin).getTime() : 0;
          const dateB = b?.lastLogin ? new Date(b.lastLogin).getTime() : 0;
          return dateB - dateA;
        });
        const lastLogin = sortedUsers.filter((u) => u?.lastLogin != null);
        setUsers(sortedUsers);
        setFilteredUsers(sortedUsers);
        setLastLoginUsers(lastLogin);

        const nextPagination = data.pagination || {
          page: targetPage,
          limit: targetLimit,
          total: data.users.length,
          totalPages: 1,
          hasNextPage: false,
          hasPrevPage: targetPage > 1,
        };
        setUsersPagination({
          page: nextPagination.page ?? targetPage,
          limit: nextPagination.limit ?? targetLimit,
          total: nextPagination.total ?? data.users.length,
          totalPages: nextPagination.totalPages ?? nextPagination.pages ?? 1,
          hasNextPage: Boolean(nextPagination.hasNextPage),
          hasPrevPage: Boolean(nextPagination.hasPrevPage),
        });

        await Promise.all([fetchSessions(data.users), fetchActivity()]);
      }
    } catch (error) {
      console.error('Error fetching users:', error);
      setUsersError(error?.message || 'Failed to load users');
      toast.error('Failed to load users');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const role = user?.accountType || user?.type;
    if (user && role !== 'admin') {
      navigate('/dashboard');
    } else if (user && role === 'admin') {
      fetchUsers();
    }
  }, [user]);

  useEffect(() => {
    if (users.length > 0) {
      fetchSessions();
    }
  }, [users]);

  useEffect(() => {
    const filtered = users.filter(
      (u) =>
        u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
        u.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        u.email.toLowerCase().includes(searchQuery.toLowerCase())
    );
    setFilteredUsers(filtered);
  }, [searchQuery, users]);

  const handleAddUser = async (e) => {
    e.preventDefault();
    if (!newUser.username || !newUser.fullName || !newUser.email || !newUser.password) {
      toast.error('Please fill all required fields.');
      return;
    }

    try {
      setAddUserError('');
      const data = await adminService.addUsers(newUser);
      if (data.success) {
        toast.success('User added successfully');
        setNewUser({ username: '', fullName: '', email: '', password: '', type: 'user' });
        setShowAddUserModal(false);
        fetchUsers();
      } else {
        const msg = data.message || 'Failed to add user';
        toast.error(msg);
        setAddUserError(msg);
      }
    } catch (error) {
      console.error('Error adding user:', error);
      const msg = error.message || 'Failed to add user';
      toast.error(msg);
      setAddUserError(msg);
    }
  };

  const handleEditUser = (u) => {
    setEditUser({
      id: u.id || u._id,
      username: u.username,
      fullName: u.fullName,
      email: u.email,
      type: u.type,
    });
    setShowEditUserModal(true);
  };

  const handleUpdateUser = async (e) => {
    e.preventDefault();
    if (!editUser.username || !editUser.fullName || !editUser.email) {
      toast.error('Please fill all required fields.');
      return;
    }

    try {
      const data = await adminService.updateUser(editUser.id, {
        username: editUser.username,
        fullName: editUser.fullName,
        email: editUser.email,
        type: editUser.type,
      });

      if (data.success) {
        toast.success('User updated successfully');
        setShowEditUserModal(false);
        fetchUsers();
      } else {
        toast.error(data.message || 'Failed to update user');
      }
    } catch (error) {
      console.error('Error updating user:', error);
      toast.error('Failed to update user');
    }
  };

  const handleDeleteUser = async (id) => {
    if (!window.confirm('Are you sure you want to delete this user? This cannot be undone.')) return;
    try {
      const data = await adminService.deleteUsers([id]);
      if (data.success) {
        toast.success('User deleted');
        const nextPage =
          users.length <= 1 && usersPagination.page > 1
            ? usersPagination.page - 1
            : usersPagination.page;
        fetchUsers(nextPage, usersPagination.limit);
      } else {
        toast.error(data.message || 'Failed to delete user');
      }
    } catch (error) {
      console.error('Error deleting user:', error);
      toast.error('Failed to delete user');
    }
  };

  // Refresh live presence periodically while on Overview / Activity / Users
  useEffect(() => {
    const role = user?.accountType || user?.type;
    if (!user || role !== 'admin') return undefined;
    if (!['dashboard', 'activity', 'users'].includes(activeTab)) return undefined;
    const interval = window.setInterval(() => {
      fetchActivity();
    }, 30 * 1000);
    return () => window.clearInterval(interval);
  }, [user, activeTab, fetchActivity]);

  const handleChangeHistoryFilters = (nextFilters) => {
    setHistoryFilters(nextFilters);
    fetchActivity(nextFilters);
  };

  const handleRevokeAuthSession = async (sessionId) => {
    try {
      const res = await adminService.revokeAuthSession(sessionId);
      if (res?.success) {
        toast.success('Device session revoked');
        await fetchActivity();
      } else {
        toast.error(res?.message || 'Failed to revoke session');
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to revoke session');
    }
  };

  const presenceMap = useMemo(() => {
    const map = new Map();
    for (const u of activityData?.users || []) {
      map.set(u.id, u);
    }
    return map;
  }, [activityData]);

  const stats = useMemo(() => {
    const pSum = activityData?.presenceSummary;
    const liveUsersCount = pSum
      ? Number(pSum.working || 0) + Number(pSum.online || 0) + Number(pSum.idle || 0)
      : 0;
    return {
      totalUsers: usersPagination.total || users.length,
      activeUsers: users.filter((u) => u.isActive).length,
      verifiedEmails: users.filter((u) => u.isEmailVerified).length,
      totalFocusSessions: sessionsSummary?.totalSessions ?? userSessions.length,
      activeFocusSessions:
        sessionsSummary?.activeSessions ??
        userSessions.filter((s) => getSessionOutcome(s) === 'active').length,
      liveUsersCount,
    };
  }, [users, usersPagination.total, userSessions, sessionsSummary, activityData]);

  const handleToggleUserActive = async (targetUser) => {
    const id = targetUser.id || targetUser._id;
    const nextActive = !targetUser.isActive;
    try {
      const data = await adminService.updateUser(id, { isActive: nextActive });
      if (data.success) {
        toast.success(nextActive ? 'User activated' : 'User deactivated');
        fetchUsers(usersPagination.page, usersPagination.limit);
      } else {
        toast.error(data.message || 'Failed to update user status');
      }
    } catch (error) {
      console.error('Error toggling user active status:', error);
      toast.error('Failed to update user status');
    }
  };

  const handleRefreshAll = async () => {
    setIsRefreshing(true);
    try {
      await fetchUsers(usersPagination.page, usersPagination.limit);
    } finally {
      setIsRefreshing(false);
    }
  };

  const tabTitles = {
    dashboard: 'Overview',
    activity: 'Activity & Presence',
    users: 'Users',
    'user-sessions': 'Sessions',
    settings: 'Settings',
    'developer-data': 'Dev Data',
    releases: 'Releases',
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
      <AdminSidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        stats={stats}
        usersCount={usersPagination.total || users.length}
      />

      {/* ── Main Content ─────────────────────────────────────── */}
      <main className="flex flex-1 flex-col overflow-hidden relative min-w-0">
        {/* Compact h-10 Admin Header with Theme Picker & Electron Window Controls */}
        <header
          className="flex h-10 shrink-0 items-center justify-between border-b border-border/70 bg-background/90 backdrop-blur-md pl-4 sm:pl-6 pr-0 z-10 select-none"
          style={isDesktop ? { WebkitAppRegion: 'drag' } : undefined}
        >
          <div className="flex items-center gap-1.5 text-xs min-w-0">
            <Shield className="size-3.5 text-primary shrink-0" />
            <span className="text-muted-foreground font-medium">Admin</span>
            <span className="text-muted-foreground/40">/</span>
            <span className="text-foreground font-semibold truncate">{tabTitles[activeTab]}</span>
          </div>

          <div
            className="flex items-center h-full shrink-0"
            style={isDesktop ? { WebkitAppRegion: 'no-drag' } : undefined}
          >
            <div className={isDesktop ? 'flex items-center gap-1 pr-1.5' : 'flex items-center gap-1 pr-3 sm:pr-5'}>
              <span className="hidden md:flex items-center gap-1 text-[11px] text-muted-foreground mr-1 tabular-nums">
                <Clock className="size-3" />
                {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
              </span>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Refresh admin data"
                onClick={handleRefreshAll}
                className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className={isRefreshing ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'} />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Change theme"
                onClick={() => setShowThemeModal(true)}
                className="h-7 w-7 rounded-md text-muted-foreground hover:text-foreground"
              >
                <Palette className="size-3.5" />
              </Button>

              {activeTab === 'users' && (
                <Button
                  size="sm"
                  onClick={() => setShowAddUserModal(true)}
                  className="h-7 gap-1.5 px-2.5 text-xs rounded-md ml-0.5"
                >
                  <UserPlus className="size-3.5" />
                  New User
                </Button>
              )}
            </div>

            <WindowControls className="border-l border-border/60" />
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          <div className="mx-auto w-full max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8">
            {activeTab === 'dashboard' && (
              <OverviewTab
                stats={stats}
                userSessions={userSessions}
                sessionsSummary={sessionsSummary}
                activityData={activityData}
                lastLoginUsers={lastLoginUsers}
                fetchUsers={handleRefreshAll}
                onNavigateTab={setActiveTab}
                onAddUser={() => setShowAddUserModal(true)}
                onInspectUser={(u) => {
                  setSelectedUser(u);
                  setUserDetailInitialTab('overview');
                  setShowUserDetails(true);
                }}
              />
            )}

            {activeTab === 'activity' && (
              <ActivityTab
                activityData={activityData}
                isLoading={isActivityLoading}
                error={activityError}
                currentUserId={user?.id}
                onRefresh={() => fetchActivity()}
                onInspectUser={(u) => {
                  setSelectedUser(u);
                  setUserDetailInitialTab('overview');
                  setShowUserDetails(true);
                }}
                onRevokeSession={handleRevokeAuthSession}
                historyFilters={historyFilters}
                onChangeHistoryFilters={handleChangeHistoryFilters}
              />
            )}

            {activeTab === 'users' && (
              <UsersTab
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                filteredUsers={filteredUsers}
                presenceMap={presenceMap}
                currentUserId={user?.id}
                pagination={usersPagination}
                isLoading={isLoading}
                error={usersError}
                onRetry={() => fetchUsers(usersPagination.page, usersPagination.limit)}
                onPageChange={(nextPage) => fetchUsers(nextPage, usersPagination.limit)}
                onAddUser={() => setShowAddUserModal(true)}
                setSelectedUser={setSelectedUser}
                setShowUserDetails={(show) => {
                  setUserDetailInitialTab('overview');
                  setShowUserDetails(show);
                }}
                onViewUserSessions={(u) => {
                  setSessionUserFilter(u.id || u._id);
                  setActiveTab('user-sessions');
                }}
                handleEditUser={handleEditUser}
                handleDeleteUser={handleDeleteUser}
                onToggleUserActive={handleToggleUserActive}
              />
            )}

            {activeTab === 'user-sessions' && (
              <SessionsTab
                userSessions={userSessions}
                users={users}
                selectedUserId={sessionUserFilter}
                onSelectUserId={setSessionUserFilter}
                setSelectedSession={setSelectedSession}
                setShowSessionDetails={setShowSessionDetails}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsTab
                stats={stats}
                onRefresh={handleRefreshAll}
                onNavigateTab={setActiveTab}
              />
            )}
            {activeTab === 'developer-data' && <DeveloperDataTab targetUserId={devDataTargetUserId} />}
            {activeTab === 'releases' && <ReleasesTab />}
          </div>
        </div>
      </main>

      {/* ── Modals ─────────────────────────────────────────── */}
      <SessionDetailModal
        session={selectedSession}
        open={showSessionDetails}
        onClose={() => setShowSessionDetails(false)}
      />
      <UserDetailModal
        user={selectedUser ? (presenceMap.get(selectedUser.id || selectedUser._id) || selectedUser) : null}
        open={showUserDetails}
        initialTab={userDetailInitialTab}
        onClose={() => setShowUserDetails(false)}
        onEdit={handleEditUser}
        onInspectSession={(session) => {
          setSelectedSession(session);
          setShowSessionDetails(true);
        }}
        onViewInSessionsTab={(uid) => {
          setSessionUserFilter(uid);
          setActiveTab('user-sessions');
          setShowUserDetails(false);
        }}
        onNavigateToDevData={(uid) => {
          setDevDataTargetUserId(uid);
          setActiveTab('developer-data');
        }}
      />
      <UserFormModal
        open={showAddUserModal}
        onClose={() => {
          setShowAddUserModal(false);
          setAddUserError('');
        }}
        onSubmit={handleAddUser}
        formData={newUser}
        setFormData={setNewUser}
        isEdit={false}
        formError={addUserError}
        setFormError={setAddUserError}
      />
      <UserFormModal
        open={showEditUserModal}
        onClose={() => setShowEditUserModal(false)}
        onSubmit={handleUpdateUser}
        formData={editUser}
        setFormData={setEditUser}
        isEdit={true}
      />
    </div>
  );
};

export default Dashboard;
