import React, { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router";
import { useCurrentTheme } from "@dynatrace/strato-components/core";
import { PageLayout } from "@dynatrace/strato-components/layouts";
import { Header } from "./components/Header";
import { BlastRadius } from "./pages/BlastRadius";
import { Placeholder } from "./pages/Placeholder";
import { StratoPoc } from "./pages/StratoPoc";
import { Topology } from "./pages/Topology";

export const App = () => {
  // The page's own colours follow Strato's theme (light/dark), as in the SaaS app.
  const theme = useCurrentTheme();
  useEffect(() => { document.documentElement.dataset.opsTheme = theme; }, [theme]);
  return (
  <PageLayout>
    <PageLayout.Header>
      <Header />
    </PageLayout.Header>
    <PageLayout.Content>
      <Routes>
        <Route path="/" element={<Navigate to="/blast-radius" replace />} />
        <Route path="/blast-radius" element={<BlastRadius />} />
        <Route path="/topology" element={<Topology />} />
        <Route path="/security" element={<Placeholder title="Security" step="Step 3" />} />
        <Route path="/poc" element={<StratoPoc />} />
        <Route path="*" element={<Navigate to="/blast-radius" replace />} />
      </Routes>
    </PageLayout.Content>
  </PageLayout>
  );
};
