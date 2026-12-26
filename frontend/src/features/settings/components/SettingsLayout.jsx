import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Info, Palette, Sparkles, Target, Volume2 } from "lucide-react";
import AppearanceSettings from "./AppearanceSettings";
import FocusSettings from "./FocusSettings";
import NotificationSettings from "./NotificationSettings";
import AiSettings from "./AiSettings";
import AboutSettings from "./AboutSettings";

const CATEGORIES = [
  {
    id: "appearance",
    label: "Appearance",
    description: "Themes & atmosphere",
    icon: Palette,
    component: AppearanceSettings,
  },
  {
    id: "focus",
    label: "Focus",
    description: "Timer & daily commitment",
    icon: Target,
    component: FocusSettings,
  },
  {
    id: "notifications",
    label: "Audio & Alerts",
    description: "Chimes & desktop alerts",
    icon: Volume2,
    component: NotificationSettings,
  },
  {
    id: "ai",
    label: "Ask Athena",
    description: "AI context consent",
    icon: Sparkles,
    component: AiSettings,
  },
  {
    id: "about",
    label: "About",
    description: "Version & what's new",
    icon: Info,
    component: AboutSettings,
  },
];

export const SettingsLayout = () => {
  const { category } = useParams();
  const navigate = useNavigate();

  // If no category param, default to appearance
  const activeCategoryId = CATEGORIES.some((c) => c.id === category) ? category : "appearance";
  const activeCategory = CATEGORIES.find((c) => c.id === activeCategoryId) || CATEGORIES[0];
  const ActiveComponent = activeCategory.component;

  const handleSelectCategory = (id) => {
    navigate(`/settings/${id}`);
  };

  return (
    <div className="flex flex-col md:flex-row gap-6 lg:gap-8 min-h-[500px]">
      {/* Category Nav */}
      <nav aria-label="Settings categories" className="w-full md:w-56 shrink-0">
        {/* Mobile Horizontal Selector */}
        <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-2 custom-scrollbar">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const isSelected = activeCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={isSelected ? "page" : undefined}
                onClick={() => handleSelectCategory(cat.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs shrink-0 motion-safe:transition-colors cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isSelected
                    ? "bg-secondary text-foreground border-border font-semibold"
                    : "bg-card text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary/50 font-medium"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-primary" : ""}`} />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        {/* Desktop Vertical List */}
        <div className="hidden md:flex flex-col gap-1 sticky top-6">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const isSelected = activeCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={isSelected ? "page" : undefined}
                onClick={() => handleSelectCategory(cat.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left motion-safe:transition-colors cursor-pointer select-none border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isSelected
                    ? "bg-secondary/90 text-foreground border-border/80 font-semibold"
                    : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary/40 font-medium"
                }`}
              >
                <span
                  className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 motion-safe:transition-colors ${
                    isSelected
                      ? "bg-primary/15 text-primary"
                      : "bg-muted/70 text-muted-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 truncate">
                  <span className="block leading-tight text-xs">{cat.label}</span>
                  <span className="block text-[11px] text-muted-foreground mt-0.5 truncate font-normal">
                    {cat.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Settings Content Area */}
      <main className="flex-1 min-w-0">
        <ActiveComponent />
      </main>
    </div>
  );
};

export default SettingsLayout;
