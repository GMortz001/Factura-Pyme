import { useCallback, useEffect, useState } from 'react';
import { AlertBannerStack } from './components/AlertBannerStack';
import { CashierPinModal } from './components/CashierPinModal';
import { CashierView } from './components/CashierView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { KdsView } from './components/KdsView';
import { ManagerDashboardView } from './components/ManagerDashboardView';
import { ManagerLoginModal } from './components/ManagerLoginModal';
import { RoleHomeScreen } from './components/RoleHomeScreen';
import { TopBar } from './components/TopBar';
import { WaiterView } from './components/WaiterView';
import { useBackHandler } from './hooks/useBackHandler';
import {
  api,
  loadStoredManagerSession,
  loadStoredSectionSession,
  saveStoredManagerSession,
  saveStoredSectionSession,
  setActiveAccessRole,
  setManagerAuthToken,
  setOnManagerAuthExpiredListener,
  setOnSectionRevokedListener,
  setSectionSessionToken,
} from './services/api';
import type {
  AccessRole,
  AppView,
  DeviceRole,
  LoginPinResponse,
  ManagerAuthSession,
} from './types';
import { clearAllAlertBanners, isAudioReady } from './utils/alerts';

export function App() {
  const [loggedInSectionRole, setLoggedInSectionRole] = useState<DeviceRole | null>(
    () => loadStoredSectionSession()?.role ?? null
  );
  const [sectionToken, setSectionToken] = useState<string | null>(
    () => loadStoredSectionSession()?.token ?? null
  );
  const [managerSession, setManagerSession] = useState<ManagerAuthSession | null>(
    () => loadStoredManagerSession()
  );
  const [activeView, setActiveView] = useState<AppView>(() => {
    const storedMgr = loadStoredManagerSession();
    if (storedMgr) return 'GERENCIA';
    return loadStoredSectionSession()?.role ?? 'MESERO';
  });
  const [pendingPinRole, setPendingPinRole] = useState<DeviceRole | null>(null);
  const [showManagerLogin, setShowManagerLogin] = useState(false);
  const [lockReason, setLockReason] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [alertsActive, setAlertsActive] = useState(() => isAudioReady());
  const [reloadNonce, setReloadNonce] = useState(0);

  const loggedInRole: AccessRole | null = managerSession
    ? 'GERENTE'
    : loggedInSectionRole;

  const forceReturnToHome = useCallback((reason?: string) => {
    clearAllAlertBanners();
    setSectionSessionToken(null);
    setManagerAuthToken(null);
    setActiveAccessRole(null);
    saveStoredSectionSession(null);
    saveStoredManagerSession(null);
    setLoggedInSectionRole(null);
    setSectionToken(null);
    setManagerSession(null);
    if (reason) {
      setLockReason(reason);
    }
  }, []);

  // Sincronizar headers de autenticación con api.ts y listeners de revocación remota
  useEffect(() => {
    setActiveAccessRole(loggedInRole);
    setSectionSessionToken(sectionToken);
    setManagerAuthToken(managerSession?.token ?? null);
  }, [loggedInRole, sectionToken, managerSession]);

  useEffect(() => {
    setOnSectionRevokedListener((reason) => {
      forceReturnToHome(reason);
    });
    setOnManagerAuthExpiredListener((reason) => {
      forceReturnToHome(reason);
    });
    return () => {
      setOnSectionRevokedListener(null);
      setOnManagerAuthExpiredListener(null);
    };
  }, [forceReturnToHome]);

  // Validar sesión restaurada al montar o cambiar de red
  useEffect(() => {
    let cancelled = false;

    if (managerSession) {
      setManagerAuthToken(managerSession.token);
      api
        .getManagerMe()
        .then((res) => {
          if (cancelled) return;
          setIsOnline(true);
          setManagerSession((prev) =>
            prev ? { ...prev, user: res.user } : prev
          );
        })
        .catch(() => {
          // Si fue 401, el listener global ya devolvió a inicio
        });
    } else if (loggedInSectionRole && sectionToken) {
      setSectionSessionToken(sectionToken);
      api
        .checkSectionSession()
        .then(() => {
          if (!cancelled) setIsOnline(true);
        })
        .catch(() => {
          // Si fue revocada remotamente, el listener global devuelve a pantalla de PIN
        });
    }

    return () => {
      cancelled = true;
    };
    // Solo validar al inicio o al cambiar URL de servidor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadNonce]);

  // Validación liviana de sesión operativa solo en primer plano (sin polling agresivo en background)
  useEffect(() => {
    if (!loggedInSectionRole || !sectionToken || managerSession) {
      return;
    }
    if (loggedInSectionRole === 'PIZZERIA' || loggedInSectionRole === 'COCINA') {
      return;
    }

    const checkIfVisible = (): void => {
      if (document.visibilityState !== 'visible') return;
      void api.checkSectionSession().catch(() => {
        // 401 SESSION_REVOKED se captura automáticamente en api.ts
      });
    };

    const intervalId = setInterval(checkIfVisible, 15000);
    document.addEventListener('visibilitychange', checkIfVisible);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', checkIfVisible);
    };
  }, [loggedInSectionRole, sectionToken, managerSession]);

  // Verificación de salud / registro de dispositivo para notificaciones
  useEffect(() => {
    let cancelled = false;

    if (loggedInRole === null) {
      api
        .checkHealth()
        .then(() => {
          if (!cancelled) setIsOnline(true);
        })
        .catch(() => {
          if (!cancelled) setIsOnline(false);
        });
    } else if (activeView !== 'GERENCIA') {
      api
        .registerDevice(activeView)
        .then(() => {
          if (!cancelled) setIsOnline(true);
        })
        .catch(() => {
          if (!cancelled) setIsOnline(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [loggedInRole, activeView, reloadNonce]);

  function handleSelectRoleFromHome(role: AccessRole): void {
    clearAllAlertBanners();
    setLockReason(null);
    if (role === 'GERENTE') {
      setShowManagerLogin(true);
      return;
    }
    if (role === 'COCINA' || role === 'PIZZERIA') {
      setPendingPinRole(null);
      setLoggedInSectionRole(role);
      setSectionToken(null);
      setSectionSessionToken(null);
      setActiveAccessRole(role);
      saveStoredSectionSession(null);
      setActiveView(role);
      return;
    }
    setPendingPinRole(role);
  }

  function handlePinUnlocked(loginResult: LoginPinResponse): void {
    const role = loginResult.role;
    const token = loginResult.session_token ?? null;
    setPendingPinRole(null);
    setLockReason(null);
    setManagerSession(null);
    saveStoredManagerSession(null);
    setManagerAuthToken(null);

    setLoggedInSectionRole(role);
    setSectionToken(token);
    setSectionSessionToken(token);
    setActiveAccessRole(role);
    if (token) {
      saveStoredSectionSession({
        role,
        token,
        ...(loginResult.session_id !== undefined
          ? { sessionId: loginResult.session_id }
          : {}),
        ...(loginResult.entered_at ? { enteredAt: loginResult.entered_at } : {}),
      });
    }
    setActiveView(role);
  }

  function handleManagerLoggedIn(session: ManagerAuthSession): void {
    setShowManagerLogin(false);
    setLockReason(null);
    setLoggedInSectionRole(null);
    setSectionToken(null);
    setSectionSessionToken(null);
    saveStoredSectionSession(null);

    setManagerSession(session);
    setManagerAuthToken(session.token);
    setActiveAccessRole('GERENTE');
    saveStoredManagerSession(session);
    setActiveView('GERENCIA');
  }

  function handleExitToHome(): void {
    if (managerSession) {
      void api.logoutManager().catch(() => undefined);
    } else if (sectionToken) {
      void api.logoutSectionSession().catch(() => undefined);
    }
    forceReturnToHome();
    setLockReason(null);
  }

  useBackHandler(loggedInRole !== null, handleExitToHome);

  if (loggedInRole === null) {
    return (
      <ErrorBoundary>
        <RoleHomeScreen
          isOnline={isOnline}
          alertsActive={alertsActive}
          lockReason={lockReason}
          onAlertsActivated={() => setAlertsActive(true)}
          onApiUrlChanged={() => setReloadNonce((n) => n + 1)}
          onSelectRole={handleSelectRoleFromHome}
        />
        {pendingPinRole && (
          <CashierPinModal
            role={pendingPinRole}
            onSuccess={handlePinUnlocked}
            onClose={() => setPendingPinRole(null)}
          />
        )}
        {showManagerLogin && (
          <ManagerLoginModal
            onSuccess={handleManagerLoggedIn}
            onClose={() => setShowManagerLogin(false)}
          />
        )}
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#F4F5F7] pb-12 text-[#111827]">
        <TopBar
          loggedInRole={loggedInRole}
          managerUser={managerSession?.user ?? null}
          activeView={activeView}
          onChangeManagerView={(nextView) => {
            clearAllAlertBanners();
            setActiveView(nextView);
          }}
          onExitToHome={handleExitToHome}
          isOnline={isOnline}
          alertsActive={alertsActive}
          onAlertsActivated={() => setAlertsActive(true)}
          onApiUrlChanged={() => setReloadNonce((n) => n + 1)}
        />

        <AlertBannerStack />

        <main
          key={`${loggedInRole}-${activeView}-${reloadNonce}`}
          className={`mx-auto px-3 pt-4 sm:px-6 ${
            activeView === 'PIZZERIA' || activeView === 'COCINA'
              ? 'max-w-[1680px]'
              : 'max-w-7xl'
          }`}
        >
          {activeView === 'GERENCIA' && managerSession && (
            <ManagerDashboardView currentUser={managerSession.user} />
          )}
          {activeView === 'MESERO' && (
            <WaiterView onConnectionChange={setIsOnline} />
          )}
          {activeView === 'PIZZERIA' && (
            <KdsView station="PIZZERIA" onConnectionChange={setIsOnline} />
          )}
          {activeView === 'COCINA' && (
            <KdsView station="COCINA" onConnectionChange={setIsOnline} />
          )}
          {activeView === 'CAJERO' && (
            <CashierView onConnectionChange={setIsOnline} />
          )}
        </main>
      </div>
    </ErrorBoundary>
  );
}

export default App;
