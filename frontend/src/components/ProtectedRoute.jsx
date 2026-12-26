import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import LoadingSpinner from './LoadingSpinner/LoadingSpinner';
import PresenceReporter from './PresenceReporter';


const ProtectedRoute = () => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingSpinner />;

  if (!user) {
    const from = `${location.pathname}${location.search || ''}${location.hash || ''}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }

  const userId = user?.id;
  return (
    <>
      <PresenceReporter userId={userId} />
      <Outlet key={userId || 'authenticated'} />
    </>
  );
};

export default ProtectedRoute;
