import { Moon, Sun } from "lucide-react";
import { useTheme } from "../lib/theme";

/** Light (cream) / Dark (night purple) switch; the choice is remembered. */
export function ThemeToggle({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className={className ? `mopao-theme-toggle ${className}` : "mopao-theme-toggle"}
      onClick={toggleTheme}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      title={dark ? "Light theme" : "Dark theme"}
    >
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      {!compact && <span>{dark ? "Light" : "Dark"}</span>}
    </button>
  );
}
