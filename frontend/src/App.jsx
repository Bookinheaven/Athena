import {
  BrowserRouter,
  HashRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { ThemeProvider } from "@contexts/ThemeContext";
import { AuthProvider } from "@contexts/AuthContext";
import { MultiAccountProvider } from "@contexts/MultiAccountContext";

import AuthLayout from "@/pages/common/auth/AuthLayout";
import Login from "@/pages/common/auth/pages/SignIn";
import Register from "@/pages/common/auth/pages/SignUp";
import OTPVerification from "@/pages/common/auth/pages/OTPVerification";
import ForgotPassword from "@/pages/common/auth/pages/ForgotPassword";
import ResetPassword from "@/pages/common/auth/pages/ResetPassword";

import ProtectedRoute from "@/components/ProtectedRoute";

import FocusSession from "@/pages/user/focus/FocusSession";
import Profile from "@/pages/user/profile/Profile";
import Settings from "@/pages/user/settings/Settings";
import Planner from "@/pages/user/planner/Planner";
import UserLayout from "@/pages/layouts/UserLayout";
import AdminLayout from "@/pages/layouts/AdminLayout";
import UserDashboard from "@/pages/user/dashboard/UserDashboard";
import AdminDashboard from "@/pages/admin/dashboard/AdminDashboard";
import SessionHistory from "@/pages/user/sessions/SessionHistory";
import RoleRoute from "@/components/RouteRole";
import Titlebar from "@/components/Desktop/Titlebar";
import GlobalShortcutsManager from "@/components/GlobalShortcutsManager";
import ThemeSelectorModal from "@/components/customs/ThemeSelectorModal";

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
            <ThemeSelectorModal />
            <div className="flex flex-col h-screen max-h-screen w-full overflow-hidden bg-white dark:bg-[#0c0c0e]">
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
