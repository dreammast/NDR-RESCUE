import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth';
import { AuthPage } from './pages/AuthPage';
import { OverviewPage } from './pages/OverviewPage';
import { ShipmentsPage } from './pages/ShipmentsPage';
import { ShipmentDetailPage } from './pages/ShipmentDetailPage';
import { ConversationsPage } from './pages/ConversationsPage';
import { CustomerChatPage } from './pages/CustomerChatPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { BrandsPage } from './pages/BrandsPage';
import { SettingsPage } from './pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

function ProtectedRoutes() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Dellivery NDR Rescue...
      </div>
    );
  }
  if (!user) {
    return <AuthPage />;
  }
  return (
    <Routes>
      <Route path="/" element={<OverviewPage />} />
      <Route path="/shipments" element={<ShipmentsPage />} />
      <Route path="/shipments/:awb" element={<ShipmentDetailPage />} />
      <Route path="/conversations" element={<ConversationsPage />} />
      <Route path="/conversations/:id" element={<ConversationsPage />} />
      <Route path="/monitoring" element={<MonitoringPage />} />
      <Route path="/analytics" element={<AnalyticsPage />} />
      <Route path="/brands" element={<BrandsPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Standalone mobile-first customer-facing WhatsApp-style rescue chat */}
            <Route path="/chat/:id" element={<CustomerChatPage />} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
