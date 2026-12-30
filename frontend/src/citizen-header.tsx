import { PortalHeader } from "./portal-header";
import { pages, navigateLink } from "./citizen-routing";
import type { CitizenNavigate, CitizenPath, readLocation } from "./citizen-routing";

export function CitizenHeader({location, navigate, profileName, onSignOut, menuOpen, setMenuOpen}: {
  location: ReturnType<typeof readLocation>;
  navigate: CitizenNavigate;
  profileName: string;
  onSignOut: () => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}) {
  const primaryPages: readonly CitizenPath[] = ["/monitor", "/catalogue", "/map", "/compare", "/favorites"];
  const renderNavigation = (paths: readonly CitizenPath[]) => paths.map(path =>
    <li key={path}><a href={path} aria-current={location.allowed && location.path === path ? "page" : undefined}
      onClick={event => navigateLink(event, () => navigate(path))}>{pages[path]}</a></li>);
  const workspacePages = (Object.keys(pages) as CitizenPath[]).filter(path => !primaryPages.includes(path));
  return <PortalHeader homeHref="/monitor" onHome={event => navigateLink(event, () => navigate("/monitor"))}
      accountName={profileName} onSignOut={onSignOut} navigationLabel="Citizen navigation"
      menuOpen={menuOpen} onMenuChange={setMenuOpen} scope="Citizen portal"
      primaryNav={renderNavigation(primaryPages)} secondaryNav={renderNavigation(workspacePages)} />;
}
