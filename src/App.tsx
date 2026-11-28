import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { Layout } from './components/Layout';
import { VersionGate } from './components/VersionGate';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AdminRoute } from './features/admin/AdminRoute';
import { Login } from './screens/Login';
import { Habits } from './screens/Habits';
import { NotificationsSettings } from './screens/NotificationsSettings';
import { Vision } from './screens/Vision';
import { Journal } from './screens/Journal';
import { User } from './screens/User';
import { UserDetail } from './screens/UserDetail';
import { PrivacyPolicy } from './screens/PrivacyPolicy';
import { TermsOfUse } from './screens/TermsOfUse';
import { Admin } from './screens/Admin';

export default function App() {
  return (
    <AuthProvider>
      <VersionGate />
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route index element={<Habits />} />
              <Route path="vision" element={<Vision />} />
              <Route path="journal" element={<Journal />} />
              <Route path="user" element={<User />} />
              <Route
                path="user/notifications"
                element={<NotificationsSettings />}
              />
              {/* Legacy URLs — the old "פיצ'רים" hub and the removed "קורס"
                  screen. Old bookmarks / installed shortcuts land somewhere
                  sensible instead of a blank page. */}
              <Route
                path="features/notifications"
                element={<Navigate to="/user/notifications" replace />}
              />
              <Route path="features" element={<Navigate to="/user" replace />} />
              <Route path="course" element={<Navigate to="/" replace />} />
              <Route path="user/:id" element={<UserDetail />} />
              <Route path="privacy" element={<PrivacyPolicy />} />
              <Route path="terms" element={<TermsOfUse />} />
              <Route element={<AdminRoute />}>
                <Route path="admin" element={<Admin />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
