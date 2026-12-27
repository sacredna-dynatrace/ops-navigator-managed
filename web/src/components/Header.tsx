import React from "react";
import { Link } from "react-router";
import { AppHeader } from "@dynatrace/strato-components/layouts";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { ThemeControl } from "./ThemeControl";

export const Header = () => {
  const config = useApi(api.config);
  return (
    <AppHeader>
      <AppHeader.Navigation>
        <AppHeader.Logo as={Link} to="/blast-radius" appIcon="/app-icon.svg" />
        <AppHeader.NavigationItem as={Link} to="/blast-radius">Blast radius</AppHeader.NavigationItem>
        <AppHeader.NavigationItem as={Link} to="/topology">Topology</AppHeader.NavigationItem>
        <AppHeader.NavigationItem as={Link} to="/security">Security</AppHeader.NavigationItem>
        <AppHeader.NavigationItem as={Link} to="/poc">Status</AppHeader.NavigationItem>
      </AppHeader.Navigation>
      <AppHeader.ActionItems>
        {/* Keys, because ActionItems gives a keyless child a new one on every render, which remounts it. */}
        <span key="version" className="version-badge">
          {config.data ? `${config.data.environmentName} · ${config.data.user} · v${config.data.version}` : "…"}
        </span>
        <ThemeControl key="theme" />
      </AppHeader.ActionItems>
    </AppHeader>
  );
};
