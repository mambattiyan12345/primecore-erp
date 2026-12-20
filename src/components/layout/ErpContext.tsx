"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import type { ErpRole, ErpUxMode } from "@/types/auth";
import type { SupportedTaxRegime } from "@/types/tax";

export interface FiscalYearSummary {
  id: string;
  code: string;
  isClosed: boolean;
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
  };
  fiscalYears: FiscalYearSummary[];
  activeFiscalYearId: string;
  setActiveFiscalYearId: (id: string) => void;
  uxMode: ErpUxMode;
  setUxMode: (mode: ErpUxMode) => Promise<void>;
  activeTaxRegime: SupportedTaxRegime;
  setActiveTaxRegime: (regime: SupportedTaxRegime) => Promise<void>;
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
  children,
}: {
  initialUser: ErpContextValue["user"];
  initialOrganization: ErpContextValue["organization"];
  initialFiscalYears?: FiscalYearSummary[];
  initialUxMode: ErpUxMode;
  initialTaxRegime: SupportedTaxRegime;
  children: React.ReactNode;
}) {
  const [uxMode, setUxModeState] = useState<ErpUxMode>(initialUxMode);
  const [activeTaxRegime, setActiveTaxRegimeState] =
    useState<SupportedTaxRegime>(initialTaxRegime);
  const [fiscalYears] = useState<FiscalYearSummary[]>(initialFiscalYears);
  const [activeFiscalYearId, setActiveFiscalYearIdState] = useState<string>(
    initialFiscalYears[0]?.id ?? ""
  );
  const [goToOpen, setGoToOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [altCOpen, setAltCOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [botDrawerOpen, setBotDrawerOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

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
    await fetch("/api/organization/context", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferredUxMode: mode }),
    });
  }, []);

  const setActiveTaxRegime = useCallback(async (regime: SupportedTaxRegime) => {
    setActiveTaxRegimeState(regime);
    await fetch("/api/organization/context", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activeTaxRegime: regime }),
    });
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
        setActiveFiscalYearId,
        uxMode,
        setUxMode,
        activeTaxRegime,
        setActiveTaxRegime,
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
