import {
  ColorArea,
  ColorField,
  ColorPicker,
  ColorSlider,
  ColorSwatch,
  Label,
  parseColor,
} from "@heroui/react";

function safeParseColor(raw: string, fallback: string) {
  try {
    return parseColor(raw.trim() || fallback);
  } catch {
    return parseColor(fallback);
  }
}

export function FreeColorPicker({
  label,
  value,
  fallback = "#4462f5",
  onChange,
  onClear,
  hideLabel = false,
  className = "",
}: {
  label: string;
  value: string;
  fallback?: string;
  onChange: (hex: string) => void;
  onClear?: () => void;
  hideLabel?: boolean;
  className?: string;
}) {
  const color = safeParseColor(value, fallback);
  const displayHex = value.trim() ? color.toString("hex").toUpperCase() : "Défaut";

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {(!hideLabel || (onClear && value.trim())) && (
        <div className="flex items-center justify-between gap-2">
          {!hideLabel ? (
            <span className="text-[12.5px] font-medium text-[var(--mp-ink)]">{label}</span>
          ) : (
            <span className="sr-only">{label}</span>
          )}
          {onClear && value.trim() && (
            <button
              type="button"
              onClick={onClear}
              className="cursor-pointer text-[11.5px] text-[var(--mp-muted)] hover:text-[var(--mp-ink)]"
            >
              Défaut
            </button>
          )}
        </div>
      )}

      <ColorPicker
        value={color}
        onChange={(next) => {
          onChange(next.toString("hex").toLowerCase());
        }}
      >
        <ColorPicker.Trigger
          aria-label={label}
          className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[8px] border border-[var(--field-border)] bg-[var(--field-background)] px-2.5 text-left text-[12.5px] text-[var(--mp-ink)] outline-none transition-[border-color,background-color] duration-150 hover:border-[var(--field-border-hover)] focus-visible:border-[var(--field-border-focus)] focus-visible:ring-2 focus-visible:ring-[var(--mp-brand)]/25"
        >
          <ColorSwatch
            color={value.trim() ? color : undefined}
            className="h-5 w-5 shrink-0 rounded-[5px] border border-[var(--border-tertiary)]"
          />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] tabular-nums">
            {displayHex}
          </span>
        </ColorPicker.Trigger>

        <ColorPicker.Popover
          placement="bottom start"
          offset={6}
          className="mp-color-popover w-[240px]"
        >
          <div className="flex flex-col gap-3">
            <ColorArea
              colorSpace="hsb"
              xChannel="saturation"
              yChannel="brightness"
              className="h-[148px] w-full rounded-[8px]"
            >
              <ColorArea.Thumb />
            </ColorArea>

            <ColorSlider colorSpace="hsb" channel="hue" className="w-full">
              <ColorSlider.Track className="h-3 rounded-full">
                <ColorSlider.Thumb />
              </ColorSlider.Track>
            </ColorSlider>

            <ColorField className="w-full">
              <Label className="text-[11.5px] text-[var(--mp-muted)]">Code hex</Label>
              <ColorField.Group className="h-8 rounded-[7px] border border-[var(--field-border)] bg-[var(--field-background)]">
                <ColorField.Input className="font-mono text-[12px] uppercase tabular-nums" />
              </ColorField.Group>
            </ColorField>
          </div>
        </ColorPicker.Popover>
      </ColorPicker>
    </div>
  );
}
