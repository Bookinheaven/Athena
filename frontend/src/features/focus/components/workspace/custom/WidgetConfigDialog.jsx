import React, { useState, useEffect } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { getComponentDefinition } from "./componentRegistry.js";
import {
  getDefaultInstanceConfig,
  normalizeInstanceConfig,
} from "./workspaceSchema.js";
import { ClockThemePicker } from "./ClockThemePicker.jsx";
import { renderTimerConfigPanel } from "./TimerConfigPanel.jsx";

function matchesShowWhen(condition, draftConfig) {
  if (!condition) return true;
  if (Array.isArray(condition.all)) {
    return condition.all.every((sub) => matchesShowWhen(sub, draftConfig));
  }
  if (condition.key && Array.isArray(condition.values)) {
    return condition.values.includes(draftConfig?.[condition.key]);
  }
  return true;
}

export function validateWidgetConfigDraft(type, draftConfig) {
  const def = getComponentDefinition(type);
  if (!def || !Array.isArray(def.configFields)) return {};
  const errors = {};

  for (const field of def.configFields) {
    const val = draftConfig?.[field.key];
    if (field.type === "text" && !field.allowEmpty) {
      if (typeof val !== "string" || !val.trim()) {
        errors[field.key] = `${field.label} cannot be empty.`;
      }
    } else if (field.type === "multiselect") {
      const minSel = field.minSelected ?? 1;
      if (!Array.isArray(val) || val.length < minSel) {
        errors[field.key] = `Select at least ${minSel} option${minSel === 1 ? "" : "s"}.`;
      }
    }
  }
  return errors;
}

