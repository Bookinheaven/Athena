import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import LoadingSpinner from './LoadingSpinner/LoadingSpinner';
import PresenceReporter from './PresenceReporter';


const ProtectedRoute = () => {
  const { user, loading } = useAuth();

  if (loading) return <LoadingSpinner />;
  
  if (!user) return <Navigate to="/login" replace />;
  
  const userId = user?.id;
  return (
    <>
      <PresenceReporter userId={userId} />
      <Outlet key={userId || 'authenticated'} />
    </>
  );
};

export default ProtectedRoute;
