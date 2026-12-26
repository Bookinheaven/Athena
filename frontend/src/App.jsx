import { lazy, Suspense, useEffect, useState } from "react";
import {
  BrowserRouter,
  HashRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { ThemeProvider, useTheme } from "@contexts/ThemeContext";
import { AuthProvider } from "@contexts/AuthContext";
import { MultiAccountProvider } from "@contexts/MultiAccountContext";
import { lazyRoute, LazyRouteErrorBoundary } from "@/components/RouteFallback";

import AuthLayout from "@/pages/common/auth/AuthLayout";
import Login from "@/pages/common/auth/pages/SignIn";
import Register from "@/pages/common/auth/pages/SignUp";
import OTPVerification from "@/pages/common/auth/pages/OTPVerification";
import ForgotPassword from "@/pages/common/auth/pages/ForgotPassword";
import ResetPassword from "@/pages/common/auth/pages/ResetPassword";

import ProtectedRoute from "@/components/ProtectedRoute";
import UserLayout from "@/pages/layouts/UserLayout";
import AdminLayout from "@/pages/layouts/AdminLayout";
import RoleRoute from "@/components/RouteRole";
import Titlebar from "@/components/Desktop/Titlebar";
import GlobalShortcutsManager from "@/components/GlobalShortcutsManager";

const ThemeSelectorModal = lazy(() => import("@/components/customs/ThemeSelectorModal"));

export function ThemeSelectorModalHost() {
  const { showThemeModal } = useTheme();
  const [hasOpened, setHasOpened] = useState(false);

  useEffect(() => {
    if (showThemeModal) {
      setHasOpened(true);
    }
  }, [showThemeModal]);

  if (!showThemeModal && !hasOpened) return null;

  return (
    <LazyRouteErrorBoundary>
      <Suspense fallback={null}>
        <ThemeSelectorModal />
      </Suspense>
    </LazyRouteErrorBoundary>
  );
}

const FocusSession = lazyRoute(() => import("@/pages/user/focus/FocusSession"));
const Profile = lazyRoute(() => import("@/pages/user/profile/Profile"));
const Settings = lazyRoute(() => import("@/pages/user/settings/Settings"));
const About = lazyRoute(() => import("@/pages/user/about/About"));
const Planner = lazyRoute(() => import("@/pages/user/planner/Planner"));
const UserDashboard = lazyRoute(() => import("@/pages/user/dashboard/UserDashboard"));
const AdminDashboard = lazyRoute(() => import("@/pages/admin/dashboard/AdminDashboard"));
const SessionHistory = lazyRoute(() => import("@/pages/user/sessions/SessionHistory"));

const isPackagedDesktop =
  typeof window !== "undefined" && window.location?.protocol === "file:";
const Router = isPackagedDesktop ? HashRouter : BrowserRouter;

function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
      <ThemeProvider>
        <MultiAccountProvider>
          <Router>
            <GlobalShortcutsManager />
            <ThemeSelectorModalHost />
            <div className="flex flex-col h-screen max-h-screen w-full overflow-hidden bg-background text-foreground">
              <Titlebar />
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <Routes>
                  <Route element={<AuthLayout />}>
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="/verify-email" element={<OTPVerification />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password" element={<ResetPassword />} />
                    <Route path="/" element={<Navigate to="/login" replace />} />
                  </Route>
                  <Route element={<ProtectedRoute />}>
                    <Route element={<UserLayout />}>
                      <Route path="/dashboard" element={<UserDashboard />} />
                      <Route path="/focus-page" element={<FocusSession />} />
                      <Route path="/planner" element={<Planner />} />
                      <Route path="/profile" element={<Profile />} />
                      <Route path="/settings" element={<Settings />} />
                      <Route path="/settings/:category" element={<Settings />} />
                      <Route path="/about" element={<About />} />
                      <Route path="/sessions" element={<SessionHistory />} />
                    </Route>
                    <Route element={<RoleRoute allowedRoles={["admin"]} />}>
                      <Route element={<AdminLayout />}>
                        <Route path="/admin/dashboard" element={<AdminDashboard />} />
                      </Route>
                    </Route>
                  </Route>
                </Routes>
              </div>
            </div>
          </Router>
        </MultiAccountProvider>
      </ThemeProvider>
      </AuthProvider>
    </MotionConfig>
  );
}

export default App;