export const WidgetConfigDialog = ({
  open,
  instance,
  portalContainer,
  onPreviewChange,
  onSave,
  onClose,
}) => {
  const def = getComponentDefinition(instance?.type);
  const [draftConfig, setDraftConfig] = useState(() =>
    instance ? normalizeInstanceConfig(instance.type, instance.config) : {}
  );
  const [errors, setErrors] = useState({});
  const [previewState, setPreviewState] = useState("focus");
  const [showFrameOptions, setShowFrameOptions] = useState(false);

  useEffect(() => {
    if (!open || !instance) return;
    setDraftConfig(normalizeInstanceConfig(instance.type, instance.config));
    setErrors({});
    setPreviewState("focus");
    setShowFrameOptions(false);
  }, [open, instance]);

  if (!open || !instance || !def) {
    return null;
  }

  const isTimerDialog = instance.type === "timer";
  const allDefinedFields = Array.isArray(def.configFields) ? def.configFields : [];
  const fields = allDefinedFields.filter((f) => matchesShowWhen(f.showWhen, draftConfig));
  const Icon = def.icon;
  const contentFields = fields.filter((f) => f.section !== "appearance");
  const appearanceFields = fields.filter((f) => f.section === "appearance");

  const updateField = (key, value) => {
    setDraftConfig((prev) => {
      const next = { ...prev, [key]: value };
      setErrors((prevErrs) => {
        if (!prevErrs[key]) return prevErrs;
        const copy = { ...prevErrs };
        delete copy[key];
        return copy;
      });
      if (typeof onPreviewChange === "function") {
        onPreviewChange(instance.id, normalizeInstanceConfig(instance.type, next));
      }
      return next;
    });
  };

  const handleToggleMulti = (field, optionValue) => {
    const current = Array.isArray(draftConfig[field.key]) ? draftConfig[field.key] : [];
    const exists = current.includes(optionValue);
    const optionOrder = (field.options || []).map((o) => o.value);
    const nextList = exists
      ? current.filter((v) => v !== optionValue)
      : optionOrder.filter((v) => v === optionValue || current.includes(v));

    updateField(field.key, nextList);
  };

  const handleResetDefaults = () => {
    const defaults = getDefaultInstanceConfig(instance.type);
    const preserved = normalizeInstanceConfig(instance.type, {
      ...instance.config,
      ...defaults,
    });
    setDraftConfig(preserved);
    setErrors({});
    onPreviewChange?.(instance.id, preserved);
  };

  const handleSubmit = (e) => {
    e?.preventDefault?.();
    const validationErrors = validateWidgetConfigDraft(instance.type, draftConfig);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    const sanitized = normalizeInstanceConfig(instance.type, draftConfig);
    onSave?.(instance.id, sanitized);
  };

  const handleCancel = () => {
    onClose?.();
  };

  return (
    <Dialog
      open={Boolean(open)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleCancel();
      }}
    >
      <DialogContent
        container={portalContainer}
        className={
          isTimerDialog
            ? "w-[calc(100%-1.5rem)] sm:max-w-3xl max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden"
            : "w-[calc(100%-2rem)] sm:max-w-lg max-h-[82vh] flex flex-col p-0 gap-0 overflow-hidden"
        }
      >
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-border/60 shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            {Icon ? (
              <Icon size={16} className="text-primary shrink-0" />
            ) : (
              <SlidersHorizontal size={16} className="text-primary shrink-0" />
            )}
            <span>Configure {def.title}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isTimerDialog
              ? "Live preview updates as you customize. Save applies changes to this timer only."
              : "Customize behavior, headers, and look & feel for this widget."}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className={
            isTimerDialog
              ? "flex-1 flex flex-col min-h-0 overflow-hidden"
              : "flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-5"
          }
        >
          {isTimerDialog ? (
            renderTimerConfigPanel({
              instanceId: instance.id,
              draftConfig,
              allFields: allDefinedFields,
              portalContainer,
              previewState,
              onPreviewStateChange: setPreviewState,
              showFrameOptions,
              onToggleFrameOptions: () => setShowFrameOptions((prev) => !prev),
              onUpdateField: updateField,
            })
          ) : fields.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              This widget has no configurable options.
            </p>
          ) : (() => {
            const renderField = (field) => {
              const fieldId = `widget-cfg-${instance.id}-${field.key}`;
              const value = draftConfig[field.key];
              const fieldError = errors[field.key];

              if (field.type === "boolean") {
                const checked = Boolean(value);
                return (
                  <div
                    key={field.key}
                    className="flex items-start justify-between gap-3 py-1"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <label
                        htmlFor={fieldId}
                        className="text-xs font-semibold text-foreground block cursor-pointer"
                      >
                        {field.label}
                      </label>
                      {field.description && (
                        <p className="text-[11px] text-muted-foreground leading-snug">
                          {field.description}
                        </p>
                      )}
                    </div>
                    <button
                      id={fieldId}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => updateField(field.key, !checked)}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        checked
                          ? "bg-primary border-primary"
                          : "bg-secondary border-border"
                      }`}
                    >
                      <span
                        className={`pointer-events-none block h-3.5 w-3.5 rounded-full bg-background shadow-xs transition-transform ${
                          checked ? "translate-x-4" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                );
              }

              if (field.type === "clock-theme") {
                return (
                  <ClockThemePicker
                    key={field.key}
                    idPrefix={fieldId}
                    label={field.label}
                    description={field.description}
                    value={value}
                    options={field.options}
                    previewConfig={draftConfig}
                    onChange={(nextTheme) => updateField(field.key, nextTheme)}
                  />
                );
              }

              if (field.type === "select") {
                const selectedOption = (field.options || []).find(
                  (opt) => opt.value === String(value ?? "")
                );
                return (
                  <div key={field.key} className="space-y-1.5">
                    <label
                      htmlFor={fieldId}
                      className="text-xs font-semibold text-foreground block"
                    >
                      {field.label}
                    </label>
                    {field.description && (
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        {field.description}
                      </p>
                    )}
                    <Select
                      value={String(value ?? "")}
                      items={field.options}
                      onValueChange={(nextVal) => updateField(field.key, nextVal)}
                    >
                      <SelectTrigger id={fieldId} className="w-full h-9 text-xs">
                        <SelectValue>{selectedOption?.label ?? String(value ?? "")}</SelectValue>
                      </SelectTrigger>
                      <SelectContent container={portalContainer}>
                        {(field.options || []).map((opt) => (
                          <SelectItem key={opt.value} value={opt.value} className="text-xs">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              }

              if (field.type === "text") {
                return (
                  <div key={field.key} className="space-y-1.5">
                    <label
                      htmlFor={fieldId}
                      className="text-xs font-semibold text-foreground block"
                    >
                      {field.label}
                    </label>
                    {field.description && (
                      <p className="text-[11px] text-muted-foreground leading-snug">
                        {field.description}
                      </p>
                    )}
                    <Input
                      id={fieldId}
                      type="text"
                      value={typeof value === "string" ? value : ""}
                      maxLength={field.maxLength || 40}
                      placeholder={field.placeholder || ""}
                      aria-invalid={Boolean(fieldError)}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => updateField(field.key, e.target.value)}
                      className="h-9 text-xs"
                    />
                    {fieldError && (
                      <p role="alert" className="text-[11px] text-destructive font-medium">
                        {fieldError}
                      </p>
                    )}
                  </div>
                );
              }

              if (field.type === "multiselect") {
                const selectedSet = new Set(Array.isArray(value) ? value : []);
                return (
                  <div key={field.key} className="space-y-2">
                    <div>
                      <span className="text-xs font-semibold text-foreground block">
                        {field.label}
                      </span>
                      {field.description && (
                        <p className="text-[11px] text-muted-foreground leading-snug">
                          {field.description}
                        </p>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(field.options || []).map((opt) => {
                        const isChecked = selectedSet.has(opt.value);
                        return (
                          <label
                            key={opt.value}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                              isChecked
                                ? "bg-primary/10 border-primary/40 text-foreground font-medium"
                                : "bg-secondary/30 border-border/50 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleMulti(field, opt.value)}
                              className="h-3.5 w-3.5 accent-primary rounded cursor-pointer"
                            />
                            <span className="truncate">{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                    {fieldError && (
                      <p role="alert" className="text-[11px] text-destructive font-medium">
                        {fieldError}
                      </p>
                    )}
                  </div>
                );
              }

              return null;
            };

            return (
              <>
                {contentFields.length > 0 && (
                  <section className="space-y-3.5">
                    <div className="pb-1 border-b border-border/40">
                      <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                        Content &amp; Behavior
                      </h4>
                    </div>
                    {contentFields.map(renderField)}
                  </section>
                )}
                {appearanceFields.length > 0 && (
                  <section className="space-y-3.5">
                    <div className="pb-1 border-b border-border/40">
                      <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                        Look &amp; Feel
                      </h4>
                    </div>
                    {appearanceFields.map(renderField)}
                  </section>
                )}
              </>
            );
          })()}
        </form>

        <div
          data-slot="dialog-footer"
          className="px-5 py-4 border-t border-border/60 bg-secondary/20 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleResetDefaults}
            className="gap-1.5 text-xs text-muted-foreground hover:text-foreground justify-center sm:justify-start"
          >
            <RotateCcw size={13} />
            <span>Reset to Defaults</span>
          </Button>
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleSubmit}>
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default WidgetConfigDialog;
