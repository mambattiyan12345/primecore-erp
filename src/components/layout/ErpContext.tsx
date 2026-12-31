"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import type { CompanyLifecycleStatus, ErpRole, ErpUxMode } from "@/types/auth";
import type { SupportedTaxRegime } from "@/types/tax";
import { isSuiteFlagEnabled } from "@/lib/erp/suite-catalog";

export interface FiscalYearSummary {
  id: string;
  code: string;
  isClosed: boolean;
  startDate?: string;
  endDate?: string;
}

interface ErpContextValue {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: ErpRole;
  };
  organization: {
    id: string;
    name: string;
    baseCurrencyCode: string;
    status: CompanyLifecycleStatus;
  };
  fiscalYears: FiscalYearSummary[];
  activeFiscalYearId: string;
  activeFiscalYear: FiscalYearSummary | null;
  setActiveFiscalYearId: (id: string) => void;
  featureFlags: Record<string, unknown>;
  setFeatureFlags: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  isSuiteFeatureEnabled: (key?: string) => boolean;
  uiConfig: Record<string, unknown>;
  setUiConfig: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  featuresDrawerOpen: boolean;
  setFeaturesDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  featuresTab: "F11" | "F12";
  setFeaturesTab: React.Dispatch<React.SetStateAction<"F11" | "F12">>;
  uxMode: ErpUxMode;
  setUxMode: (mode: ErpUxMode) => Promise<void>;
  activeTaxRegime: SupportedTaxRegime;
  setActiveTaxRegime: (regime: SupportedTaxRegime) => Promise<boolean>;
  suiteLauncherOpen: boolean;
  setSuiteLauncherOpen: React.Dispatch<React.SetStateAction<boolean>>;
  goToOpen: boolean;
  setGoToOpen: React.Dispatch<React.SetStateAction<boolean>>;
  findOpen: boolean;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  altCOpen: boolean;
  setAltCOpen: React.Dispatch<React.SetStateAction<boolean>>;
  helpOpen: boolean;
  setHelpOpen: React.Dispatch<React.SetStateAction<boolean>>;
  calcOpen: boolean;
  setCalcOpen: React.Dispatch<React.SetStateAction<boolean>>;
  companyModalOpen: boolean;
  setCompanyModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  shutModalOpen: boolean;
  setShutModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  mobileNavOpen: boolean;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  botDrawerOpen: boolean;
  setBotDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
}

const ErpContext = createContext<ErpContextValue | null>(null);

export function ErpProvider({
  initialUser,
  initialOrganization,
  initialFiscalYears = [],
  initialUxMode,
  initialTaxRegime,
  initialFeatureFlags = {},
  initialUiConfig = {},
  children,
}: {
  initialUser: ErpContextValue["user"];
  initialOrganization: ErpContextValue["organization"];
  initialFiscalYears?: FiscalYearSummary[];
  initialUxMode: ErpUxMode;
  initialTaxRegime: SupportedTaxRegime;
  initialFeatureFlags?: Record<string, unknown>;
  initialUiConfig?: Record<string, unknown>;
  children: React.ReactNode;
}) {
  const [uxMode, setUxModeState] = useState<ErpUxMode>(initialUxMode);
  const [activeTaxRegime, setActiveTaxRegimeState] =
    useState<SupportedTaxRegime>(initialTaxRegime);
  const fiscalYears = initialFiscalYears;
  const [activeFiscalYearId, setActiveFiscalYearIdState] = useState<string>(
    initialFiscalYears[0]?.id ?? ""
  );
  const [featureFlags, setFeatureFlags] = useState<Record<string, unknown>>(initialFeatureFlags);
  const [uiConfig, setUiConfig] = useState<Record<string, unknown>>(initialUiConfig);

  useEffect(() => {
    setActiveTaxRegimeState(initialTaxRegime);
    setFeatureFlags(initialFeatureFlags);
    setUiConfig(initialUiConfig);
    setActiveFiscalYearIdState((prev) =>
      prev && initialFiscalYears.some((fy) => fy.id === prev)
        ? prev
        : initialFiscalYears[0]?.id ?? ""
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrganization.id]);
  const [featuresDrawerOpen, setFeaturesDrawerOpen] = useState(false);
  const [featuresTab, setFeaturesTab] = useState<"F11" | "F12">("F11");
  const [suiteLauncherOpen, setSuiteLauncherOpen] = useState(false);
  const [goToOpen, setGoToOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [altCOpen, setAltCOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [shutModalOpen, setShutModalOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [botDrawerOpen, setBotDrawerOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const activeFiscalYear = useMemo(
    () => fiscalYears.find((fy) => fy.id === activeFiscalYearId) ?? fiscalYears[0] ?? null,
    [fiscalYears, activeFiscalYearId]
  );

  const isSuiteFeatureEnabled = useCallback(
    (key?: string) => isSuiteFlagEnabled(featureFlags, key),
    [featureFlags]
  );

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("primecore_sidebar_open", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const setActiveFiscalYearId = useCallback((id: string) => {
    setActiveFiscalYearIdState(id);
    try {
      window.localStorage.setItem("primecore_active_fy", id);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("primecore_active_fy");
      if (saved && fiscalYears.some((fy) => fy.id === saved)) {
        setActiveFiscalYearIdState(saved);
      }
      const savedSidebar = window.localStorage.getItem("primecore_sidebar_open");
      if (savedSidebar === "0") {
        setSidebarOpen(false);
      }
    } catch {
      // ignore
    }
  }, [fiscalYears]);

  const setUxMode = useCallback(async (mode: ErpUxMode) => {
    setUxModeState(mode);
    try {
      await fetch("/api/organization/context", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferredUxMode: mode }),
      });
    } catch {
      // keep local UX mode preference
    }
  }, []);

  const setActiveTaxRegime = useCallback(async (regime: SupportedTaxRegime) => {
    try {
      const res = await fetch("/api/organization/context", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeTaxRegime: regime }),
      });
      if (!res.ok) {
        return false;
      }
      setActiveTaxRegimeState(regime);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (uxMode === "POWER") {
      root.classList.add("power-mode");
    } else {
      root.classList.remove("power-mode");
    }
  }, [uxMode]);

  return (
    <ErpContext.Provider
      value={{
        user: initialUser,
        organization: initialOrganization,
        fiscalYears,
        activeFiscalYearId,
        activeFiscalYear,
        setActiveFiscalYearId,
        featureFlags,
        setFeatureFlags,
        isSuiteFeatureEnabled,
        uiConfig,
        setUiConfig,
        featuresDrawerOpen,
        setFeaturesDrawerOpen,
        featuresTab,
        setFeaturesTab,
        uxMode,
        setUxMode,
        activeTaxRegime,
        setActiveTaxRegime,
        suiteLauncherOpen,
        setSuiteLauncherOpen,
        goToOpen,
        setGoToOpen,
        findOpen,
        setFindOpen,
        altCOpen,
        setAltCOpen,
        helpOpen,
        setHelpOpen,
        calcOpen,
        setCalcOpen,
        companyModalOpen,
        setCompanyModalOpen,
        shutModalOpen,
        setShutModalOpen,
        mobileNavOpen,
        setMobileNavOpen,
        botDrawerOpen,
        setBotDrawerOpen,
        sidebarOpen,
        toggleSidebar,
      }}
    >
      {children}
    </ErpContext.Provider>
  );
}

export function useErp() {
  const ctx = useContext(ErpContext);
  if (!ctx) {
    throw new Error("useErp must be used inside ErpProvider");
  }
  return ctx;
}
